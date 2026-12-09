import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import {
  realDb, getMaskedReadOnlyDb, exportEncryptedBackup, importEncryptedBackup, createSnapshot,
} from '../server/db.mjs';
import { readZip } from '../server/xlsx-docx.mjs';
import { ensureInitialSeed, enableStressSandbox, clearStressSandbox, getStressStatus } from '../server/seed-and-stress.mjs';
import {
  computeBalanceSheet, computeIncomeStatement, drillDown, computeConsolidation,
} from '../server/finance-engine.mjs';
import { runAlertsForBookPeriod } from '../server/alert-engine.mjs';
import { smartRestoreOfflineText } from '../server/ai-desensitizer.mjs';
import { createAppServer } from '../server.mjs';

function assertYuan(cents, expectedYuan, label) {
  const actual = Number((cents / 100).toFixed(2));
  assert.equal(actual, expectedYuan, `${label}: expected ${expectedYuan}, got ${actual}`);
}

async function run() {
  console.log('1. 初始化真实 2 表 + 8 份演示表种子数据...');
  await ensureInitialSeed();

  const books = realDb.prepare('SELECT * FROM books ORDER BY id ASC').all();
  const bk = books.find((b) => b.code === '9438');
  const xx = books.find((b) => b.code === 'XX01');
  const bkA = books.find((b) => b.code === 'DEMO_A');
  const bkB = books.find((b) => b.code === 'DEMO_B');
  assert.ok(bk && xx && bkA && bkB, '4 套核心账套应全部就绪');

  // ---- Test 1: User Real File 1 (吉利百矿本部 2026-11) ----
  console.log('2. 核验真实表1 [吉利百矿本部_序时账_2026-11.xlsx]...');
  const jeAgg = realDb.prepare(`
    SELECT COUNT(*) AS cnt, COUNT(DISTINCT voucher_no) AS vcnt,
           SUM(debit_cents) AS dr, SUM(credit_cents) AS cr
    FROM journal_entries WHERE book_id = ? AND period = '2026-11'
  `).get(bk.id);
  assert.equal(jeAgg.cnt, 2386, '吉利百矿本部应导入 2386 行分录');
  assert.equal(jeAgg.vcnt, 753, '吉利百矿本部应有 753 张凭证');
  assertYuan(jeAgg.dr, 11416595752.02, '吉利百矿本部总借方');
  assertYuan(jeAgg.cr, 11416595752.02, '吉利百矿本部总贷方');

  const closingV = realDb.prepare(`
    SELECT DISTINCT voucher_no FROM journal_entries WHERE book_id = ? AND period = '2026-11' AND is_closing = 1 ORDER BY voucher_no
  `).all(bk.id).map((r) => r.voucher_no);
  assert.deepEqual(closingV, ['50115', '50116'], '应精准识别空摘要结转凭证 50115 与 50116');

  const bkPl = computeIncomeStatement(bk.id, '2026-11', { scope: 'month' });
  const getPl = (pl, name) => pl.rows.find((r) => r.lineItem === name)?.amountCents ?? 0;
  assertYuan(getPl(bkPl, '营业收入'), 9771150.77, '本部营业收入(其他业务收入)');
  assertYuan(getPl(bkPl, '其他收益'), 40170.06, '本部其他收益');
  assertYuan(getPl(bkPl, '税金及附加'), 96921.28, '本部税金及附加');
  assertYuan(getPl(bkPl, '管理费用'), 8858807.21, '本部管理费用');
  assertYuan(getPl(bkPl, '财务费用'), -275482.32, '本部财务费用(红字)');
  assertYuan(getPl(bkPl, '净利润'), 1131074.66, '本部净利润');

  const bkL2 = drillDown(bk.id, '2026-11', { statement: 'PL', lineItem: '管理费用', level: 2 });
  assert.equal(bkL2.balanced, true, '本部管理费用 L2 明细合计等于上层');
  assertYuan(bkL2.detailSumCents, 8858807.21, '本部管理费用 L2 穿透总和');

  // ---- Test 2: User Real File 2 (xx有限责任公司 2026-11) ----
  console.log('3. 核验真实表2 [xx有限责任公司_科目余额表_2026-11.xlsx]...');
  const xxBsRaw = computeBalanceSheet(xx.id, '2026-11', { reclassEnabled: false });
  assert.equal(xxBsRaw.balanced, true, 'xx 未重分类资产负债表平账');
  assertYuan(xxBsRaw.totalAssetsCents, 12485713.11, 'xx 未重分类资产');
  assertYuan(xxBsRaw.totalLiabsCents, -21681906.38, 'xx 未重分类负债');
  assertYuan(xxBsRaw.totalEquityCents, 34167619.49, 'xx 未重分类权益');

  const xxBsRe = computeBalanceSheet(xx.id, '2026-11', { reclassEnabled: true });
  assert.equal(xxBsRe.balanced, true, 'xx 重分类后资产负债表平账');
  assertYuan(xxBsRe.totalAssetsCents, 36226767.99, 'xx 重分类后资产');
  assertYuan(xxBsRe.totalLiabsCents, 2059148.50, 'xx 重分类后负债');
  assertYuan(xxBsRe.totalEquityCents, 34167619.49, 'xx 重分类后权益');

  const xxPl = computeIncomeStatement(xx.id, '2026-11', { scope: 'month' });
  assertYuan(getPl(xxPl, '管理费用'), 28912.14, 'xx 管理费用');
  assertYuan(getPl(xxPl, '财务费用'), -2.00, 'xx 财务费用');
  assertYuan(getPl(xxPl, '净利润'), -28910.14, 'xx 净利润');
  assert.equal(xxPl.crossCheck4103?.diffCents, 0, 'xx TB-only 与 4103 交叉核验差额为 0');

  // ---- Test 3: Standard 8 Demo Files & Consolidation ----
  console.log('4. 核验 8 份标准演示表与 2026-03 集团合并...');
  const a25 = computeBalanceSheet(bkA.id, '2025-12', { reclassEnabled: true });
  assert.equal(a25.balanced, true, 'A 2025-12 平账');
  assertYuan(a25.totalAssetsCents, 7619067.77, 'A 2025-12 资产');
  assertYuan(a25.totalLiabsCents, 1903772.14, 'A 2025-12 负债');
  assertYuan(a25.totalEquityCents, 5715295.63, 'A 2025-12 权益');

  const a25Open = computeBalanceSheet(bkA.id, '2025-01', { opening: true, reclassEnabled: true });
  assertYuan(a25Open.totalAssetsCents, 6451500.00, 'A 2025 年初资产');
  assertYuan(a25Open.totalEquityCents, 4821100.00, 'A 2025 年初正数权益');

  const a25PlYtd = computeIncomeStatement(bkA.id, '2025-12', { scope: 'ytd' });
  assertYuan(getPl(a25PlYtd, '营业收入'), 14692558.61, 'A 2025 全年收入');
  assertYuan(getPl(a25PlYtd, '净利润'), 894195.63, 'A 2025 全年净利润');

  const a25ArL2 = drillDown(bkA.id, '2025-12', { statement: 'BS', lineItem: '应收账款', level: 2 });
  assert.equal(a25ArL2.balanced, true, 'A 2025-12 应收账款 L2 恒等');
  assertYuan(a25ArL2.parentCents, 315271.53, 'A 2025-12 应收净额(343771.53 - 28500)');

  const a25ArL3 = drillDown(bkA.id, '2025-12', { statement: 'BS', lineItem: '应收账款', level: 3, accountCode: '1122' });
  assert.equal(a25ArL3.balanced, true, 'A 1122 L3 辅助核算总和等于总账');
  assert.equal(a25ArL3.items[0].auxCode, 'KH003', 'A 1122 第一大客户 KH003');
  assertYuan(a25ArL3.items[0].amountCents, 120000.00, 'KH003 余额 120,000.00');
  const top5Sum = a25ArL3.items.slice(0, 5).reduce((s, x) => s + x.amountCents, 0);
  assertYuan(top5Sum, 337749.57, 'A 1122 前5客户合计');

  const a26 = computeBalanceSheet(bkA.id, '2026-03', { reclassEnabled: true });
  assert.equal(a26.balanced, true, 'A 2026-03 平账');
  assertYuan(a26.totalAssetsCents, 8354824.40, 'A 2026-03 资产');
  assertYuan(a26.totalLiabsCents, 2244764.10, 'A 2026-03 负债');
  assertYuan(a26.totalEquityCents, 6110060.30, 'A 2026-03 权益');
  assertYuan(a26.unclosedPnLCents, 140576.29, 'A 2026-03 未结转损益');

  const a26PlYtd = computeIncomeStatement(bkA.id, '2026-03', { scope: 'ytd' });
  assertYuan(getPl(a26PlYtd, '营业收入'), 3663462.79, 'A 2026Q1 累计收入');
  assertYuan(getPl(a26PlYtd, '净利润'), 394764.67, 'A 2026Q1 累计净利润');

  const expectedBAssets = {
    '2026-01': 494854.41, '2026-02': 539421.74, '2026-03': 582439.24,
    '2026-04': 557041.93, '2026-05': 589619.98, '2026-06': 572866.69,
  };
  for (const [p, exp] of Object.entries(expectedBAssets)) {
    const bBs = computeBalanceSheet(bkB.id, p);
    assert.equal(bBs.balanced, true, `B ${p} 平账`);
    assertYuan(bBs.totalAssetsCents, exp, `B ${p} 资产`);
  }
  const bPlH1 = computeIncomeStatement(bkB.id, '2026-06', { scope: 'ytd' });
  assertYuan(getPl(bPlH1, '营业收入'), 657241.07, 'B 2026H1 收入');
  assertYuan(getPl(bPlH1, '净利润'), 66180.72, 'B 2026H1 净利润');

  const conCum = computeConsolidation('2026-03', { mode: 'cumulative' });
  const conDel = computeConsolidation('2026-03', { mode: 'delta' });
  const bk2603 = computeBalanceSheet(bk.id, '2026-03', { reclassEnabled: true });
  assert.equal(bk2603.balanced, true, '本部 2026-03 资产负债表平衡');
  assert.equal(conCum.consolSummary.balanced, true, '2026-03 合并资产负债表平衡');
  assert.equal(conCum.rawSummary.totalAssetsCents, 893726364 + bk2603.totalAssetsCents, '2026-03 未抵销资产 = 示例A+B + 本部2026-03');
  assert.equal(conCum.consolSummary.totalAssetsCents, conCum.rawSummary.totalAssetsCents - 5000000, '2026-03 合并资产精准抵销 50,000.00');
  assertYuan(conCum.consolSummary.minorityEquityCents, 91975.10, '2026-03 少数股东权益');
  assertYuan(conCum.consolSummary.ytdMinorityPnLCents, 7455.10, '2026-03 Q1少数股东损益');
  assert.equal(conCum.consolSummary.totalAssetsCents, conDel.consolSummary.totalAssetsCents, '累计与差额口径一致');

  // ---- Test 4: Physical Masked DB Isolation & Offline Text Restoration ----
  console.log('5. 核验物理双库脱敏零泄露与离线防误伤还原...');
  const mdb = getMaskedReadOnlyDb();
  const dumpStr = JSON.stringify([
    mdb.prepare('SELECT * FROM masked_books').all(),
    mdb.prepare('SELECT * FROM masked_aux').all(),
    mdb.prepare('SELECT * FROM masked_je LIMIT 500').all(),
    mdb.prepare('SELECT * FROM masked_alerts').all(),
  ]);
  mdb.close();
  for (const forbidden of ['吉利百矿', '恒远实业', '北方电子', '城南便利']) {
    assert.equal(dumpStr.includes(forbidden), false, `物理脱敏库严禁包含明文: ${forbidden}`);
  }

  const offRes = smartRestoreOfflineText('2026-11-30 主体_总部A 收入 [51400.00] 元，毛利率 38.42%，样本 12 笔，待确认 5000。', 0.514, 2);
  assert.ok(offRes.restoredText.includes('2026-11-30'), '日期应受保护不被误缩放');
  assert.ok(offRes.restoredText.includes('38.42%'), '百分比应受保护');
  assert.ok(offRes.restoredText.includes('12 笔'), '人数/笔数应受保护');
  assert.ok(offRes.restoredText.includes('100,000.00元'), '方括号金额应精准还原 (51400 / 0.514 = 100,000.00)');
  assert.ok(offRes.pendingConfirmCount >= 1, '无单位数值 5000 应进入候选待确认而非盲改');

  // ---- Test 5: Manual Adj & 55 Rules & HTTP/RBAC/OpenAPI/DOCX/AES/Stress ----
  console.log('6. 核验手工调整、55 条预警、HTTP RBAC(403)、OpenAPI(422/409)、DOCX 与 22 分公司压测...');
  const bkAlerts = runAlertsForBookPeriod(bk.id, '2026-11');
  const xxAlerts = runAlertsForBookPeriod(xx.id, '2026-11');
  assert.ok(bkAlerts.counts.total > 0 && xxAlerts.counts.total > 0, '真实表格应跑出有效预警');
  const ruleCnt = realDb.prepare('SELECT COUNT(*) AS c FROM alert_rules WHERE is_custom = 0').get().c;
  assert.equal(ruleCnt, 55, '内置 55 条预警规则完整');

  const server = createAppServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  const loginAs = async (empId) => {
    const r = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ empId, demoQuick: true }),
    });
    assert.equal(r.status, 200);
    const j = await r.json();
    return j.token;
  };

  try {
    const tokOwner = await loginAs('10001');
    const tokAcc = await loginAs('20001');
    const tokView = await loginAs('30001');

    // RBAC + RLS assertions
    const accForbidden = await fetch(`${baseUrl}/api/dashboard?bookId=${xx.id}&period=2026-11`, {
      headers: { Authorization: `Bearer ${tokAcc}` },
    });
    assert.equal(accForbidden.status, 403, '20001 访问未授权 xx有限责任公司 必须返回 403');

    const viewerWriteForbidden = await fetch(`${baseUrl}/api/notes`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokView}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'x', content: 'y' }),
    });
    assert.equal(viewerWriteForbidden.status, 403, '只读成员调用写接口必须返回 403');

    // OpenAPI v1 tests
    const oaSpec = await fetch(`${baseUrl}/api/v1/openapi.json`);
    assert.equal(oaSpec.status, 200);
    const oaBooks = await fetch(`${baseUrl}/api/v1/books`, { headers: { Authorization: `Bearer ${tokOwner}` } });
    assert.equal(oaBooks.status, 200);
    const oaBadImp = await fetch(`${baseUrl}/api/v1/import`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokOwner}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookId: bk.id }),
    });
    assert.equal(oaBadImp.status, 422, 'OpenAPI import 缺字段应返回 422');

    const oaBadElim = await fetch(`${baseUrl}/api/v1/consol/elims`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokOwner}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ lines: [{ period: '2026-03', lineItem: '应收账款', debit: 100, credit: 0 }] }),
    });
    assert.equal(oaBadElim.status, 422, 'OpenAPI 抵销不平应返回 422');

    const idemKey = `verify_idem_${Date.now()}`;
    const elimBody = {
      mode: 'cumulative',
      idempotencyKey: idemKey,
      lines: [
        { period: '2026-05', lineItem: '应付账款', debit: 100, credit: 0 },
        { period: '2026-05', lineItem: '应收账款', debit: 0, credit: 100 },
      ],
    };
    const e1 = await fetch(`${baseUrl}/api/v1/consol/elims`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokOwner}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(elimBody),
    });
    assert.equal(e1.status, 201);
    const e2 = await fetch(`${baseUrl}/api/v1/consol/elims`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokOwner}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(elimBody),
    });
    assert.equal(e2.status, 409, '重复幂等键应返回 409');
    realDb.prepare('DELETE FROM consol_elims WHERE idempotency_key LIKE ?').run(`${idemKey}%`);

    // DOCX export test
    const docxRes = await fetch(`${baseUrl}/api/report/export-docx`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokOwner}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookId: bk.id, period: '2026-11', customText: '收入 {{本月营业收入}}，净利 {{本月净利润}}' }),
    });
    assert.equal(docxRes.status, 200);
    const docxBuf = Buffer.from(await docxRes.arrayBuffer());
    const docxZip = readZip(docxBuf);
    const docXml = docxZip.get('word/document.xml')?.toString('utf8') || '';
    assert.ok(docXml.includes('9,771,150.77'), '.docx 必须成功替换动态取数标签 {{本月营业收入}}');

    // AES-256-GCM Backup test
    const encBuf = exportEncryptedBackup('Test@2026');
    assert.equal(encBuf.subarray(0, 8).toString('utf8'), 'ZHWBK07\0', '加密备份魔数正确');
    await createSnapshot('verify_pre_restore');
    const decRes = importEncryptedBackup(encBuf, 'Test@2026');
    assert.equal(decRes.ok, true, 'AES-256-GCM 加解密往返成功');

    // 22-Branch + 77-User Stress Sandbox Test
    console.log('7. 开启 22 家分公司 + 77 人压测沙箱并测算并发响应延迟...');
    const stressOn = enableStressSandbox();
    assert.equal(stressOn.stressBooks, 22, '压测沙箱应新增 22 家分公司');
    assert.equal(stressOn.stressUsers, 73, '压测沙箱应新增 73 名用户');

    const t0 = performance.now();
    await Promise.all([
      fetch(`${baseUrl}/api/consol?period=2026-03`, { headers: { Authorization: `Bearer ${tokOwner}` } }),
      fetch(`${baseUrl}/api/consol/parallel?period=2026-11&statement=BS`, { headers: { Authorization: `Bearer ${tokOwner}` } }),
      fetch(`${baseUrl}/api/journal?bookId=${bk.id}&period=2026-11&page=1&pageSize=50`, { headers: { Authorization: `Bearer ${tokOwner}` } }),
      fetch(`${baseUrl}/api/alerts?bookId=${bk.id}&period=2026-11`, { headers: { Authorization: `Bearer ${tokOwner}` } }),
      fetch(`${baseUrl}/api/books`, { headers: { Authorization: `Bearer ${tokOwner}` } }),
    ]);
    const elapsed = performance.now() - t0;
    console.log(`   并发 5 路核心接口总耗时: ${elapsed.toFixed(1)} ms`);
    assert.ok(elapsed < 400, `并发响应过慢: ${elapsed.toFixed(1)} ms`);

    const stressOff = clearStressSandbox();
    assert.equal(stressOff.active, false, '沙箱应彻底清除');
    assert.equal(stressOff.totalUsers, 4, '清除后回到初始 4 名用户');

    // ---- Test 6: v7.1 37 Group Companies, Aux Reclass, v0.6.1 Dashboard, Layouts, Parallel & Self-Note ----
    console.log('8. 核验 v7.1：37 家集团公司全量建账、辅助级重分类、v0.6.1 看板与 BI 布局...');
    const allBooks = realDb.prepare('SELECT * FROM books').all();
    assert.equal(allBooks.length, 40, '37家集团名录(含本部) + xx有限 + 示例A + 示例B = 40 套账套');
    assert.equal(allBooks.filter((b) => b.data_origin === 'real').length, 4, '4 套真实/标准验收账套标记 real');
    assert.equal(allBooks.filter((b) => b.data_origin === 'demo_placeholder').length, 36, '36 家新增集团公司标记 demo_placeholder');

    const a2505 = computeBalanceSheet(bkA.id, '2025-05', { reclassEnabled: true });
    assert.equal(a2505.balanced, true, '示例企业A 2025-05 辅助级重分类后平账');
    const a2505Contract = a2505.liabilities.find((l) => l.lineItem === '合同负债');
    assert.ok(a2505Contract?.details.some((d) => d.accountName.includes('星辰网络') && d.amountCents === 20000000), '星辰网络 20万应收贷余应重分类至合同负债');
    const a2505Prepay = a2505.assets.find((a) => a.lineItem === '预付款项');
    assert.ok(a2505Prepay?.details.some((d) => d.accountName.includes('精工设备') && d.amountCents === 10000000), '精工设备 10万应付借余应重分类至预付款项');

    const dashRes = await fetch(`${baseUrl}/api/dashboard?bookId=${bkA.id}&period=2026-03&rangeMonths=12`, { headers: { Authorization: `Bearer ${tokOwner}` } });
    const dashJson = await dashRes.json();
    assert.equal(dashJson.kpis.length, 8, '看板 8 张 KPI 卡完整');
    assertYuan(dashJson.kpis[0].amountCents, 1282908.69, 'A 2026-03 营收 128.29万');
    assertYuan(dashJson.kpis[1].amountCents, 140576.29, 'A 2026-03 净利 14.06万');
    assert.equal(dashJson.arTop10[0].auxName, '华东贸易有限公司', '应收前10第1名 华东贸易有限公司');

    const laySave = await fetch(`${baseUrl}/api/dashboard/layouts`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokOwner}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookId: bkA.id, tabKey: 'overview', name: '经营总览', layout: [{ id: 'w_rev_combo', title: '测试', x: 0, y: 0, w: 12, h: 2, visible: true }] }),
    });
    assert.ok(laySave.status === 200 || laySave.status === 201);
    realDb.prepare('DELETE FROM custom_dashboards WHERE book_id = ?').run(bkA.id);

    const parRes = await fetch(`${baseUrl}/api/consol/parallel?period=2026-11&statement=BS`, { headers: { Authorization: `Bearer ${tokOwner}` } });
    const parJson = await parRes.json();
    assert.equal(parJson.entities.length, 38, '2026-11 报表并列应包含全部 37 集团公司(含本部) + xx有限 = 38 家有余额表主体');

    // ---- Test 7: 吉利百矿本部 2026-01..11 全套 11 个月多表导入与穿透核验 ----
    console.log('9. 核验吉利百矿本部 2026-01..11 11个月全套余额表/辅助/序时账与看板...');
    const bkBooksRes = await fetch(`${baseUrl}/api/books`, { headers: { Authorization: `Bearer ${tokOwner}` } });
    const bkBooksJson = await bkBooksRes.json();
    const bkCard = bkBooksJson.books.find((b) => b.code === '9438');
    assert.ok(bkCard, '应找到 9438 本部账套');
    const fullMonths = bkCard.monthMatrix.filter((m) => m.status === 'full').map((m) => m.month);
    assert.deepEqual(fullMonths, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], '本部 1-11 月矩阵应全为 full');

    for (let m = 1; m <= 11; m++) {
      const p = `2026-${String(m).padStart(2, '0')}`;
      const bsP = computeBalanceSheet(bk.id, p, { reclassEnabled: true });
      assert.equal(bsP.balanced, true, `本部 ${p} 资产负债表必须平衡`);
      assert.equal(bsP.diffCents, 0, `本部 ${p} 资产负债表差额必须为 0`);
    }
    const bkNovBs = computeBalanceSheet(bk.id, '2026-11', { reclassEnabled: true });
    assert.ok(bkNovBs.liabilities.find((l) => l.lineItem === '合同负债')?.details.some((d) => d.accountName.includes('广西百捷贸易')), '本部 2026-11 应收贷余应辅助级重分类至合同负债');
    assert.ok(bkNovBs.assets.find((a) => a.lineItem === '预付款项')?.details.some((d) => d.accountName.includes('浪潮通用软件')), '本部 2026-11 应付借余应辅助级重分类至预付款项');

    const bkDashRes = await fetch(`${baseUrl}/api/dashboard?bookId=${bk.id}&period=2026-11&rangeMonths=12`, { headers: { Authorization: `Bearer ${tokOwner}` } });
    const bkDash = await bkDashRes.json();
    assert.notEqual(bkDash.bsMode, 'journal_movement_only', '本部看板应使用完整余额表模式');
    assert.equal(bkDash.trend.length, 11, '本部看板趋势应有 11 个月');
    assert.ok(bkDash.arTop10.length >= 6 && bkDash.apTop10.length >= 5, '本部应收/应付前10应有完整客商数据');

    const bkAuxRes = await fetch(`${baseUrl}/api/dashboard/aux-operating?bookId=${bk.id}&period=2026-11&dim=%E9%83%A8%E9%97%A8&scope=ytd`, { headers: { Authorization: `Bearer ${tokOwner}` } });
    const bkAux = await bkAuxRes.json();
    assert.ok(bkAux.rows.filter((r) => !r.name.startsWith('(未挂')).length >= 5, '本部部门与项目按部门核算应有 >=5 个部门');

    const stmtExp = await fetch(`${baseUrl}/api/statements/export?bookId=${bk.id}&period=2026-11`, { headers: { Authorization: `Bearer ${tokOwner}` } });
    assert.equal(stmtExp.status, 200, '单主体报表 Excel 导出成功');

    console.log('\nALL v7.1 CHECKS PASSED WITH 0.00 DISCREPANCY!');
    console.log('--- 本部 2026-11 实算汇总 ---', bkPl.summary);
    console.log('--- xx有限 2026-11 实算汇总 ---', { rawAssets: xxBsRaw.totalAssetsCents / 100, reclassAssets: xxBsRe.totalAssetsCents / 100, pl: xxPl.summary });
    console.log('--- 本部预警数 ---', bkAlerts.counts, '--- xx预警数 ---', xxAlerts.counts);
  } finally {
    server.close();
  }
}

run().catch((err) => {
  console.error('VERIFY FAILED:', err);
  process.exit(1);
});
