import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  realDb, verifyPassword, hashPassword, getSetting, setSetting, writeAudit,
  createSnapshot, listSnapshots, restoreSnapshot,
  exportEncryptedBackup, importEncryptedBackup,
  normalizeCents, toCents, formatYuan,
} from './server/db.mjs';
import { buildXlsx, buildDocx, parseXlsx, parseCsv } from './server/xlsx-docx.mjs';
import {
  previewExcelBuffer, parseAndValidateImport, commitImport, registerAfterImportHook,
} from './server/importer.mjs';
import {
  getBook, getBookPeriods, computeBalanceSheet, computeIncomeStatement,
  drillDown, computeDashboard, computeConsolidation, getAuthorizedBookIds,
  computeAuxOperating, computeGroupParallelStatements, computeUnifiedCoa,
} from './server/finance-engine.mjs';
import {
  runAlertsForBookPeriod, buildCustomRuleFromNaturalLanguage, ensureRulesSeeded, getBookPeriodState,
} from './server/alert-engine.mjs';
import {
  syncMaskedDb, runMaskedAiTools, callConfiguredLlm, getDesensitizeConfig,
  exportMaskedWorkbook, smartRestoreOfflineText, restoreOfflineTable, buildDictMaps,
  getCompanyProfile, saveCompanyProfile, buildMaskedPromptBundle, restoreBracketedAmounts,
  testMaskPreview, runLeakSelfCheck, getMaskedDbStatus, fetchProviderModels, testProviderConnection,
} from './server/ai-desensitizer.mjs';
import {
  ensureInitialSeed, getStressStatus, enableStressSandbox, clearStressSandbox, batchCreateCompanies,
} from './server/seed-and-stress.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 3080);
const DEMO_MODE = process.env.DEMO_MODE !== '0';

registerAfterImportHook(() => {
  try { syncMaskedDb(); } catch {}
});

function getLanIp() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const net of ifaces[name] || []) {
      if (net.family === 'IPv4' && !net.internal) return net.address;
    }
  }
  return '127.0.0.1';
}

function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function readBody(req, maxBytes = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let len = 0;
    req.on('data', (c) => {
      len += c.length;
      if (len > maxBytes) {
        req.destroy();
        reject(new Error('请求体超过 25MB 限制'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  const buf = await readBody(req);
  if (!buf.length) return {};
  return JSON.parse(buf.toString('utf8'));
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sendBinary(res, status, buf, contentType, filename = '') {
  const headers = {
    'Content-Type': contentType,
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
  };
  if (filename) {
    headers['Content-Disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`;
  }
  res.writeHead(status, headers);
  res.end(buf);
}

function getSessionUser(req) {
  const cookies = parseCookies(req);
  let token = cookies.zh_sid || '';
  if (!token && req.headers.authorization?.startsWith('Bearer ')) {
    token = req.headers.authorization.slice(7).trim();
  }
  if (!token) return null;
  const sess = realDb.prepare(`
    SELECT s.token, u.emp_id, u.name, u.role, u.dept, u.enabled
    FROM sessions s JOIN users u ON u.emp_id = s.emp_id
    WHERE s.token = ? AND s.expires_at > datetime('now','localtime')
  `).get(token);
  if (!sess || !sess.enabled) return null;
  return sess;
}

function checkBookAccess(user, bookId) {
  const allowed = getAuthorizedBookIds(user);
  return allowed.includes(Number(bookId));
}

function requireWrite(user, res) {
  if (user.role === 'viewer') {
    sendJson(res, 403, { error: '只读角色禁止执行写入或修改操作' });
    return false;
  }
  return true;
}

function requireOwner(user, res) {
  if (user.role !== 'owner') {
    sendJson(res, 403, { error: '该操作仅限集团负责人 (owner) 执行' });
    return false;
  }
  return true;
}

function renderDynamicTags(templateText, bookId, period) {
  const dash = computeDashboard(bookId, period);
  const pl = dash.plMonth;
  const bs = dash.bs;
  const kpiMap = Object.fromEntries(dash.kpis.map((k) => [k.key, k]));
  const tags = {
    '主体名称': dash.bookName,
    '会计期间': period,
    '本月营业收入': `${formatYuan(pl.summary.revenueCents)} 元`,
    '本年累计营业收入': `${formatYuan(dash.plYtd.summary.revenueCents)} 元`,
    '本月营业成本': `${formatYuan(pl.summary.costCents)} 元`,
    '本月毛利': `${formatYuan(pl.summary.grossProfitCents)} 元`,
    '综合毛利率': `${kpiMap.gross_margin?.ratio ?? 0}%`,
    '本月净利润': `${formatYuan(pl.summary.netProfitCents)} 元`,
    '本年累计净利润': `${formatYuan(dash.plYtd.summary.netProfitCents)} 元`,
    '销售净利率': `${kpiMap.net_margin?.ratio ?? 0}%`,
    '期间费用合计': `${formatYuan(pl.summary.periodExpenseCents)} 元`,
    '期间费用率': `${kpiMap.exp_rate?.ratio ?? 0}%`,
    '资产总计': `${formatYuan(bs.totalAssetsCents)} 元`,
    '负债合计': `${formatYuan(bs.totalLiabsCents)} 元`,
    '所有者权益合计': `${formatYuan(bs.totalEquityCents)} 元`,
    '资产负债率': kpiMap.debt_ratio?.ratio !== null ? `${kpiMap.debt_ratio?.ratio}%` : '—',
    '货币资金': `${formatYuan(kpiMap.cash?.amountCents || 0)} 元`,
    '应收账款净额': `${formatYuan(kpiMap.ar?.amountCents || 0)} 元`,
  };
  let rendered = String(templateText ?? '');
  for (const [k, v] of Object.entries(tags)) {
    rendered = rendered.split(`{{${k}}}`).join(v);
  }
  return { rendered, tags, dash };
}

function getOpenApiSpec() {
  return {
    openapi: '3.0.3',
    info: {
      title: '智衡·集团财务总监工作台 OpenAPI v1',
      version: '7.0.0',
      description: '支持内网 ERP/RPA 自动推送账套、拉取预警与集团合并抵销分录',
    },
    paths: {
      '/api/v1/books': { get: { summary: '获取当前授权账套列表及期间完备度' } },
      '/api/v1/alerts': { get: { summary: '获取指定账套与期间的实时风险预警列表' } },
      '/api/v1/import': { post: { summary: '推送 Base64 编码的 Excel/CSV 文件并执行 6 项硬校验门禁（不通过返回 422）' } },
      '/api/v1/consol/elims': { post: { summary: '写入合并抵销分录（借贷不平返回 422，重复幂等键返回 409）' } },
    },
  };
}

async function handleApi(req, res, urlObj) {
  const pathname = urlObj.pathname;
  const method = req.method;
  const ip = req.socket.remoteAddress || '';

  if (pathname === '/api/auth/config' && method === 'GET') {
    return sendJson(res, 200, {
      demoMode: DEMO_MODE,
      lanUrl: `http://${getLanIp()}:${PORT}`,
      demoAccounts: DEMO_MODE ? [
        { empId: '10001', label: '集团财务总监 (owner · 全集团)', role: 'owner' },
        { empId: '10002', label: '集团合并分析员 (analyst · 全集团)', role: 'analyst' },
        { empId: '20001', label: '分公司主办会计 (accountant · 仅本部+A公司)', role: 'accountant' },
        { empId: '30001', label: '审计只读成员 (viewer · 仅xx+A公司只读)', role: 'viewer' },
      ] : [],
    });
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const body = await readJson(req);
    const empId = String(body.empId || '').trim();
    const password = String(body.password || '');
    const user = realDb.prepare('SELECT * FROM users WHERE emp_id = ?').get(empId);
    if (!user || !user.enabled) {
      return sendJson(res, 401, { error: '工号不存在或已停用' });
    }
    const okDemoQuick = DEMO_MODE && body.demoQuick === true && ['10001', '10002', '20001', '30001'].includes(empId);
    if (!okDemoQuick && !verifyPassword(password, user.password_hash)) {
      return sendJson(res, 401, { error: '工号或密码错误' });
    }
    const token = crypto.randomBytes(24).toString('hex');
    realDb.prepare(`
      INSERT INTO sessions(token, emp_id, expires_at) VALUES (?, ?, datetime('now','localtime','+7 days'))
    `).run(token, user.emp_id);
    writeAudit(user.emp_id, 'login', user.emp_id, { okDemoQuick }, ip);
    return sendJson(res, 200, {
      ok: true,
      token,
      user: { empId: user.emp_id, name: user.name, role: user.role, dept: user.dept },
    }, {
      'Set-Cookie': `zh_sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`,
    });
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    const cookies = parseCookies(req);
    if (cookies.zh_sid) realDb.prepare('DELETE FROM sessions WHERE token = ?').run(cookies.zh_sid);
    return sendJson(res, 200, { ok: true }, {
      'Set-Cookie': 'zh_sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
    });
  }

  if (pathname === '/api/v1/openapi.json' && method === 'GET') {
    return sendJson(res, 200, getOpenApiSpec());
  }

  const user = getSessionUser(req);
  if (!user) {
    return sendJson(res, 401, { error: '未登录或会话已过期，请先使用工号登录' });
  }

  if (pathname === '/api/auth/me' && method === 'GET') {
    const allowedIds = getAuthorizedBookIds(user);
    return sendJson(res, 200, {
      user: { empId: user.emp_id, name: user.name, role: user.role, dept: user.dept },
      allowedBookIds: allowedIds,
      demoMode: DEMO_MODE,
      lanUrl: `http://${getLanIp()}:${PORT}`,
    });
  }

  if ((pathname === '/api/books' || pathname === '/api/v1/books') && method === 'GET') {
    const allowedIds = getAuthorizedBookIds(user);
    if (!allowedIds.length) return sendJson(res, 200, { books: [] });
    const ph = allowedIds.map(() => '?').join(',');
    const rows = realDb.prepare(`SELECT * FROM books WHERE id IN (${ph}) ORDER BY (data_origin = 'real') DESC, is_stress_demo ASC, id ASC`).all(...allowedIds);
    const books = rows.map((b) => {
      const pInfo = getBookPeriods(b.id);
      const latestPeriod = pInfo.periods[pInfo.periods.length - 1] || '';
      const latestYear = latestPeriod ? latestPeriod.slice(0, 4) : '2026';
      const alertRows = latestPeriod
        ? realDb.prepare("SELECT severity FROM alert_states WHERE book_id = ? AND period = ? AND status IN ('open','review')").all(b.id, latestPeriod)
        : [];
      const alertCounts = {
        high: alertRows.filter((a) => a.severity === 'high').length,
        medium: alertRows.filter((a) => a.severity === 'medium').length,
        low: alertRows.filter((a) => a.severity === 'low').length,
      };
      const monthMatrix = Array.from({ length: 12 }, (_, idx) => {
        const p = `${latestYear}-${String(idx + 1).padStart(2, '0')}`;
        const hasTb = pInfo.tbPeriods.has(p);
        const hasJe = pInfo.jePeriods.has(p);
        const st = getBookPeriodState(b, p);
        let status = 'missing';
        if (hasTb && hasJe) status = st === 'closed' ? 'full' : 'unclosed';
        else if (hasTb) status = st === 'closed' ? 'tb_only' : 'unclosed';
        else if (hasJe) status = 'journal_only';
        return { period: p, month: idx + 1, status };
      });
      const jeCount = realDb.prepare('SELECT COUNT(*) AS c FROM journal_entries WHERE book_id = ?').get(b.id).c;
      const tbCount = realDb.prepare('SELECT COUNT(*) AS c FROM trial_balances WHERE book_id = ?').get(b.id).c;
      return {
        ...b,
        dataOrigin: b.data_origin || 'real',
        periods: pInfo.periods,
        latestPeriod,
        latestYear,
        monthMatrix,
        completeness: pInfo.completeness,
        openAlerts: alertRows.length,
        alertCounts,
        jeCount,
        tbCount,
      };
    });
    return sendJson(res, 200, { books });
  }

  if (pathname === '/api/books/batch-roster' && method === 'POST') {
    if (!requireOwner(user, res)) return;
    const body = await readJson(req);
    const names = Array.isArray(body.names) ? body.names : String(body.text || '').split(/\r?\n/);
    const out = batchCreateCompanies(names);
    writeAudit(user.emp_id, 'batch_roster', String(out.created), out, ip);
    return sendJson(res, 201, out);
  }

  const bookEditMatch = /^\/api\/books\/(\d+)$/.exec(pathname);
  if (bookEditMatch && method === 'PUT') {
    if (!requireWrite(user, res)) return;
    const bookId = Number(bookEditMatch[1]);
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权编辑该账套' });
    const body = await readJson(req);
    realDb.prepare('UPDATE books SET name = COALESCE(?, name), credit_code = COALESCE(?, credit_code), share_ratio_bps = COALESCE(?, share_ratio_bps) WHERE id = ?')
      .run(body.name ?? null, body.creditCode ?? null, body.shareRatioBps !== undefined ? Number(body.shareRatioBps) : null, bookId);
    if (body.shareRatioBps !== undefined) {
      realDb.prepare('UPDATE consol_entities SET share_ratio_bps = ? WHERE book_id = ?').run(Number(body.shareRatioBps), bookId);
    }
    syncMaskedDb();
    return sendJson(res, 200, { ok: true });
  }
  if (bookEditMatch && method === 'DELETE') {
    if (!requireOwner(user, res)) return;
    const bookId = Number(bookEditMatch[1]);
    realDb.exec('BEGIN IMMEDIATE');
    try {
      for (const tbl of ['trial_balances', 'aux_balances', 'journal_entries', 'alert_states', 'manual_adjustments', 'erp_report_snapshots', 'consol_entities', 'user_book_scopes']) {
        realDb.prepare(`DELETE FROM ${tbl} WHERE book_id = ?`).run(bookId);
      }
      realDb.prepare('DELETE FROM books WHERE id = ?').run(bookId);
      realDb.exec('COMMIT');
    } catch (err) {
      try { realDb.exec('ROLLBACK'); } catch {}
      throw err;
    }
    syncMaskedDb();
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/books' && method === 'POST') {
    if (!requireWrite(user, res)) return;
    const body = await readJson(req);
    const code = String(body.code || '').trim();
    const name = String(body.name || '').trim();
    const standard = body.standard === 'SAS' ? 'SAS' : 'CAS';
    const shareRatioBps = Number(body.shareRatioBps ?? 10000);
    if (!code || !name) return sendJson(res, 422, { error: '账套编码与名称不能为空' });
    const id = Number(realDb.prepare(`
      INSERT INTO books(code, name, standard, share_ratio_bps) VALUES (?, ?, ?, ?)
    `).run(code, name, standard, shareRatioBps).lastInsertRowid);
    realDb.prepare('INSERT OR IGNORE INTO consol_entities(group_code, book_id, entity_type, share_ratio_bps, included) VALUES (?, ?, ?, ?, 1)')
      .run('GROUP', id, 'subsidiary', shareRatioBps);
    realDb.prepare('INSERT OR IGNORE INTO user_book_scopes(emp_id, book_id) VALUES (?, ?)').run(user.emp_id, id);
    writeAudit(user.emp_id, 'create_book', String(id), { code, name }, ip);
    syncMaskedDb();
    return sendJson(res, 201, { ok: true, id });
  }

  const bookSetMatch = /^\/api\/books\/(\d+)\/settings$/.exec(pathname);
  if (bookSetMatch && method === 'PUT') {
    if (!requireWrite(user, res)) return;
    const bookId = Number(bookSetMatch[1]);
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权修改该账套配置' });
    const book = getBook(bookId);
    const body = await readJson(req);
    let pStates = {};
    try { pStates = JSON.parse(book.period_states_json || '{}'); } catch {}
    if (body.period && body.periodState) {
      pStates[body.period] = body.periodState;
    }
    const reclass = body.reclassEnabled !== undefined ? (body.reclassEnabled ? 1 : 0) : book.reclass_enabled;
    const contract = body.contractLiabMode !== undefined ? (body.contractLiabMode ? 1 : 0) : book.contract_liab_mode;
    const mat = body.materialityMode || book.materiality_mode;
    realDb.prepare(`
      UPDATE books SET reclass_enabled = ?, contract_liab_mode = ?, period_states_json = ?, materiality_mode = ? WHERE id = ?
    `).run(reclass, contract, JSON.stringify(pStates), mat, bookId);
    writeAudit(user.emp_id, 'update_book_settings', String(bookId), body, ip);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/dashboard' && method === 'GET') {
    const bookId = Number(urlObj.searchParams.get('bookId'));
    const period = urlObj.searchParams.get('period') || '';
    const rangeMonths = Number(urlObj.searchParams.get('rangeMonths') || 12);
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权访问该账套（行级权限拦截）' });
    return sendJson(res, 200, computeDashboard(bookId, period, { rangeMonths }));
  }

  if (pathname === '/api/dashboard/aux-operating' && method === 'GET') {
    const bookId = Number(urlObj.searchParams.get('bookId'));
    const period = urlObj.searchParams.get('period') || '';
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权访问' });
    return sendJson(res, 200, computeAuxOperating(bookId, period, {
      dim: urlObj.searchParams.get('dim') || '客户',
      scope: urlObj.searchParams.get('scope') || 'ytd',
      selectedItem: urlObj.searchParams.get('selectedItem') || '',
    }));
  }

  if (pathname === '/api/dashboard/layouts' && method === 'GET') {
    const bookId = Number(urlObj.searchParams.get('bookId') || 0);
    const rows = realDb.prepare('SELECT * FROM custom_dashboards WHERE owner_id = ? AND (book_id = ? OR book_id = 0) ORDER BY id ASC').all(user.emp_id, bookId);
    return sendJson(res, 200, { layouts: rows });
  }

  if (pathname === '/api/dashboard/layouts' && method === 'POST') {
    if (!requireWrite(user, res)) return;
    const body = await readJson(req);
    const bookId = Number(body.bookId || 0);
    const tabKey = String(body.tabKey || 'overview');
    const name = String(body.name || tabKey);
    const cfg = JSON.stringify(body.layout || []);
    const existing = realDb.prepare('SELECT id FROM custom_dashboards WHERE owner_id = ? AND book_id = ? AND tab_key = ?').get(user.emp_id, bookId, tabKey);
    if (existing) {
      realDb.prepare('UPDATE custom_dashboards SET name = ?, config_json = ? WHERE id = ?').run(name, cfg, existing.id);
      return sendJson(res, 200, { ok: true, id: existing.id });
    }
    const id = Number(realDb.prepare('INSERT INTO custom_dashboards(name, owner_id, book_id, tab_key, config_json) VALUES (?, ?, ?, ?, ?)').run(name, user.emp_id, bookId, tabKey, cfg).lastInsertRowid);
    return sendJson(res, 201, { ok: true, id });
  }

  const layoutDelMatch = /^\/api\/dashboard\/layouts\/(\d+)$/.exec(pathname);
  if (layoutDelMatch && method === 'DELETE') {
    if (!requireWrite(user, res)) return;
    realDb.prepare('DELETE FROM custom_dashboards WHERE id = ? AND owner_id = ?').run(Number(layoutDelMatch[1]), user.emp_id);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/statements/export' && method === 'GET') {
    const bookId = Number(urlObj.searchParams.get('bookId'));
    const period = urlObj.searchParams.get('period') || '';
    const comparePeriods = (urlObj.searchParams.get('compare') || '').split(',').filter(Boolean).slice(0, 12);
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权导出' });
    const book = getBook(bookId);
    const bs = computeBalanceSheet(bookId, period);
    const plM = computeIncomeStatement(bookId, period, { scope: 'month' });
    const plY = computeIncomeStatement(bookId, period, { scope: 'ytd' });
    const comps = comparePeriods.map((cp) => ({
      period: cp,
      bs: getBookPeriods(bookId).tbPeriods.has(cp) ? computeBalanceSheet(bookId, cp) : null,
      pl: computeIncomeStatement(bookId, cp, { scope: 'month' }),
    }));
    const bsHeaders = ['资产负债表项目', `期末(${period})`, ...comps.map((c) => `对比(${c.period})`)];
    const bsRowsOut = [
      ...bs.assets.map((r, i) => [r.lineItem, r.amountCents / 100, ...comps.map((c) => c.bs ? c.bs.assets[i].amountCents / 100 : '')]),
      ['资产总计', bs.totalAssetsCents / 100, ...comps.map((c) => c.bs ? c.bs.totalAssetsCents / 100 : '')],
      ...bs.liabilities.map((r, i) => [r.lineItem, r.amountCents / 100, ...comps.map((c) => c.bs ? c.bs.liabilities[i].amountCents / 100 : '')]),
      ['负债合计', bs.totalLiabsCents / 100, ...comps.map((c) => c.bs ? c.bs.totalLiabsCents / 100 : '')],
      ...bs.equity.map((r, i) => [r.lineItem, r.amountCents / 100, ...comps.map((c) => c.bs ? c.bs.equity[i].amountCents / 100 : '')]),
      ['所有者权益合计', bs.totalEquityCents / 100, ...comps.map((c) => c.bs ? c.bs.totalEquityCents / 100 : '')],
    ];
    const plRowsOut = plM.rows.map((r, i) => [r.lineItem, r.amountCents / 100, plY.rows[i].amountCents / 100]);
    const buf = buildXlsx([
      { name: '资产负债表', rows: [bsHeaders, ...bsRowsOut] },
      { name: '利润表', rows: [['利润表项目', `本月(${period})`, '本年累计'], ...plRowsOut] },
    ]);
    return sendBinary(res, 200, buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `${book.name}_财务报表_${period}.xlsx`);
  }

  if (pathname === '/api/statements' && method === 'GET') {
    const t0 = performance.now();
    const bookId = Number(urlObj.searchParams.get('bookId'));
    const period = urlObj.searchParams.get('period') || '';
    const comparePeriods = (urlObj.searchParams.get('compare') || '').split(',').filter(Boolean).slice(0, 12);
    const slotsRaw = urlObj.searchParams.get('slots');
    const reclassParam = urlObj.searchParams.get('reclass');
    const contractParam = urlObj.searchParams.get('contract');
    const scope = urlObj.searchParams.get('scope') || 'month';
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权访问该账套（行级权限拦截）' });

    const opts = {
      reclassEnabled: reclassParam !== null ? reclassParam === '1' : undefined,
      contractLiabMode: contractParam !== null ? contractParam === '1' : undefined,
      scope,
    };
    const pInfo = getBookPeriods(bookId);
    const bs = computeBalanceSheet(bookId, period, opts);
    const plMonth = computeIncomeStatement(bookId, period, { scope: 'month' });
    const plYtd = computeIncomeStatement(bookId, period, { scope: 'ytd' });
    const book = getBook(bookId);
    const openingBs = pInfo.tbPeriods.has(period)
      ? computeBalanceSheet(bookId, period, { ...opts, opening: true })
      : null;

    const comparisons = comparePeriods.map((cp) => ({
      period: cp,
      bs: pInfo.tbPeriods.has(cp) ? computeBalanceSheet(bookId, cp, opts) : null,
      pl: (pInfo.tbPeriods.has(cp) || pInfo.jePeriods.has(cp)) ? computeIncomeStatement(bookId, cp, { scope }) : null,
    }));

    let slotResults = null;
    if (slotsRaw) {
      let parsedSlots = [];
      try { parsedSlots = JSON.parse(slotsRaw); } catch {}
      if (Array.isArray(parsedSlots) && parsedSlots.length) {
        const hasData = (p) => pInfo.tbPeriods.has(p) || pInfo.jePeriods.has(p);
        slotResults = parsedSlots.slice(0, 12).map((s) => {
          const sp = String(s.period || period);
          const mode = String(s.mode || 'month');
          let sBs = null;
          if (hasData(sp)) {
            try { sBs = computeBalanceSheet(bookId, sp, { ...opts, opening: mode === 'opening' }); } catch {}
          }
          let sPl = null;
          if (mode === 'quarter') {
            const [yStr, mStr] = sp.split('-');
            const q = Math.ceil((Number(mStr) || 1) / 3);
            const qMonths = [1, 2, 3].map((k) => `${yStr}-${String((q - 1) * 3 + k).padStart(2, '0')}`);
            const validQs = qMonths.filter(hasData);
            if (validQs.length) {
              const parts = validQs.map((qp) => computeIncomeStatement(bookId, qp, { scope: 'month' }));
              const basePl = JSON.parse(JSON.stringify(parts[0]));
              for (let pi = 1; pi < parts.length; pi++) {
                const pt = parts[pi];
                basePl.rows.forEach((row, ri) => {
                  const pr = pt.rows[ri];
                  if (!pr) return;
                  row.amountCents = normalizeCents(row.amountCents + pr.amountCents);
                  if (pr.details?.length) row.details = [...(row.details || []), ...pr.details];
                });
                for (const sk of Object.keys(basePl.summary || {})) {
                  basePl.summary[sk] = normalizeCents((basePl.summary[sk] || 0) + (pt.summary?.[sk] || 0));
                }
              }
              basePl.scope = 'quarter';
              sPl = basePl;
            }
          } else if (hasData(sp)) {
            sPl = computeIncomeStatement(bookId, sp, { scope: mode === 'ytd' ? 'ytd' : 'month' });
          }
          return { mode, period: sp, label: s.label || sp, bs: sBs, pl: sPl };
        });
      }
    }

    const adjustments = realDb.prepare('SELECT * FROM manual_adjustments WHERE book_id = ? AND period = ? ORDER BY id DESC').all(bookId, period);
    const elapsedMs = Math.max(1, Math.round(performance.now() - t0));
    return sendJson(res, 200, { book, period, bs, openingBs, plMonth, plYtd, comparisons, slotResults, adjustments, elapsedMs });
  }

  if (pathname === '/api/statements/adjustments' && method === 'POST') {
    if (!requireWrite(user, res)) return;
    const body = await readJson(req);
    const bookId = Number(body.bookId);
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权修改该账套' });
    const amt = toCents(body.amount);
    if (!body.period || !body.statementType || !body.lineItem) {
      return sendJson(res, 422, { error: '期间、报表类型、报表项目必填' });
    }
    const id = Number(realDb.prepare(`
      INSERT INTO manual_adjustments(book_id, period, statement_type, line_item, amount_cents, reason, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(bookId, body.period, body.statementType, body.lineItem, amt, body.reason || '', user.emp_id).lastInsertRowid);
    writeAudit(user.emp_id, 'add_manual_adj', `${bookId}:${body.period}`, body, ip);
    return sendJson(res, 201, { ok: true, id });
  }

  const adjDelMatch = /^\/api\/statements\/adjustments\/(\d+)$/.exec(pathname);
  if (adjDelMatch && method === 'DELETE') {
    if (!requireWrite(user, res)) return;
    const adj = realDb.prepare('SELECT * FROM manual_adjustments WHERE id = ?').get(Number(adjDelMatch[1]));
    if (!adj) return sendJson(res, 404, { error: '调整记录不存在' });
    if (!checkBookAccess(user, adj.book_id)) return sendJson(res, 403, { error: '无权删除' });
    realDb.prepare('DELETE FROM manual_adjustments WHERE id = ?').run(adj.id);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/statements/erp-compare' && method === 'POST') {
    if (!requireWrite(user, res)) return;
    const body = await readJson(req);
    const bookId = Number(body.bookId);
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权操作该账套' });
    const { period, statementType = 'BS', items = [], fileBase64, fileName } = body;
    let parsedItems = items;
    if (fileBase64) {
      const buf = Buffer.from(fileBase64, 'base64');
      const rows = (fileName || '').toLowerCase().endsWith('.csv') ? parseCsv(buf) : parseXlsx(buf)[0].rows;
      parsedItems = [];
      for (const r of rows.slice(1)) {
        const name = String(r[0] || '').trim();
        if (name && r[1] !== undefined && r[1] !== '') {
          parsedItems.push({ lineItem: name, amount: r[1] });
        }
      }
    }
    const ins = realDb.prepare(`
      INSERT INTO erp_report_snapshots(book_id, period, statement_type, line_item, erp_amount_cents)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(book_id, period, statement_type, line_item) DO UPDATE SET
        erp_amount_cents = excluded.erp_amount_cents, updated_at = datetime('now','localtime')
    `);
    for (const it of parsedItems) {
      ins.run(bookId, period, statementType, it.lineItem, toCents(it.amount));
    }
    writeAudit(user.emp_id, 'upload_erp_compare', `${bookId}:${period}`, { count: parsedItems.length }, ip);
    return sendJson(res, 200, { ok: true, count: parsedItems.length });
  }

  if (pathname === '/api/drill' && method === 'GET') {
    const bookId = Number(urlObj.searchParams.get('bookId'));
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权访问该账套' });
    const resData = drillDown(bookId, urlObj.searchParams.get('period') || '', {
      statement: urlObj.searchParams.get('statement') || 'BS',
      lineItem: urlObj.searchParams.get('lineItem') || '',
      level: Number(urlObj.searchParams.get('level') || 2),
      accountCode: urlObj.searchParams.get('accountCode') || '',
      auxName: urlObj.searchParams.get('auxName') || '',
      auxCode: urlObj.searchParams.get('auxCode') || '',
      voucherNo: urlObj.searchParams.get('voucherNo') || '',
      scope: urlObj.searchParams.get('scope') || 'month',
      page: Number(urlObj.searchParams.get('page') || 1),
      pageSize: Number(urlObj.searchParams.get('pageSize') || 50),
      reclassEnabled: urlObj.searchParams.has('reclass') ? urlObj.searchParams.get('reclass') === '1' : undefined,
    });
    return sendJson(res, 200, resData);
  }

  if (pathname === '/api/journal' && method === 'GET') {
    const bookId = Number(urlObj.searchParams.get('bookId'));
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权访问该账套' });
    const period = urlObj.searchParams.get('period') || '';
    const periodFrom = urlObj.searchParams.get('periodFrom') || '';
    const periodTo = urlObj.searchParams.get('periodTo') || '';
    const accountCode = (urlObj.searchParams.get('accountCode') || '').trim();
    const summary = (urlObj.searchParams.get('summary') || '').trim();
    const aux = (urlObj.searchParams.get('aux') || '').trim();
    const voucherNo = (urlObj.searchParams.get('voucherNo') || '').trim();
    const minAmt = urlObj.searchParams.get('minAmount');
    const maxAmt = urlObj.searchParams.get('maxAmount');
    const direction = urlObj.searchParams.get('direction') || '';
    const q = (urlObj.searchParams.get('q') || '').trim();
    const onlyClosing = urlObj.searchParams.get('closing') === '1';
    const excludeClosing = urlObj.searchParams.get('excludeClosing') === '1';
    const page = Math.max(1, Number(urlObj.searchParams.get('page') || 1));
    const pageSize = Math.min(200, Math.max(10, Number(urlObj.searchParams.get('pageSize') || 50)));
    const offset = (page - 1) * pageSize;

    const where = ['book_id = ?'];
    const bind = [bookId];
    if (periodFrom && periodTo) {
      where.push('period >= ? AND period <= ?');
      bind.push(periodFrom, periodTo);
    } else if (period) {
      where.push('period = ?');
      bind.push(period);
    }
    if (onlyClosing) where.push('is_closing = 1');
    else if (excludeClosing) where.push('is_closing = 0');
    if (accountCode) { where.push('account_code LIKE ?'); bind.push(`${accountCode}%`); }
    if (summary) { where.push('summary LIKE ?'); bind.push(`%${summary}%`); }
    if (voucherNo) { where.push('voucher_no LIKE ?'); bind.push(`%${voucherNo}%`); }
    if (aux) {
      where.push('(aux_customer LIKE ? OR aux_supplier LIKE ? OR aux_person LIKE ? OR aux_dept LIKE ?)');
      for (let i = 0; i < 4; i++) bind.push(`%${aux}%`);
    }
    if (direction === 'dr') where.push('debit_cents != 0');
    if (direction === 'cr') where.push('credit_cents != 0');
    if (minAmt !== null && minAmt !== '') {
      const c = toCents(minAmt);
      where.push('(ABS(debit_cents) >= ? OR ABS(credit_cents) >= ?)');
      bind.push(c, c);
    }
    if (maxAmt !== null && maxAmt !== '') {
      const c = toCents(maxAmt);
      where.push('(ABS(debit_cents) <= ? AND ABS(credit_cents) <= ?)');
      bind.push(c, c);
    }
    if (q) {
      where.push('(voucher_no LIKE ? OR account_code LIKE ? OR account_name LIKE ? OR summary LIKE ? OR aux_customer LIKE ? OR aux_supplier LIKE ?)');
      for (let i = 0; i < 6; i++) bind.push(`%${q}%`);
    }
    const whereSql = where.join(' AND ');
    const agg = realDb.prepare(`
      SELECT COUNT(*) AS cnt, COUNT(DISTINCT voucher_no) AS vcnt,
             COALESCE(SUM(debit_cents), 0) AS dr, COALESCE(SUM(credit_cents), 0) AS cr
      FROM journal_entries WHERE ${whereSql}
    `).get(...bind);
    const rows = realDb.prepare(`
      SELECT * FROM journal_entries WHERE ${whereSql}
      ORDER BY period ASC, voucher_date ASC, voucher_no ASC, line_no ASC
      LIMIT ? OFFSET ?
    `).all(...bind, pageSize, offset);

    return sendJson(res, 200, {
      total: agg.cnt,
      voucherCount: agg.vcnt,
      totalDebitCents: normalizeCents(agg.dr),
      totalCreditCents: normalizeCents(agg.cr),
      page,
      pageSize,
      rows,
    });
  }

  if (pathname === '/api/consol' && method === 'GET') {
    if (user.role === 'accountant') {
      return sendJson(res, 403, { error: '分公司会计角色仅限访问授权单账套，无权查看集团合并数据' });
    }
    const period = urlObj.searchParams.get('period') || '2026-03';
    const mode = urlObj.searchParams.get('mode') || 'cumulative';
    const reclassEnabled = urlObj.searchParams.get('reclass') !== '0';
    return sendJson(res, 200, computeConsolidation(period, { mode, reclassEnabled }));
  }

  if (pathname === '/api/consol/parallel' && method === 'GET') {
    if (user.role === 'accountant') return sendJson(res, 403, { error: '无权跨主体查看报表并列' });
    const period = urlObj.searchParams.get('period') || '2026-11';
    const statementType = urlObj.searchParams.get('statement') === 'PL' ? 'PL' : 'BS';
    return sendJson(res, 200, computeGroupParallelStatements(period, statementType));
  }

  if (pathname === '/api/consol/unified-coa' && method === 'GET') {
    if (user.role === 'accountant') return sendJson(res, 403, { error: '无权查看统一科目表' });
    const period = urlObj.searchParams.get('period') || '2026-11';
    return sendJson(res, 200, { period, rows: computeUnifiedCoa(period) });
  }

  const consolEntMatch = /^\/api\/consol\/entities\/(\d+)$/.exec(pathname);
  if (consolEntMatch && method === 'PUT') {
    if (!requireWrite(user, res) || user.role === 'accountant') return sendJson(res, 403, { error: '无权修改合并主体设置' });
    const bookId = Number(consolEntMatch[1]);
    const body = await readJson(req);
    realDb.prepare(`
      UPDATE consol_entities SET entity_type = COALESCE(?, entity_type), share_ratio_bps = COALESCE(?, share_ratio_bps), included = COALESCE(?, included)
      WHERE book_id = ?
    `).run(body.entityType ?? null, body.shareRatioBps !== undefined ? Number(body.shareRatioBps) : null, body.included !== undefined ? (body.included ? 1 : 0) : null, bookId);
    if (body.shareRatioBps !== undefined) {
      realDb.prepare('UPDATE books SET share_ratio_bps = ? WHERE id = ?').run(Number(body.shareRatioBps), bookId);
    }
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/consol/cross-account' && method === 'GET') {
    if (user.role === 'accountant') return sendJson(res, 403, { error: '无权跨主体查询' });
    const period = urlObj.searchParams.get('period') || '2026-03';
    const prefix = (urlObj.searchParams.get('prefix') || '1002').trim();
    const rows = realDb.prepare(`
      SELECT b.id AS book_id, b.name AS book_name, tb.account_code, tb.account_name,
             tb.open_dr, tb.open_cr, tb.period_dr, tb.period_cr, tb.end_dr, tb.end_cr
      FROM trial_balances tb JOIN books b ON b.id = tb.book_id
      WHERE tb.period = ? AND tb.account_code LIKE ?
      ORDER BY b.id ASC, tb.account_code ASC
    `).all(period, `${prefix}%`);
    return sendJson(res, 200, { period, prefix, rows });
  }

  if ((pathname === '/api/consol/elims' || pathname === '/api/v1/consol/elims') && method === 'POST') {
    if (!requireWrite(user, res)) return;
    if (user.role === 'accountant') return sendJson(res, 403, { error: '分公司会计无权录入集团合并抵销分录' });
    const body = await readJson(req);
    const lines = Array.isArray(body.lines) ? body.lines : [body];
    if (!lines.length) return sendJson(res, 422, { error: '抵销分录 lines 不能为空' });

    let drSum = 0, crSum = 0;
    for (const l of lines) {
      if (!l.period || !l.lineItem) return sendJson(res, 422, { error: '缺少必填字段 period 或 lineItem' });
      drSum = normalizeCents(drSum + toCents(l.debit || 0));
      crSum = normalizeCents(crSum + toCents(l.credit || 0));
    }
    if (drSum !== crSum || drSum === 0) {
      return sendJson(res, 422, { error: `抵销分录借贷不平衡（借方 ${drSum / 100} ≠ 贷方 ${crSum / 100}）` });
    }
    if (body.idempotencyKey) {
      const dup = realDb.prepare('SELECT id FROM consol_elims WHERE idempotency_key = ?').get(String(body.idempotencyKey));
      if (dup) return sendJson(res, 409, { error: `幂等键 ${body.idempotencyKey} 已存在，禁止重复提交` });
    }

    const vno = body.voucherNo || `抵-${Date.now().toString().slice(-4)}`;
    const mode = body.mode === 'delta' ? 'delta' : 'cumulative';
    const carry = body.carryToOpening ? 1 : 0;

    realDb.exec('BEGIN IMMEDIATE');
    try {
      const ins = realDb.prepare(`
        INSERT INTO consol_elims(
          period, voucher_no, mode, carry_to_opening, line_item, account_code, aux_code, book_id,
          debit_cents, credit_cents, description, is_sample, idempotency_key, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
      `);
      lines.forEach((l, idx) => {
        const ik = body.idempotencyKey ? (idx === 0 ? String(body.idempotencyKey) : `${body.idempotencyKey}_${idx}`) : '';
        ins.run(
          l.period, vno, mode, carry, l.lineItem, l.accountCode || '', l.auxCode || '', Number(l.bookId || 0),
          toCents(l.debit || 0), toCents(l.credit || 0), l.description || body.description || '', ik, user.emp_id
        );
      });
      realDb.exec('COMMIT');
    } catch (err) {
      try { realDb.exec('ROLLBACK'); } catch {}
      if (String(err.message).includes('UNIQUE')) return sendJson(res, 409, { error: '幂等键冲突' });
      throw err;
    }
    writeAudit(user.emp_id, 'add_consol_elim', vno, { count: lines.length }, ip);
    return sendJson(res, 201, { ok: true, voucherNo: vno });
  }

  if (pathname === '/api/consol/ic-map' && method === 'POST') {
    if (!requireWrite(user, res)) return;
    const body = await readJson(req);
    realDb.prepare(`
      INSERT OR REPLACE INTO ic_counterparties(entity_book_id, aux_dim, aux_code, aux_name, counterparty_book_id, note)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(Number(body.entityBookId), body.auxDim || '客户', body.auxCode || '', body.auxName, Number(body.counterpartyBookId), body.note || '');
    return sendJson(res, 201, { ok: true });
  }

  if (pathname === '/api/consol/export' && method === 'GET') {
    if (user.role === 'accountant') return sendJson(res, 403, { error: '无权导出合并底稿' });
    const period = urlObj.searchParams.get('period') || '2026-03';
    const data = computeConsolidation(period);
    const buf = buildXlsx([
      {
        name: '合并资产负债表底稿',
        rows: [
          ['板块', '报表项目', '未抵销合计', '抵销调整', '集团合并数'],
          ...data.bsRows.map((r) => [r.section, r.lineItem, r.rawSumCents / 100, r.elimCents / 100, r.consolCents / 100]),
        ],
      },
      {
        name: '抵销分录清单',
        rows: [
          ['期间', '抵销号', '口径', '报表项目', '科目', '辅助编码', '借方', '贷方', '说明'],
          ...data.elims.map((e) => [e.period, e.voucher_no, e.mode, e.line_item, e.account_code, e.aux_code, e.debit_cents / 100, e.credit_cents / 100, e.description]),
        ],
      },
    ]);
    return sendBinary(res, 200, buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `集团合并底稿_${period}.xlsx`);
  }

  if ((pathname === '/api/alerts' || pathname === '/api/v1/alerts') && method === 'GET') {
    const bookId = Number(urlObj.searchParams.get('bookId'));
    const period = urlObj.searchParams.get('period') || '';
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权访问该账套预警' });
    return sendJson(res, 200, runAlertsForBookPeriod(bookId, period));
  }

  if (pathname === '/api/alerts/rules' && method === 'GET') {
    ensureRulesSeeded();
    const rules = realDb.prepare('SELECT * FROM alert_rules ORDER BY is_custom ASC, code ASC').all();
    return sendJson(res, 200, { rules });
  }

  if (pathname === '/api/alerts/rules' && method === 'POST') {
    if (!requireWrite(user, res)) return;
    const body = await readJson(req);
    let rule = body;
    if (body.naturalLanguage) {
      rule = buildCustomRuleFromNaturalLanguage(body.naturalLanguage);
    }
    realDb.prepare(`
      INSERT INTO alert_rules(
        code, category, perspective, name, description, level, severity,
        threshold_num, threshold_unit, mid_month_enabled, preclose_checklist, enabled, is_custom, rule_spec_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 1, 1, ?)
      ON CONFLICT(code) DO UPDATE SET
        threshold_num = excluded.threshold_num, enabled = excluded.enabled,
        name = excluded.name, description = excluded.description
    `).run(
      rule.code, rule.category || '自定义', rule.perspective || '内控', rule.name, rule.description || '',
      rule.level || 'L2', rule.severity || 'medium', Number(rule.threshold_num ?? 0), rule.threshold_unit || '元',
      rule.rule_spec_json || '{}'
    );
    writeAudit(user.emp_id, 'upsert_alert_rule', rule.code, rule, ip);
    return sendJson(res, 201, { ok: true, rule });
  }

  const rulePatchMatch = /^\/api\/alerts\/rules\/([A-Za-z0-9_]+)$/.exec(pathname);
  if (rulePatchMatch && method === 'PUT') {
    if (!requireWrite(user, res)) return;
    const code = rulePatchMatch[1];
    const body = await readJson(req);
    realDb.prepare('UPDATE alert_rules SET threshold_num = ?, enabled = ? WHERE code = ?')
      .run(Number(body.threshold_num ?? 0), body.enabled ? 1 : 0, code);
    return sendJson(res, 200, { ok: true });
  }

  const alertNoteMatch = /^\/api\/alerts\/(\d+)\/note$/.exec(pathname);
  if (alertNoteMatch && method === 'PUT') {
    if (!requireWrite(user, res)) return;
    const id = Number(alertNoteMatch[1]);
    const row = realDb.prepare('SELECT * FROM alert_states WHERE id = ?').get(id);
    if (!row) return sendJson(res, 404, { error: '预警不存在' });
    if (!checkBookAccess(user, row.book_id)) return sendJson(res, 403, { error: '无权修改' });
    const body = await readJson(req);
    realDb.prepare("UPDATE alert_states SET self_note = ?, updated_by = ?, updated_at = datetime('now','localtime') WHERE id = ?")
      .run(String(body.selfNote || ''), user.emp_id, id);
    syncMaskedDb();
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/alerts/whitelist' && method === 'GET') {
    const bookId = Number(urlObj.searchParams.get('bookId') || 0);
    const rows = realDb.prepare('SELECT * FROM alert_whitelist WHERE book_id = 0 OR book_id = ? ORDER BY id DESC').all(bookId);
    return sendJson(res, 200, { rows });
  }

  const wlDelMatch = /^\/api\/alerts\/whitelist\/(\d+)$/.exec(pathname);
  if (wlDelMatch && method === 'DELETE') {
    if (!requireWrite(user, res)) return;
    realDb.prepare('DELETE FROM alert_whitelist WHERE id = ?').run(Number(wlDelMatch[1]));
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/alerts/rules/copy' && method === 'POST') {
    if (!requireWrite(user, res)) return;
    return sendJson(res, 200, { ok: true, message: '当前 55 条规则库为集团全局统一基准，已同步生效' });
  }

  const alertStatusMatch = /^\/api\/alerts\/(\d+)\/status$/.exec(pathname);
  if (alertStatusMatch && method === 'PUT') {
    if (!requireWrite(user, res)) return;
    const id = Number(alertStatusMatch[1]);
    const row = realDb.prepare('SELECT * FROM alert_states WHERE id = ?').get(id);
    if (!row) return sendJson(res, 404, { error: '预警记录不存在' });
    if (!checkBookAccess(user, row.book_id)) return sendJson(res, 403, { error: '无权处理该账套预警' });
    const body = await readJson(req);
    const st = ['open', 'done', 'ignored', 'review'].includes(body.status) ? body.status : 'done';
    realDb.prepare("UPDATE alert_states SET status = ?, updated_by = ?, updated_at = datetime('now','localtime') WHERE id = ?")
      .run(st, user.emp_id, id);
    if (body.addToWhitelist) {
      realDb.prepare('INSERT OR IGNORE INTO alert_whitelist(book_id, rule_code, item_key, reason, created_by) VALUES (?, ?, ?, ?, ?)')
        .run(row.book_id, row.rule_code, row.item_key, body.reason || '人工加入白名单', user.emp_id);
    }
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/import/presets' && method === 'GET') {
    const presets = realDb.prepare('SELECT * FROM import_presets ORDER BY is_builtin DESC, id ASC').all();
    return sendJson(res, 200, { presets });
  }

  if (pathname === '/api/import/preview' && method === 'POST') {
    if (!requireWrite(user, res)) return;
    const body = await readJson(req);
    const bookId = Number(body.bookId);
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权向该账套导入数据' });
    if (!body.fileBase64) return sendJson(res, 422, { error: '缺少 fileBase64 内容' });
    const buf = Buffer.from(body.fileBase64, 'base64');
    const preview = previewExcelBuffer(buf, body.fileName || 'upload.xlsx', body.presetName);
    const validation = parseAndValidateImport(buf, body.fileName || 'upload.xlsx', bookId, { presetName: body.presetName });
    return sendJson(res, 200, {
      preview,
      ok: validation.ok,
      kind: validation.kind,
      periods: validation.periods || [],
      stats: validation.stats || {},
      gates: validation.gates || [],
    });
  }

  if ((pathname === '/api/import/commit' || pathname === '/api/v1/import') && method === 'POST') {
    if (!requireWrite(user, res)) return;
    const body = await readJson(req);
    const bookId = Number(body.bookId);
    if (!bookId || !body.fileBase64) {
      return sendJson(res, 422, { error: '缺少必填字段 bookId 或 fileBase64' });
    }
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权向该账套导入数据' });
    const buf = Buffer.from(body.fileBase64, 'base64');
    const parsed = parseAndValidateImport(buf, body.fileName || 'upload.xlsx', bookId, { presetName: body.presetName });
    if (!parsed.ok) {
      return sendJson(res, 422, { error: '6 项硬校验门禁未通过，已阻断入库', gates: parsed.gates });
    }
    const result = await commitImport(parsed, bookId, user.emp_id);
    writeAudit(user.emp_id, 'import_commit', `${bookId}:${(parsed.periods || []).join(',')}`, result.stats, ip);
    return sendJson(res, 200, result);
  }

  if (pathname === '/api/ai/config' && method === 'GET') {
    const bookId = Number(urlObj.searchParams.get('bookId') || 0);
    const cfg = getDesensitizeConfig();
    const dict = buildDictMaps().rows;
    const profile = bookId ? getCompanyProfile(bookId) : { enabled: true, nature: '', business: '', focus: '', preference: '', corrections: [] };
    const dimStats = Object.fromEntries(
      ['客户', '人员', '供应商', '部门'].map((d) => [
        d,
        realDb.prepare('SELECT COUNT(DISTINCT aux_name) AS c FROM aux_balances WHERE aux_dim = ?').get(d)?.c || 0,
      ])
    );
    const maskedStatus = getMaskedDbStatus();
    return sendJson(res, 200, {
      config: { ...cfg, apiKeyMasked: cfg.apiKey ? `${cfg.apiKey.slice(0, 4)}****${cfg.apiKey.slice(-4)}` : '', hasApiKey: !!cfg.apiKey, apiKey: undefined },
      dict,
      profile,
      dimStats,
      maskedStatus,
    });
  }

  if (pathname === '/api/ai/resync' && method === 'POST') {
    const syncRes = syncMaskedDb();
    return sendJson(res, 200, { ok: true, syncRes, maskedStatus: getMaskedDbStatus() });
  }

  if (pathname === '/api/ai/leak-check' && method === 'POST') {
    return sendJson(res, 200, runLeakSelfCheck());
  }

  if (pathname === '/api/ai/test-mask' && method === 'POST') {
    const body = await readJson(req);
    return sendJson(res, 200, testMaskPreview(body.text || ''));
  }

  const aiDictMatch = /^\/api\/ai\/dict\/(\d+)$/.exec(pathname);
  if (aiDictMatch && method === 'PUT') {
    if (!requireWrite(user, res)) return;
    const body = await readJson(req);
    const id = Number(aiDictMatch[1]);
    realDb.prepare('UPDATE desensitize_dict SET masked_name = COALESCE(?, masked_name), aliases = COALESCE(?, aliases) WHERE id = ?')
      .run(body.maskedName ?? null, body.aliases ?? null, id);
    syncMaskedDb();
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/ai/models' && method === 'POST') {
    try {
      const body = await readJson(req);
      const out = await fetchProviderModels({ baseUrl: body.baseUrl, apiKey: body.apiKey });
      return sendJson(res, 200, out);
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (pathname === '/api/ai/test-conn' && method === 'POST') {
    try {
      const body = await readJson(req);
      const out = await testProviderConnection({ baseUrl: body.baseUrl, apiKey: body.apiKey, model: body.model });
      return sendJson(res, 200, out);
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (pathname === '/api/ai/profile' && method === 'GET') {
    const bookId = Number(urlObj.searchParams.get('bookId'));
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权访问' });
    return sendJson(res, 200, { profile: getCompanyProfile(bookId) });
  }

  if (pathname === '/api/ai/profile' && method === 'PUT') {
    if (!requireWrite(user, res)) return;
    const body = await readJson(req);
    const bookId = Number(body.bookId);
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权修改' });
    const profile = saveCompanyProfile(bookId, body);
    writeAudit(user.emp_id, 'save_ai_profile', String(bookId), { corrections: profile.corrections.length }, ip);
    return sendJson(res, 200, { ok: true, profile });
  }

  if (pathname === '/api/ai/sessions' && method === 'GET') {
    const bookId = Number(urlObj.searchParams.get('bookId'));
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权访问' });
    const sessions = realDb.prepare(`
      SELECT s.*, (SELECT COUNT(*) FROM ai_messages m WHERE m.session_id = s.id) AS msg_count
      FROM ai_sessions s WHERE s.book_id = ? ORDER BY s.updated_at DESC, s.id DESC LIMIT 40
    `).all(bookId);
    const activeId = Number(urlObj.searchParams.get('sessionId') || sessions[0]?.id || 0);
    const messages = activeId
      ? realDb.prepare('SELECT * FROM ai_messages WHERE session_id = ? ORDER BY id ASC').all(activeId)
      : [];
    return sendJson(res, 200, { sessions, activeSessionId: activeId, messages });
  }

  if (pathname === '/api/ai/sessions' && method === 'POST') {
    const body = await readJson(req);
    const bookId = Number(body.bookId);
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权访问' });
    const id = Number(realDb.prepare('INSERT INTO ai_sessions(book_id, emp_id, title) VALUES (?, ?, ?)').run(bookId, user.emp_id, String(body.title || '新对话').slice(0, 40)).lastInsertRowid);
    return sendJson(res, 201, { ok: true, id });
  }

  const aiSessDelMatch = /^\/api\/ai\/sessions\/(\d+)$/.exec(pathname);
  if (aiSessDelMatch && method === 'DELETE') {
    const sid = Number(aiSessDelMatch[1]);
    realDb.prepare('DELETE FROM ai_messages WHERE session_id = ?').run(sid);
    realDb.prepare('DELETE FROM ai_sessions WHERE id = ?').run(sid);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/ai/preview-send' && method === 'POST') {
    const body = await readJson(req);
    const bookId = Number(body.bookId);
    const period = body.period || '';
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权访问' });
    const bundle = buildMaskedPromptBundle({ bookId, period, realPrompt: body.prompt || '' });
    return sendJson(res, 200, { ok: true, realPrompt: body.prompt || '', ...bundle });
  }

  if (pathname === '/api/ai/paste-reply' && method === 'POST') {
    const body = await readJson(req);
    const bookId = Number(body.bookId);
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权访问' });
    const realPrompt = String(body.realPrompt || '').trim();
    const maskedPrompt = String(body.maskedPrompt || '').trim();
    const rawMaskedAnswer = String(body.rawMaskedAnswer || '').trim();
    if (!rawMaskedAnswer) return sendJson(res, 422, { error: '请先粘贴外部 AI 的回复内容' });

    const cfg = getDesensitizeConfig();
    const restored = smartRestoreOfflineText(rawMaskedAnswer, cfg.scaleFactor, 2, {});
    let sessionId = Number(body.sessionId || 0);
    if (!sessionId) {
      sessionId = Number(realDb.prepare('INSERT INTO ai_sessions(book_id, emp_id, title) VALUES (?, ?, ?)').run(bookId, user.emp_id, (realPrompt || '外部AI导入').slice(0, 26)).lastInsertRowid);
    } else {
      const cnt = realDb.prepare('SELECT COUNT(*) AS c FROM ai_messages WHERE session_id = ?').get(sessionId).c;
      if (cnt === 0 && realPrompt) {
        realDb.prepare("UPDATE ai_sessions SET title = ?, updated_at = datetime('now','localtime') WHERE id = ?").run(realPrompt.slice(0, 26), sessionId);
      } else {
        realDb.prepare("UPDATE ai_sessions SET updated_at = datetime('now','localtime') WHERE id = ?").run(sessionId);
      }
    }
    const insMsg = realDb.prepare('INSERT INTO ai_messages(session_id, role, real_text, masked_text, tools_json) VALUES (?, ?, ?, ?, ?)');
    if (realPrompt) insMsg.run(sessionId, 'user', realPrompt, maskedPrompt || realPrompt, '{}');
    insMsg.run(sessionId, 'assistant', restored.restoredText, rawMaskedAnswer, '{}');
    return sendJson(res, 200, { ok: true, sessionId, restoredAnswer: restored.restoredText, rawMaskedAnswer });
  }

  if (pathname === '/api/ai/config' && method === 'PUT') {
    if (!requireWrite(user, res)) return;
    const body = await readJson(req);
    const prev = getDesensitizeConfig();
    const baseFactor = body.baseFactor !== undefined ? Number(body.baseFactor) : prev.baseFactor;
    const magnitude = body.magnitude !== undefined ? Number(body.magnitude) : prev.magnitude;
    const scaleFactor = body.baseFactor !== undefined || body.magnitude !== undefined
      ? Number((baseFactor * magnitude).toFixed(6))
      : Number(body.scaleFactor || prev.scaleFactor || 0.514);
    const next = {
      ...prev,
      mode: body.mode || prev.mode,
      baseFactor,
      magnitude,
      scaleFactor,
      allowSummary: body.allowSummary !== undefined ? !!body.allowSummary : prev.allowSummary,
      dimModes: body.dimModes ? { ...prev.dimModes, ...body.dimModes } : prev.dimModes,
      customKeywords: Array.isArray(body.customKeywords) ? body.customKeywords : prev.customKeywords,
      provider: body.provider || prev.provider,
      baseUrl: body.baseUrl || prev.baseUrl,
      model: body.model || prev.model,
      apiKey: body.apiKey !== undefined ? body.apiKey : prev.apiKey,
    };
    setSetting('ai_desensitize_config', next);
    syncMaskedDb();
    return sendJson(res, 200, { ok: true, scaleFactor });
  }

  if (pathname === '/api/ai/dict' && method === 'POST') {
    if (!requireWrite(user, res)) return;
    const body = await readJson(req);
    if (body.batchText) {
      const lines = String(body.batchText).split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
      const ins = realDb.prepare(`
        INSERT INTO desensitize_dict(category, real_name, aliases, masked_name) VALUES (?, ?, ?, ?)
        ON CONFLICT(category, real_name) DO UPDATE SET aliases = excluded.aliases, masked_name = excluded.masked_name
      `);
      let idx = realDb.prepare('SELECT COUNT(*) AS c FROM desensitize_dict').get().c + 1;
      for (const line of lines) {
        const [cat, realName, aliases = '', customMask = ''] = line.split('|').map((x) => x.trim());
        if (!cat || !realName) continue;
        ins.run(cat, realName, aliases, customMask || `${cat}_${String(idx++).padStart(3, '0')}`);
      }
      syncMaskedDb();
      return sendJson(res, 200, { ok: true });
    }
    return sendJson(res, 422, { error: '请提供词典文本' });
  }

  if (pathname === '/api/ai/preview-tools' && method === 'GET') {
    const bookId = Number(urlObj.searchParams.get('bookId'));
    const period = urlObj.searchParams.get('period') || '';
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权访问' });
    const maskedPayload = runMaskedAiTools(bookId, period);
    const realDash = computeDashboard(bookId, period);
    return sendJson(res, 200, {
      maskedPayload,
      realSummary: {
        bookName: realDash.bookName,
        period,
        kpis: realDash.kpis,
      },
    });
  }

  if (pathname === '/api/ai/chat' && method === 'POST') {
    const body = await readJson(req);
    const bookId = Number(body.bookId);
    const period = body.period || '';
    const realPrompt = String(body.prompt || '请分析本期主要财务亮点与风险').trim();
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权访问' });

    const bundle = buildMaskedPromptBundle({ bookId, period, realPrompt });
    let sessionId = Number(body.sessionId || 0);
    const historyMsgs = sessionId
      ? realDb.prepare('SELECT role, real_text, masked_text FROM ai_messages WHERE session_id = ? ORDER BY id ASC').all(sessionId)
      : [];

    const resp = await callConfiguredLlm({
      prompt: bundle.maskedPrompt,
      contextPayload: bundle.maskedPayload,
      maskedProfile: bundle.maskedProfile,
      historyMsgs,
    });

    if (resp.configured && resp.restoredAnswer) {
      if (!sessionId) {
        sessionId = Number(realDb.prepare('INSERT INTO ai_sessions(book_id, emp_id, title) VALUES (?, ?, ?)').run(bookId, user.emp_id, realPrompt.slice(0, 26)).lastInsertRowid);
      } else {
        const cnt = realDb.prepare('SELECT COUNT(*) AS c FROM ai_messages WHERE session_id = ?').get(sessionId).c;
        if (cnt === 0) {
          realDb.prepare("UPDATE ai_sessions SET title = ?, updated_at = datetime('now','localtime') WHERE id = ?").run(realPrompt.slice(0, 26), sessionId);
        } else {
          realDb.prepare("UPDATE ai_sessions SET updated_at = datetime('now','localtime') WHERE id = ?").run(sessionId);
        }
      }
      const insMsg = realDb.prepare('INSERT INTO ai_messages(session_id, role, real_text, masked_text, tools_json) VALUES (?, ?, ?, ?, ?)');
      insMsg.run(sessionId, 'user', realPrompt, bundle.maskedPrompt, '{}');
      insMsg.run(sessionId, 'assistant', resp.restoredAnswer, resp.rawMaskedAnswer || '', JSON.stringify(bundle.maskedPayload.tools || {}).slice(0, 4000));
    }
    return sendJson(res, 200, { ...resp, sessionId, maskedPrompt: bundle.maskedPrompt, maskedPayload: bundle.maskedPayload });
  }

  if (pathname === '/api/ai/offline/export' && method === 'GET') {
    const bookId = Number(urlObj.searchParams.get('bookId'));
    const period = urlObj.searchParams.get('period') || '';
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权导出' });
    const buf = exportMaskedWorkbook(bookId, period);
    return sendBinary(res, 200, buf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `脱敏数据包_主体${bookId}_${period}.xlsx`);
  }

  if (pathname === '/api/ai/offline/restore-text' && method === 'POST') {
    const body = await readJson(req);
    const cfg = getDesensitizeConfig();
    const out = smartRestoreOfflineText(
      body.text || '',
      body.scaleFactor || cfg.scaleFactor,
      body.decimals ?? 2,
      body.overrides || {}
    );
    return sendJson(res, 200, out);
  }

  if (pathname === '/api/ai/offline/restore-table' && method === 'POST') {
    const body = await readJson(req);
    const cfg = getDesensitizeConfig();
    const buf = Buffer.from(body.fileBase64 || '', 'base64');
    const outBuf = restoreOfflineTable(buf, body.fileName || 'ai_table.xlsx', body.scaleFactor || cfg.scaleFactor);
    return sendBinary(res, 200, outBuf, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `还原结果_${body.fileName || 'table.xlsx'}`);
  }

  if (pathname === '/api/report/preview' && method === 'POST') {
    const body = await readJson(req);
    const bookId = Number(body.bookId);
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权访问' });
    const { rendered, tags } = renderDynamicTags(body.customText || '', bookId, body.period);
    return sendJson(res, 200, { rendered, availableTags: Object.keys(tags), tagValues: tags });
  }

  if (pathname === '/api/report/export-docx' && method === 'POST') {
    const body = await readJson(req);
    const bookId = Number(body.bookId);
    if (!checkBookAccess(user, bookId)) return sendJson(res, 403, { error: '无权导出' });
    const period = body.period || '';
    const template = body.template || 'monthly_analysis';
    const customText = body.customText || '截至 {{会计期间}}，{{主体名称}} 实现本月营业收入 {{本月营业收入}}，本月净利润 {{本月净利润}}，综合毛利率 {{综合毛利率}}，资产负债率 {{资产负债率}}。';
    const { rendered, dash } = renderDynamicTags(customText, bookId, period);
    const alerts = runAlertsForBookPeriod(bookId, period);

    const sections = [
      {
        heading: '一、管理层核心摘要（含动态取数）',
        paragraphs: rendered.split(/\r?\n/).filter(Boolean),
      },
      {
        heading: '二、关键经营指标总览',
        table: {
          headers: ['核心指标', '本期数值', '本年累计 / 基准', '环比变动'],
          rows: dash.kpis.map((k) => [
            k.label,
            k.unit === '%' ? (k.ratio !== null ? `${k.ratio}%` : '—') : `${formatYuan(k.amountCents || 0)} 元`,
            k.ytdCents !== undefined ? `${formatYuan(k.ytdCents)} 元` : '—',
            k.momPp !== undefined && k.momPp !== null ? `${k.momPp > 0 ? '+' : ''}${k.momPp} pp` : (k.momPct !== undefined && k.momPct !== null ? `${k.momPct > 0 ? '+' : ''}${k.momPct}%` : '—'),
          ]),
        },
      },
      {
        heading: '三、当期重点风险与核查事项',
        paragraphs: alerts.alerts.length
          ? alerts.alerts.slice(0, 12).map((a, i) => `${i + 1}. [${a.category}/${a.severity}] ${a.rule_name || a.rule_code}：${a.summary}`)
          : ['当期核心财务勾稽与风控规则未发现未处理异常。'],
      },
      {
        heading: '四、附表：利润表（当月）',
        table: {
          headers: ['利润表项目', '本期金额（元）'],
          rows: dash.plMonth.rows.filter((r) => r.amountCents !== 0 || r.isSubtotal).map((r) => [r.lineItem, formatYuan(r.amountCents)]),
        },
      },
      {
        heading: '五、附表：资产负债表',
        table: {
          headers: ['资产负债表项目', '期末金额（元）'],
          rows: [
            ...dash.bs.assets.filter((r) => r.amountCents !== 0).map((r) => [r.lineItem, formatYuan(r.amountCents)]),
            ['资产总计', formatYuan(dash.bs.totalAssetsCents)],
            ...dash.bs.liabilities.filter((r) => r.amountCents !== 0).map((r) => [r.lineItem, formatYuan(r.amountCents)]),
            ['负债合计', formatYuan(dash.bs.totalLiabsCents)],
            ...dash.bs.equity.filter((r) => r.amountCents !== 0).map((r) => [r.lineItem, formatYuan(r.amountCents)]),
            ['所有者权益合计', formatYuan(dash.bs.totalEquityCents)],
          ],
        },
      },
    ];

    const buf = buildDocx({
      title: `${dash.bookName} — ${template === 'board_brief' ? '董事局财务简报' : '月度财务经营分析报告'}`,
      subtitle: `会计期间：${period}（数据来源：智衡·集团财务总监工作台确定性本地引擎）`,
      metaLines: [`生成人：${user.name} (${user.emp_id})`, `生成时间：${new Date().toLocaleString('zh-CN')}`],
      sections,
    });

    return sendBinary(res, 200, buf, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', `${dash.bookName}_经营分析报告_${period}.docx`);
  }

  if (pathname === '/api/notes' && method === 'GET') {
    const kind = urlObj.searchParams.get('kind') || 'note';
    const bookId = Number(urlObj.searchParams.get('bookId') || 0);
    const rows = realDb.prepare(`
      SELECT * FROM notes_and_feedback WHERE kind = ? AND (? = 0 OR book_id = ? OR book_id = 0)
      ORDER BY id DESC LIMIT 100
    `).all(kind, bookId, bookId);
    return sendJson(res, 200, { rows });
  }

  if (pathname === '/api/notes' && method === 'POST') {
    if (!requireWrite(user, res)) return;
    const body = await readJson(req);
    realDb.prepare(`
      INSERT INTO notes_and_feedback(kind, book_id, period, title, content, author_id, author_name)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(body.kind || 'note', Number(body.bookId || 0), body.period || '', body.title || '', body.content || '', user.emp_id, user.name);
    syncMaskedDb();
    return sendJson(res, 201, { ok: true });
  }

  if (pathname === '/api/team/users' && method === 'GET') {
    const users = realDb.prepare(`
      SELECT emp_id, name, role, dept, enabled, is_stress_demo, created_at FROM users ORDER BY is_stress_demo ASC, emp_id ASC
    `).all();
    const scopes = realDb.prepare('SELECT emp_id, book_id FROM user_book_scopes').all();
    const scopeMap = new Map();
    for (const s of scopes) {
      if (!scopeMap.has(s.emp_id)) scopeMap.set(s.emp_id, []);
      scopeMap.get(s.emp_id).push(s.book_id);
    }
    const audits = realDb.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 60').all();
    return sendJson(res, 200, {
      users: users.map((u) => ({ ...u, bookIds: scopeMap.get(u.emp_id) || [] })),
      audits,
    });
  }

  if (pathname === '/api/team/users' && method === 'POST') {
    if (!requireOwner(user, res)) return;
    const body = await readJson(req);
    const empId = String(body.empId || '').trim();
    if (!empId || !body.name || !body.password) return sendJson(res, 422, { error: '工号、姓名、初始密码必填' });
    realDb.prepare(`
      INSERT INTO users(emp_id, name, role, dept, password_hash, enabled, is_stress_demo)
      VALUES (?, ?, ?, ?, ?, 1, 0)
    `).run(empId, body.name, body.role || 'viewer', body.dept || '', hashPassword(body.password));
    const insS = realDb.prepare('INSERT OR IGNORE INTO user_book_scopes(emp_id, book_id) VALUES (?, ?)');
    for (const bid of (body.bookIds || [])) insS.run(empId, Number(bid));
    writeAudit(user.emp_id, 'create_user', empId, { role: body.role }, ip);
    return sendJson(res, 201, { ok: true });
  }

  if (pathname === '/api/settings/coa' && method === 'GET') {
    const rows = realDb.prepare('SELECT * FROM coa_mappings ORDER BY book_id ASC, account_code ASC').all();
    return sendJson(res, 200, { mappings: rows });
  }

  if (pathname === '/api/settings/coa' && method === 'POST') {
    if (!requireWrite(user, res)) return;
    const body = await readJson(req);
    realDb.prepare(`
      INSERT INTO coa_mappings(book_id, account_code, account_name, statement_type, line_item, normal_dir, is_contra)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(book_id, account_code) DO UPDATE SET
        account_name = excluded.account_name, statement_type = excluded.statement_type,
        line_item = excluded.line_item, normal_dir = excluded.normal_dir, is_contra = excluded.is_contra
    `).run(Number(body.bookId || 0), body.accountCode, body.accountName || '', body.statementType, body.lineItem, body.normalDir || 'dr', body.isContra ? 1 : 0);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/settings/snapshots' && method === 'GET') {
    return sendJson(res, 200, { snapshots: listSnapshots(), stress: getStressStatus() });
  }

  if (pathname === '/api/settings/snapshots' && method === 'POST') {
    if (!requireOwner(user, res)) return;
    const snap = await createSnapshot('manual');
    writeAudit(user.emp_id, 'create_snapshot', snap.name, {}, ip);
    return sendJson(res, 201, snap);
  }

  if (pathname === '/api/settings/snapshots/restore' && method === 'POST') {
    if (!requireOwner(user, res)) return;
    const body = await readJson(req);
    const out = restoreSnapshot(body.name);
    syncMaskedDb();
    return sendJson(res, 200, out);
  }

  if (pathname === '/api/settings/backup/export' && method === 'POST') {
    if (!requireOwner(user, res)) return;
    const body = await readJson(req);
    const buf = exportEncryptedBackup(body.password);
    return sendBinary(res, 200, buf, 'application/octet-stream', `智衡工作台加密备份_${new Date().toISOString().slice(0, 10)}.zhwb`);
  }

  if (pathname === '/api/settings/backup/import' && method === 'POST') {
    if (!requireOwner(user, res)) return;
    const body = await readJson(req);
    const buf = Buffer.from(body.fileBase64 || '', 'base64');
    const out = importEncryptedBackup(buf, body.password);
    syncMaskedDb();
    return sendJson(res, 200, out);
  }

  if (pathname === '/api/settings/stress/enable' && method === 'POST') {
    if (!requireOwner(user, res)) return;
    const status = enableStressSandbox();
    writeAudit(user.emp_id, 'enable_stress_sandbox', '22_branches_77_users', status, ip);
    return sendJson(res, 200, status);
  }

  if (pathname === '/api/settings/stress/clear' && method === 'POST') {
    if (!requireOwner(user, res)) return;
    const status = clearStressSandbox();
    writeAudit(user.emp_id, 'clear_stress_sandbox', 'cleanup', status, ip);
    return sendJson(res, 200, status);
  }

  return sendJson(res, 404, { error: `接口不存在: ${method} ${pathname}` });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function serveStatic(req, res, urlObj) {
  let reqPath = urlObj.pathname === '/' ? '/index.html' : urlObj.pathname;
  const fullPath = path.normalize(path.join(PUBLIC_DIR, reqPath));
  if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    const fallback = path.join(PUBLIC_DIR, 'index.html');
    if (fs.existsSync(fallback)) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return fs.createReadStream(fallback).pipe(res);
    }
    res.writeHead(404);
    return res.end('Not Found');
  }
  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(fullPath).pipe(res);
}

export function createAppServer() {
  return http.createServer(async (req, res) => {
    const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    try {
      if (urlObj.pathname.startsWith('/api/')) {
        await handleApi(req, res, urlObj);
      } else {
        serveStatic(req, res, urlObj);
      }
    } catch (err) {
      console.error('[API Error]', req.method, urlObj.pathname, err);
      if (!res.headersSent) {
        sendJson(res, 500, { error: err?.message || '服务器内部错误' });
      }
    }
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await ensureInitialSeed();
  const server = createAppServer();
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[智衡·集团财务总监工作台] 已启动`);
    console.log(`  本机地址: http://localhost:${PORT}`);
    console.log(`  局域网地址: http://${getLanIp()}:${PORT}`);
    console.log(`  DEMO_MODE: ${DEMO_MODE ? '1 (显示快捷体验角色)' : '0 (生产严格模式)'}`);
  });
}
