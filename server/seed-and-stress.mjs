import fs from 'node:fs';
import path from 'node:path';
import { realDb, hashPassword, normalizeCents } from './db.mjs';
import { BUILTIN_PRESETS, parseAndValidateImport, commitImport } from './importer.mjs';
import { ensureRulesSeeded, runAlertsForBookPeriod } from './alert-engine.mjs';
import { syncMaskedDb } from './ai-desensitizer.mjs';
import { ensureBaikuang11mSeeded } from './seed-baikuang-11m.mjs';

const RESEARCH_DIR = '/Users/longxiang/.gemini/项目库/财务总监工作台调研';
const REAL_SAMPLES_DIR = path.join(RESEARCH_DIR, '真实测试样本');
const DEMO_SAMPLES_DIR = path.join(RESEARCH_DIR, '参考资料与演示数据');

export const GROUP_ROSTER_37 = [
  '那荷矿',
  '广西百色那荷矿业有限责任公司',
  '广西东怀矿业有限责任公司',
  '广西百矿红岭矿业有限责任公司',
  '百色双田矿业有限公司',
  '广西百矿煤业有限公司',
  '广西百色银海发电有限公司',
  '百色百矿水电投资有限公司',
  '广西德保百矿发电有限公司',
  '百色百矿发电有限公司',
  '百色百矿发电有限公司田东电厂',
  '广西百矿铝业有限公司',
  '广西田林百矿铝业有限公司',
  '广西德保百矿铝业有限公司',
  '广西德保县乡村综合投资开发有限公司',
  '广西隆林百矿铝业有限公司',
  '广西隆林产业扶贫开发有限公司',
  '广西百铭新材料有限公司',
  '广西百捷贸易有限公司',
  '广西百矿冶金技术研究有限公司',
  '吉利百矿集团有限公司(本部)',
  '田林百矿田田碳素有限公司',
  '广西百矿氧化铝有限公司',
  '广西平果百矿高新铝业有限公司',
  '广西百矿新能源科技有限公司',
  '靖西市锰矿有限责任公司',
  '靖西百矿锰业有限公司',
  '靖西市华荣锰业有限公司',
  '广西百矿新材料技术有限公司',
  '广西百色矿山机械厂有限公司',
  '广西百色福禄矿业有限责任公司',
  '六盘水市六枝特区六龙煤业有限公司',
  '百色新铝电力有限公司',
  '广西星湖电力科技有限公司',
  '广西星湖新能源有限公司',
  '铝产品交易中心',
  '国盟',
];

function seedDemoDataForPlaceholderBook(bookId, bookName, idx) {
  const periods = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];
  const baseCap = (12000000 + (idx % 9) * 3500000) * 100;
  let cash = Math.round(baseCap * 0.45);
  let ar = (1800000 + (idx % 7) * 420000) * 100;
  let inv = (2200000 + (idx % 5) * 380000) * 100;
  const fixedOrig = Math.round(baseCap * 0.55);
  let accumDep = Math.round(fixedOrig * 0.18);
  let ap = (1400000 + (idx % 6) * 280000) * 100;
  let retEarn = (cash + ar + inv + fixedOrig - accumDep) - ap - baseCap;

  const customers = [
    { code: `C${idx}01`, name: `${bookName.slice(0, 4)}大宗贸易客户A` },
    { code: `C${idx}02`, name: `${bookName.slice(0, 4)}下游加工客户B` },
    { code: `C${idx}03`, name: `${bookName.slice(0, 4)}区域能源客户C` },
  ];
  const suppliers = [
    { code: `S${idx}01`, name: `${bookName.slice(0, 4)}原材料供应商甲` },
    { code: `S${idx}02`, name: `${bookName.slice(0, 4)}设备运维供应商乙` },
  ];

  const insTb = realDb.prepare(`
    INSERT OR REPLACE INTO trial_balances(book_id, period, account_code, account_name, open_dr, open_cr, period_dr, period_cr, end_dr, end_cr)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insAux = realDb.prepare(`
    INSERT OR REPLACE INTO aux_balances(book_id, period, account_code, account_name, aux_dim, aux_code, aux_name, open_dr, open_cr, period_dr, period_cr, end_dr, end_cr)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insJe = realDb.prepare(`
    INSERT INTO journal_entries(
      book_id, period, voucher_date, voucher_no, line_no, summary,
      account_code, account_name, account_fullname, root_code, root_name,
      debit_cents, credit_cents, aux_customer, aux_supplier, maker, checker, is_closing
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '演示初始化', '系统复核', ?)
  `);

  let ytdProfit = 0;
  for (let pi = 0; pi < periods.length; pi++) {
    const p = periods[pi];
    const rev = (2600000 + ((idx + pi) % 6) * 480000) * 100;
    const cost = Math.round(rev * 0.72);
    const tax = Math.round(rev * 0.012);
    const sell = Math.round(rev * 0.035);
    const admin = Math.round(rev * 0.085);
    const fin = Math.round(rev * 0.012);
    const dep = Math.round(fixedOrig * 0.005);
    const adminCash = admin - dep;
    const periodProfit = rev - cost - tax - sell - admin - fin;

    const openCash = cash;
    const openAr = ar;
    const openInv = inv;
    const openDep = accumDep;
    const openAp = ap;
    const openProfit = ytdProfit;

    const collected = Math.round(rev * 0.92);
    const purchase = Math.round(cost * 0.96);
    const paidAp = Math.round(purchase * 0.90);

    cash = cash + collected - paidAp - tax - sell - adminCash - fin;
    ar = ar + rev - collected;
    inv = inv + purchase - cost;
    accumDep = accumDep + dep;
    ap = ap + purchase - paidAp;
    ytdProfit = ytdProfit + periodProfit;

    insTb.run(bookId, p, '1002', '银行存款', openCash, 0, collected, paidAp + tax + sell + adminCash + fin, cash, 0);
    insTb.run(bookId, p, '1122', '应收账款', openAr, 0, rev, collected, ar, 0);
    insTb.run(bookId, p, '1405', '库存商品', openInv, 0, purchase, cost, inv, 0);
    insTb.run(bookId, p, '1601', '固定资产', fixedOrig, 0, 0, 0, fixedOrig, 0);
    insTb.run(bookId, p, '1602', '累计折旧', 0, openDep, 0, dep, 0, accumDep);
    insTb.run(bookId, p, '2202', '应付账款', 0, openAp, paidAp, purchase, 0, ap);
    insTb.run(bookId, p, '4001', '实收资本', 0, baseCap, 0, 0, 0, baseCap);
    insTb.run(bookId, p, '4103', '本年利润', 0, openProfit, 0, periodProfit, 0, ytdProfit);
    insTb.run(bookId, p, '4104', '利润分配-未分配利润', 0, retEarn, 0, 0, 0, retEarn);
    insTb.run(bookId, p, '6001', '主营业务收入', 0, 0, rev, rev, 0, 0);
    insTb.run(bookId, p, '6401', '主营业务成本', 0, 0, cost, cost, 0, 0);
    insTb.run(bookId, p, '6403', '税金及附加', 0, 0, tax, tax, 0, 0);
    insTb.run(bookId, p, '6601', '销售费用', 0, 0, sell, sell, 0, 0);
    insTb.run(bookId, p, '6602', '管理费用', 0, 0, admin, admin, 0, 0);
    insTb.run(bookId, p, '6603', '财务费用', 0, 0, fin, fin, 0, 0);

    // Aux balances for AR (split 50% / 30% / 20%) & AP (split 60% / 40%)
    const cWeights = [0.5, 0.3, 0.2];
    let cRemO = openAr, cRemDr = rev, cRemCr = collected, cRemE = ar;
    customers.forEach((c, ci) => {
      const last = ci === customers.length - 1;
      const o = last ? cRemO : Math.round(openAr * cWeights[ci]);
      const d = last ? cRemDr : Math.round(rev * cWeights[ci]);
      const cr = last ? cRemCr : Math.round(collected * cWeights[ci]);
      const e = last ? cRemE : Math.round(ar * cWeights[ci]);
      cRemO -= o; cRemDr -= d; cRemCr -= cr; cRemE -= e;
      insAux.run(bookId, p, '1122', '应收账款', '客户', c.code, c.name, o, 0, d, cr, e, 0);
    });
    const sWeights = [0.6, 0.4];
    let sRemO = openAp, sRemDr = paidAp, sRemCr = purchase, sRemE = ap;
    suppliers.forEach((s, si) => {
      const last = si === suppliers.length - 1;
      const o = last ? sRemO : Math.round(openAp * sWeights[si]);
      const d = last ? sRemDr : Math.round(paidAp * sWeights[si]);
      const cr = last ? sRemCr : Math.round(purchase * sWeights[si]);
      const e = last ? sRemE : Math.round(ap * sWeights[si]);
      sRemO -= o; sRemDr -= d; sRemCr -= cr; sRemE -= e;
      insAux.run(bookId, p, '2202', '应付账款', '供应商', s.code, s.name, 0, o, d, cr, 0, e);
    });

    // Balanced vouchers (6 business + 1 closing)
    insJe.run(bookId, p, `${p}-05`, '记-0001', 1, '确认本月主营销售收入', '1122', '应收账款', '应收账款', '1122', '应收账款', rev, 0, customers[0].name, '', 0);
    insJe.run(bookId, p, `${p}-05`, '记-0001', 2, '确认本月主营销售收入', '6001', '主营业务收入', '主营业务收入', '6001', '主营业务收入', 0, rev, customers[0].name, '', 0);
    insJe.run(bookId, p, `${p}-10`, '记-0002', 1, '收到客户销售货款', '1002', '银行存款', '银行存款', '1002', '银行存款', collected, 0, '', '', 0);
    insJe.run(bookId, p, `${p}-10`, '记-0002', 2, '收到客户销售货款', '1122', '应收账款', '应收账款', '1122', '应收账款', 0, collected, customers[0].name, '', 0);
    insJe.run(bookId, p, `${p}-12`, '记-0003', 1, '采购大宗生产原材料入库', '1405', '库存商品', '库存商品', '1405', '库存商品', purchase, 0, '', suppliers[0].name, 0);
    insJe.run(bookId, p, `${p}-12`, '记-0003', 2, '采购大宗生产原材料入库', '2202', '应付账款', '应付账款', '2202', '应付账款', 0, purchase, '', suppliers[0].name, 0);
    insJe.run(bookId, p, `${p}-15`, '记-0004', 1, '支付供应商货款', '2202', '应付账款', '应付账款', '2202', '应付账款', paidAp, 0, '', suppliers[0].name, 0);
    insJe.run(bookId, p, `${p}-15`, '记-0004', 2, '支付供应商货款', '1002', '银行存款', '银行存款', '1002', '银行存款', 0, paidAp, '', '', 0);
    insJe.run(bookId, p, `${p}-25`, '记-0005', 1, '结转本月主营业务成本', '6401', '主营业务成本', '主营业务成本', '6401', '主营业务成本', cost, 0, '', '', 0);
    insJe.run(bookId, p, `${p}-25`, '记-0005', 2, '结转本月主营业务成本', '1405', '库存商品', '库存商品', '1405', '库存商品', 0, cost, '', '', 0);
    insJe.run(bookId, p, `${p}-28`, '记-0006', 1, '计提折旧及支付税费期间费用', '6403', '税金及附加', '税金及附加', '6403', '税金及附加', tax, 0, '', '', 0);
    insJe.run(bookId, p, `${p}-28`, '记-0006', 2, '计提折旧及支付税费期间费用', '6601', '销售费用', '销售费用', '6601', '销售费用', sell, 0, '', '', 0);
    insJe.run(bookId, p, `${p}-28`, '记-0006', 3, '计提折旧及支付税费期间费用', '6602', '管理费用', '管理费用', '6602', '管理费用', admin, 0, '', '', 0);
    insJe.run(bookId, p, `${p}-28`, '记-0006', 4, '计提折旧及支付税费期间费用', '6603', '财务费用', '财务费用', '6603', '财务费用', fin, 0, '', '', 0);
    insJe.run(bookId, p, `${p}-28`, '记-0006', 5, '计提折旧及支付税费期间费用', '1602', '累计折旧', '累计折旧', '1602', '累计折旧', 0, dep, '', '', 0);
    insJe.run(bookId, p, `${p}-28`, '记-0006', 6, '计提折旧及支付税费期间费用', '1002', '银行存款', '银行存款', '1002', '银行存款', 0, tax + sell + adminCash + fin, '', '', 0);
    // Closing entry
    insJe.run(bookId, p, `${p}-30`, '记-0007', 1, '结转本期损益', '6001', '主营业务收入', '主营业务收入', '6001', '主营业务收入', rev, 0, '', '', 1);
    insJe.run(bookId, p, `${p}-30`, '记-0007', 2, '结转本期损益', '6401', '主营业务成本', '主营业务成本', '6401', '主营业务成本', 0, cost, '', '', 1);
    insJe.run(bookId, p, `${p}-30`, '记-0007', 3, '结转本期损益', '6403', '税金及附加', '税金及附加', '6403', '税金及附加', 0, tax, '', '', 1);
    insJe.run(bookId, p, `${p}-30`, '记-0007', 4, '结转本期损益', '6601', '销售费用', '销售费用', '6601', '销售费用', 0, sell, '', '', 1);
    insJe.run(bookId, p, `${p}-30`, '记-0007', 5, '结转本期损益', '6602', '管理费用', '管理费用', '6602', '管理费用', 0, admin, '', '', 1);
    insJe.run(bookId, p, `${p}-30`, '记-0007', 6, '结转本期损益', '6603', '财务费用', '财务费用', '6603', '财务费用', 0, fin, '', '', 1);
    insJe.run(bookId, p, `${p}-30`, '记-0007', 7, '结转本期损益', '4103', '本年利润', '本年利润', '4103', '本年利润', 0, periodProfit, '', '', 1);
  }
}

export function batchCreateCompanies(companyNames = []) {
  const existing = new Set(realDb.prepare('SELECT name FROM books').all().map((b) => b.name));
  const insBook = realDb.prepare(`
    INSERT INTO books(code, name, standard, currency, share_ratio_bps, reclass_enabled, contract_liab_mode, period_states_json, data_origin)
    VALUES (?, ?, 'CAS', 'CNY', 10000, 1, 1, '{"2026-07":"closed","2026-08":"closed","2026-09":"closed","2026-10":"closed","2026-11":"closed"}', 'demo_placeholder')
  `);
  const insCE = realDb.prepare(`
    INSERT OR IGNORE INTO consol_entities(group_code, book_id, entity_type, share_ratio_bps, included)
    VALUES ('GROUP', ?, 'subsidiary', 10000, 1)
  `);
  const insScope = realDb.prepare('INSERT OR IGNORE INTO user_book_scopes(emp_id, book_id) VALUES (?, ?)');
  const insDict = realDb.prepare('INSERT OR IGNORE INTO desensitize_dict(category, real_name, aliases, masked_name) VALUES (?, ?, ?, ?)');

  let created = 0;
  let seq = realDb.prepare('SELECT COUNT(*) AS c FROM books').get().c + 1;
  realDb.exec('BEGIN IMMEDIATE');
  try {
    for (const rawName of companyNames) {
      const name = String(rawName || '').trim();
      if (!name || existing.has(name)) continue;
      existing.add(name);
      const code = `BK_${String(seq).padStart(2, '0')}`;
      const bkId = Number(insBook.run(code, name).lastInsertRowid);
      insCE.run(bkId);
      insScope.run('10001', bkId);
      insScope.run('10002', bkId);
      insDict.run('公司', name, code, `集团主体_${String(seq).padStart(2, '0')}`);
      seedDemoDataForPlaceholderBook(bkId, name, seq);
      seq++;
      created++;
    }
    realDb.exec('COMMIT');
  } catch (err) {
    try { realDb.exec('ROLLBACK'); } catch {}
    throw err;
  }
  if (created > 0) syncMaskedDb();
  return { created, totalBooks: realDb.prepare('SELECT COUNT(*) AS c FROM books').get().c };
}

export function ensureCompanyRosterSeeded() {
  const res = batchCreateCompanies(GROUP_ROSTER_37);
  // Ensure 吉利百矿本部 is marked as parent in consol_entities for the 2026-11 group
  const bkMain = realDb.prepare("SELECT id FROM books WHERE code = '9438'").get();
  if (bkMain) {
    realDb.prepare("UPDATE books SET data_origin = 'real' WHERE id = ?").run(bkMain.id);
  }
  return res;
}

export async function ensureInitialSeed() {
  ensureRulesSeeded();

  const insPreset = realDb.prepare(`
    INSERT OR IGNORE INTO import_presets(name, erp_vendor, file_kind, mapping_json, is_builtin)
    VALUES (?, ?, ?, ?, 1)
  `);
  for (const p of BUILTIN_PRESETS) {
    insPreset.run(p.name, p.erp_vendor, p.file_kind, JSON.stringify(p.mapping));
  }

  const bookCount = realDb.prepare('SELECT COUNT(*) AS cnt FROM books').get().cnt;
  if (bookCount > 0) {
    ensureDefaultUsers();
    ensureCompanyRosterSeeded();
    await ensureBaikuang11mSeeded();
    return { seeded: false, bookCount: realDb.prepare('SELECT COUNT(*) AS cnt FROM books').get().cnt };
  }

  const insBook = realDb.prepare(`
    INSERT INTO books(code, name, standard, currency, share_ratio_bps, reclass_enabled, contract_liab_mode, period_states_json)
    VALUES (?, ?, ?, 'CNY', ?, ?, 1, ?)
  `);

  const bkBaikuangId = Number(insBook.run(
    '9438', '吉利百矿集团有限公司(本部)', 'CAS', 10000, 1,
    JSON.stringify({ '2026-11': 'closed' })
  ).lastInsertRowid);

  const bkXxId = Number(insBook.run(
    'XX01', 'xx有限责任公司', 'CAS', 10000, 1,
    JSON.stringify({ '2026-11': 'closed' })
  ).lastInsertRowid);

  const bkAId = Number(insBook.run(
    'DEMO_A', '示例企业A有限公司', 'CAS', 10000, 1,
    JSON.stringify({ '2025-12': 'closed', '2026-01': 'closed', '2026-02': 'closed', '2026-03': 'preclose' })
  ).lastInsertRowid);

  const bkBId = Number(insBook.run(
    'DEMO_B', '示例企业B商贸有限公司', 'SAS', 8000, 1,
    JSON.stringify({ '2026-01': 'closed', '2026-02': 'closed', '2026-03': 'closed', '2026-04': 'closed', '2026-05': 'closed', '2026-06': 'closed' })
  ).lastInsertRowid);

  const insCE = realDb.prepare(`
    INSERT OR IGNORE INTO consol_entities(group_code, book_id, entity_type, share_ratio_bps, included)
    VALUES ('GROUP', ?, ?, ?, ?)
  `);
  insCE.run(bkAId, 'parent', 10000, 1);
  insCE.run(bkBId, 'subsidiary', 8000, 1);
  insCE.run(bkBaikuangId, 'subsidiary', 10000, 1);
  insCE.run(bkXxId, 'subsidiary', 10000, 1);

  const importLocalFile = async (filePath, bookId, presetName) => {
    if (!fs.existsSync(filePath)) return null;
    const buf = fs.readFileSync(filePath);
    const parsed = parseAndValidateImport(buf, path.basename(filePath), bookId, { presetName });
    if (!parsed.ok) {
      throw new Error(`种子文件 ${path.basename(filePath)} 校验失败: ${JSON.stringify(parsed.gates)}`);
    }
    return commitImport(parsed, bookId, 'system_seed', { skipSnapshot: true });
  };

  await importLocalFile(path.join(REAL_SAMPLES_DIR, '吉利百矿本部_序时账_2026-11.xlsx'), bkBaikuangId, '吉利百矿/浪潮ERP');
  await importLocalFile(path.join(REAL_SAMPLES_DIR, 'xx有限责任公司_科目余额表_2026-11.xlsx'), bkXxId, '吉利百矿/浪潮ERP');

  const aFiles = [
    'A_标准_余额表_2025.xlsx',
    'A_标准_余额表_2026Q1.xlsx',
    'A_标准_辅助余额表_2025.xlsx',
    'A_标准_辅助余额表_2026Q1.xlsx',
    'A_标准_序时账_2025.xlsx',
    'A_标准_序时账_2026Q1.xlsx',
  ];
  for (const f of aFiles) {
    await importLocalFile(path.join(DEMO_SAMPLES_DIR, f), bkAId, '标准模板');
  }
  await importLocalFile(path.join(DEMO_SAMPLES_DIR, 'B_合一_余额表_2026H1.xlsx'), bkBId, '标准模板');
  await importLocalFile(path.join(DEMO_SAMPLES_DIR, 'B_标准_序时账_2026H1.xlsx'), bkBId, '标准模板');

  const insElim = realDb.prepare(`
    INSERT INTO consol_elims(
      period, voucher_no, mode, carry_to_opening, line_item, account_code, aux_code, book_id,
      debit_cents, credit_cents, description, is_sample, idempotency_key
    ) VALUES (?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, 1, ?)
  `);
  insElim.run('2026-03', '抵-001', 'cumulative', '应付账款', '2202', 'GYS_IC_B', bkBId, 5000000, 0, '【示例抵销】集团内部往来应收应付抵销（累计口径）', 'seed_cum_1');
  insElim.run('2026-03', '抵-001', 'cumulative', '应收账款', '1122', 'KH_IC_A', bkAId, 0, 5000000, '【示例抵销】集团内部往来应收应付抵销（累计口径）', 'seed_cum_2');
  insElim.run('2026-03', '抵-001', 'delta', '应付账款', '2202', 'GYS_IC_B', bkBId, 5000000, 0, '【示例抵销】集团内部往来应收应付抵销（差额口径）', 'seed_del_1');
  insElim.run('2026-03', '抵-001', 'delta', '应收账款', '1122', 'KH_IC_A', bkAId, 0, 5000000, '【示例抵销】集团内部往来应收应付抵销（差额口径）', 'seed_del_2');

  const insDict = realDb.prepare(`
    INSERT OR IGNORE INTO desensitize_dict(category, real_name, aliases, masked_name) VALUES (?, ?, ?, ?)
  `);
  insDict.run('公司', '吉利百矿集团有限公司(本部)', '吉利百矿,百矿本部,吉利百矿集团', '主体_总部A');
  insDict.run('公司', 'xx有限责任公司', 'xx有限', '主体_子公司B');
  insDict.run('公司', '示例企业A有限公司', '示例企业A,A公司', '主体_演示A');
  insDict.run('公司', '示例企业B商贸有限公司', '示例企业B,B公司', '主体_演示B');

  ensureDefaultUsers(bkBaikuangId, bkXxId, bkAId, bkBId);

  runAlertsForBookPeriod(bkBaikuangId, '2026-11');
  runAlertsForBookPeriod(bkXxId, '2026-11');
  runAlertsForBookPeriod(bkAId, '2026-03');
  runAlertsForBookPeriod(bkBId, '2026-03');

  ensureCompanyRosterSeeded();
  await ensureBaikuang11mSeeded();
  syncMaskedDb();

  return { seeded: true, bookCount: realDb.prepare('SELECT COUNT(*) AS cnt FROM books').get().cnt };
}

export function ensureDefaultUsers(bkBaikuangId, bkXxId, bkAId, bkBId) {
  const existing = realDb.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (existing > 0) return;

  const books = realDb.prepare('SELECT id, code FROM books').all();
  const findId = (code) => books.find((b) => b.code === code)?.id;
  const idBK = bkBaikuangId || findId('9438');
  const idXX = bkXxId || findId('XX01');
  const idA = bkAId || findId('DEMO_A');
  const idB = bkBId || findId('DEMO_B');

  const pwHash = hashPassword('Zhiheng@2026');
  const insU = realDb.prepare(`
    INSERT OR IGNORE INTO users(emp_id, name, role, dept, password_hash, enabled, is_stress_demo)
    VALUES (?, ?, ?, ?, ?, 1, 0)
  `);
  insU.run('10001', '集团财务总监', 'owner', '集团财务部', pwHash);
  insU.run('10002', '集团合并分析员', 'analyst', '集团财务数字化与合并组', pwHash);
  insU.run('20001', '分公司主办会计', 'accountant', '本部及A公司核算组', pwHash);
  insU.run('30001', '内审只读成员', 'viewer', '集团审计监察部', pwHash);

  const insScope = realDb.prepare('INSERT OR IGNORE INTO user_book_scopes(emp_id, book_id) VALUES (?, ?)');
  for (const id of [idBK, idXX, idA, idB].filter(Boolean)) {
    insScope.run('10001', id);
    insScope.run('10002', id);
  }
  if (idBK) insScope.run('20001', idBK);
  if (idA) insScope.run('20001', idA);
  if (idXX) insScope.run('30001', idXX);
  if (idA) insScope.run('30001', idA);
}

export function getStressStatus() {
  const stressBooks = realDb.prepare('SELECT COUNT(*) AS cnt FROM books WHERE is_stress_demo = 1').get().cnt;
  const stressUsers = realDb.prepare('SELECT COUNT(*) AS cnt FROM users WHERE is_stress_demo = 1').get().cnt;
  const totalBooks = realDb.prepare('SELECT COUNT(*) AS cnt FROM books').get().cnt;
  const totalUsers = realDb.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  const totalJe = realDb.prepare('SELECT COUNT(*) AS cnt FROM journal_entries').get().cnt;
  return { active: stressBooks > 0, stressBooks, stressUsers, totalBooks, totalUsers, totalJe };
}

export function enableStressSandbox() {
  if (getStressStatus().active) return getStressStatus();

  const branchNames = [
    '百色发电分公司', '靖西铝业有限公司', '田东煤电有限公司', '德保新能源有限公司',
    '隆林矿业开发有限公司', '右江物流供应链有限公司', '平果炭素制造有限公司', '那坡风电运营有限公司',
    '凌云综合能源有限公司', '乐业矿产贸易有限公司', '南宁财务共享中心', '钦州港口储运有限公司',
    '防城港氧化铝贸易公司', '崇左建材科技有限公司', '河池环保资源有限公司', '柳州装备维保有限公司',
    '桂林机电工程有限公司', '玉林电力检修有限公司', '贵港售电服务有限公司', '贺州储能科技有限公司',
    '梧州再生资源有限公司', '北海海运代理有限公司',
  ];

  const periods = ['2026-01', '2026-02', '2026-03'];
  const pwHash = hashPassword('Zhiheng@2026');

  realDb.exec('BEGIN IMMEDIATE');
  try {
    const insBook = realDb.prepare(`
      INSERT INTO books(code, name, standard, currency, share_ratio_bps, reclass_enabled, contract_liab_mode, period_states_json, is_stress_demo)
      VALUES (?, ?, 'CAS', 'CNY', ?, 1, 1, '{"2026-01":"closed","2026-02":"closed","2026-03":"closed"}', 1)
    `);
    const insCE = realDb.prepare(`
      INSERT OR IGNORE INTO consol_entities(group_code, book_id, entity_type, share_ratio_bps, included)
      VALUES ('GROUP', ?, 'subsidiary', ?, 1)
    `);
    const insTb = realDb.prepare(`
      INSERT INTO trial_balances(book_id, period, account_code, account_name, open_dr, open_cr, period_dr, period_cr, end_dr, end_cr)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insJe = realDb.prepare(`
      INSERT INTO journal_entries(
        book_id, period, voucher_date, voucher_no, line_no, summary,
        account_code, account_name, account_fullname, root_code, root_name,
        debit_cents, credit_cents, maker, checker, is_closing
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '系统压测', '自动复核', 0)
    `);
    const insUser = realDb.prepare(`
      INSERT OR IGNORE INTO users(emp_id, name, role, dept, password_hash, enabled, is_stress_demo)
      VALUES (?, ?, ?, ?, ?, 1, 1)
    `);
    const insScope = realDb.prepare('INSERT OR IGNORE INTO user_book_scopes(emp_id, book_id) VALUES (?, ?)');

    const stressBookIds = [];

    for (let i = 0; i < branchNames.length; i++) {
      const code = `STRESS_${String(i + 1).padStart(2, '0')}`;
      const ratio = i % 4 === 0 ? 8000 : 10000;
      const bkId = Number(insBook.run(code, `【压测】${branchNames[i]}`, ratio).lastInsertRowid);
      stressBookIds.push(bkId);
      insCE.run(bkId, ratio);

      const baseCash = (5000000 + i * 350000) * 100;
      const baseRev = (1200000 + i * 85000) * 100;
      const baseCost = Math.round(baseRev * 0.65);
      const baseExp = Math.round(baseRev * 0.18);
      const baseProfit = baseRev - baseCost - baseExp;
      const baseCap = baseCash;

      for (let pi = 0; pi < periods.length; pi++) {
        const p = periods[pi];
        const openProfit = baseProfit * pi;
        const endProfit = baseProfit * (pi + 1);
        const openCash = baseCash + openProfit;
        const endCash = baseCash + endProfit;
        const pDrCash = baseRev;
        const pCrCash = baseCost + baseExp;

        insTb.run(bkId, p, '1002', '银行存款', openCash, 0, pDrCash, pCrCash, endCash, 0);
        insTb.run(bkId, p, '4001', '实收资本', 0, baseCap, 0, 0, 0, baseCap);
        insTb.run(bkId, p, '4103', '本年利润', 0, openProfit, 0, baseProfit, 0, endProfit);
        insTb.run(bkId, p, '6001', '主营业务收入', 0, 0, baseRev, baseRev, 0, 0);
        insTb.run(bkId, p, '6401', '主营业务成本', 0, 0, baseCost, baseCost, 0, 0);
        insTb.run(bkId, p, '6602', '管理费用', 0, 0, baseExp, baseExp, 0, 0);

        const vCount = 100;
        const chunkRev = Math.floor(baseRev / vCount);
        const remRev = baseRev - chunkRev * vCount;
        const chunkCost = Math.floor(baseCost / vCount);
        const remCost = baseCost - chunkCost * vCount;
        const chunkExp = Math.floor(baseExp / vCount);
        const remExp = baseExp - chunkExp * vCount;

        for (let v = 1; v <= vCount; v++) {
          const day = String(((v - 1) % 28) + 1).padStart(2, '0');
          const vDate = `${p}-${day}`;
          const vno = `S-${p.slice(5)}-${String(v).padStart(4, '0')}`;
          const rv = v === vCount ? chunkRev + remRev : chunkRev;
          const cv = v === vCount ? chunkCost + remCost : chunkCost;
          const ev = v === vCount ? chunkExp + remExp : chunkExp;

          insJe.run(bkId, p, vDate, vno, 1, '压测销售回款', '1002', '银行存款', '银行存款', '1002', '银行存款', rv, 0);
          insJe.run(bkId, p, vDate, vno, 2, '压测销售收入', '6001', '主营业务收入', '主营业务收入', '6001', '主营业务收入', 0, rv);
          insJe.run(bkId, p, vDate, vno, 3, '压测成本结转', '6401', '主营业务成本', '主营业务成本', '6401', '主营业务成本', cv, 0);
          insJe.run(bkId, p, vDate, vno, 4, '压测管理支出', '6602', '管理费用', '管理费用', '6602', '管理费用', ev, 0);
          insJe.run(bkId, p, vDate, vno, 5, '压测经营付款', '1002', '银行存款', '银行存款', '1002', '银行存款', 0, cv + ev);
        }
      }
    }

    const rolesDist = [
      ...Array(2).fill('owner'),
      ...Array(8).fill('analyst'),
      ...Array(44).fill('accountant'),
      ...Array(19).fill('viewer'),
    ];
    for (let u = 0; u < rolesDist.length; u++) {
      const empId = String(50001 + u);
      const role = rolesDist[u];
      const assignedBk = stressBookIds[u % stressBookIds.length];
      insUser.run(empId, `压测成员_${String(u + 1).padStart(2, '0')}`, role, branchNames[u % branchNames.length], pwHash);
      insScope.run(empId, assignedBk);
    }

    realDb.exec('COMMIT');
  } catch (err) {
    try { realDb.exec('ROLLBACK'); } catch {}
    throw err;
  }

  syncMaskedDb();
  return getStressStatus();
}

export function clearStressSandbox() {
  realDb.exec('BEGIN IMMEDIATE');
  try {
    const ids = realDb.prepare('SELECT id FROM books WHERE is_stress_demo = 1').all().map((r) => r.id);
    if (ids.length) {
      const ph = ids.map(() => '?').join(',');
      realDb.prepare(`DELETE FROM trial_balances WHERE book_id IN (${ph})`).run(...ids);
      realDb.prepare(`DELETE FROM aux_balances WHERE book_id IN (${ph})`).run(...ids);
      realDb.prepare(`DELETE FROM journal_entries WHERE book_id IN (${ph})`).run(...ids);
      realDb.prepare(`DELETE FROM alert_states WHERE book_id IN (${ph})`).run(...ids);
      realDb.prepare(`DELETE FROM consol_entities WHERE book_id IN (${ph})`).run(...ids);
      realDb.prepare(`DELETE FROM user_book_scopes WHERE book_id IN (${ph})`).run(...ids);
      realDb.prepare(`DELETE FROM books WHERE id IN (${ph})`).run(...ids);
    }
    const uIds = realDb.prepare('SELECT emp_id FROM users WHERE is_stress_demo = 1').all().map((r) => r.emp_id);
    if (uIds.length) {
      const uph = uIds.map(() => '?').join(',');
      realDb.prepare(`DELETE FROM user_book_scopes WHERE emp_id IN (${uph})`).run(...uIds);
      realDb.prepare(`DELETE FROM sessions WHERE emp_id IN (${uph})`).run(...uIds);
      realDb.prepare(`DELETE FROM users WHERE emp_id IN (${uph})`).run(...uIds);
    }
    realDb.prepare("DELETE FROM desensitize_dict WHERE real_name LIKE '【压测】%'").run();
    realDb.exec('COMMIT');
  } catch (err) {
    try { realDb.exec('ROLLBACK'); } catch {}
    throw err;
  }

  syncMaskedDb();
  return getStressStatus();
}
