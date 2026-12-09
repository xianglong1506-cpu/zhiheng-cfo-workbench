import fs from 'node:fs';
import https from 'node:https';
import http from 'node:http';
import { realDb, maskedDb, MASK_DB_PATH, getMaskedReadOnlyDb, getSetting, setSetting, normalizeCents, formatYuan } from './db.mjs';
import { buildXlsx, parseXlsx, parseCsv } from './xlsx-docx.mjs';
import { getBookPeriods } from './finance-engine.mjs';

const DEFAULT_SCALE = 0.514;
const DEFAULT_DIM_MODES = { '客户': 'mask', '供应商': 'mask', '人员': 'mask', '部门': 'mask' };

export function getDesensitizeConfig() {
  const saved = getSetting('ai_desensitize_config', {});
  const baseFactor = saved.baseFactor !== undefined ? Number(saved.baseFactor) : (Number(saved.scaleFactor) || DEFAULT_SCALE);
  const magnitude = saved.magnitude !== undefined ? Number(saved.magnitude) : 1;
  const scaleFactor = saved.scaleFactor !== undefined ? Number(saved.scaleFactor) : Number((baseFactor * magnitude).toFixed(6));
  return {
    mode: saved.mode || 'mask_and_scale', // 'mask_only' | 'mask_and_scale'
    baseFactor,
    magnitude,
    scaleFactor,
    allowSummary: !!saved.allowSummary,
    dimModes: { ...DEFAULT_DIM_MODES, ...(saved.dimModes || {}) },
    customKeywords: Array.isArray(saved.customKeywords) ? saved.customKeywords : [],
    provider: saved.provider || 'deepseek',
    baseUrl: saved.baseUrl || 'https://api.deepseek.com/v1',
    model: saved.model || 'deepseek-chat',
    apiKey: saved.apiKey || '',
  };
}

export function scrubPii(text) {
  let out = String(text ?? '');
  // 统一社会信用代码 / 税号 (18位)
  out = out.replace(/(?<![A-Za-z0-9])[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}(?![A-Za-z0-9])/g, '[税号]');
  // 身份证号 (18位)
  out = out.replace(/(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/g, '[身份证号]');
  // 银行卡号 (16~19位)
  out = out.replace(/(?<!\d)\d{16,19}(?!\d)/g, '[银行卡号]');
  // 中国大陆手机号 (11位)
  out = out.replace(/(?<!\d)1[3-9]\d{9}(?!\d)/g, '[手机号]');
  // 邮箱
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[邮箱]');
  return out;
}

export function buildDictMaps() {
  const cfg = getDesensitizeConfig();
  const rows = realDb.prepare('SELECT * FROM desensitize_dict ORDER BY id ASC').all();
  const realToMasked = new Map();
  const maskedToReal = new Map();
  const replacePairs = []; // longest match first

  for (const r of rows) {
    const dimKeep = cfg.dimModes?.[r.category] === 'keep';
    const isKeep = dimKeep || r.masked_name === '(保留原名)';
    const targetName = isKeep ? r.real_name : r.masked_name;
    realToMasked.set(r.real_name, targetName);
    if (!isKeep) maskedToReal.set(r.masked_name, r.real_name);
    if (!isKeep) replacePairs.push([r.real_name, targetName]);
    if (r.aliases) {
      for (const al of r.aliases.split(/[,，|;；]/).map((x) => x.trim()).filter(Boolean)) {
        realToMasked.set(al, targetName);
        if (!isKeep) replacePairs.push([al, targetName]);
      }
    }
  }
  // 合并自定义关键词
  (cfg.customKeywords || []).forEach((kw, idx) => {
    const w = String(kw.word || '').trim();
    if (!w) return;
    const rep = String(kw.replacement || '').trim() || `关键词_${String(idx + 1).padStart(3, '0')}`;
    realToMasked.set(w, rep);
    maskedToReal.set(rep, w);
    replacePairs.push([w, rep]);
  });

  replacePairs.sort((a, b) => b[0].length - a[0].length);
  return { rows, realToMasked, maskedToReal, replacePairs };
}

function maskTextWithPairs(text, replacePairs) {
  let out = scrubPii(text);
  for (const [real, masked] of replacePairs) {
    if (real) out = out.split(real).join(masked);
  }
  return out;
}

function autoRegisterDynamicEntities() {
  const existing = new Set(
    realDb.prepare('SELECT category, real_name FROM desensitize_dict').all().map((r) => `${r.category}::${r.real_name}`)
  );
  const ins = realDb.prepare(`
    INSERT OR IGNORE INTO desensitize_dict(category, real_name, aliases, masked_name) VALUES (?, ?, ?, ?)
  `);

  const books = realDb.prepare('SELECT id, name, code FROM books ORDER BY id ASC').all();
  books.forEach((b, idx) => {
    if (!existing.has(`公司::${b.name}`)) {
      const codeChar = String.fromCharCode(65 + (idx % 26));
      const numSuffix = idx >= 26 ? `_${Math.floor(idx / 26)}` : '';
      ins.run('公司', b.name, b.code, `主体_${codeChar}${numSuffix}`);
      existing.add(`公司::${b.name}`);
    }
  });

  const auxNames = realDb.prepare(`
    SELECT DISTINCT aux_dim, aux_name FROM aux_balances WHERE aux_name != '' ORDER BY aux_dim, aux_name
  `).all();
  let cIdx = 1, sIdx = 1, pIdx = 1, dIdx = 1;
  for (const a of auxNames) {
    const cat = a.aux_dim || '客商';
    if (existing.has(`${cat}::${a.aux_name}`)) continue;
    let masked = '';
    if (cat === '客户') masked = `客户_${String(cIdx++).padStart(3, '0')}`;
    else if (cat === '供应商') masked = `供应商_${String(sIdx++).padStart(3, '0')}`;
    else if (cat === '人员') masked = `员工_${String(pIdx++).padStart(3, '0')}`;
    else if (cat === '部门') masked = `部门_${String(dIdx++).padStart(3, '0')}`;
    else masked = `往来单位_${String(cIdx++).padStart(3, '0')}`;
    ins.run(cat, a.aux_name, '', masked);
    existing.add(`${cat}::${a.aux_name}`);
  }
}

function scaleCents(cents, scaleFactor, mode) {
  if (mode === 'mask_only') return normalizeCents(cents);
  return normalizeCents(Math.round(Number(cents || 0) * scaleFactor));
}

export function syncMaskedDb() {
  autoRegisterDynamicEntities();
  const cfg = getDesensitizeConfig();
  const scale = Number(cfg.scaleFactor) || DEFAULT_SCALE;
  const mode = cfg.mode || 'mask_and_scale';
  const { realToMasked, replacePairs } = buildDictMaps();

  const books = realDb.prepare('SELECT * FROM books ORDER BY id ASC').all();
  const tbs = realDb.prepare('SELECT * FROM trial_balances').all();
  const auxs = realDb.prepare('SELECT * FROM aux_balances').all();
  const jes = realDb.prepare('SELECT * FROM journal_entries').all();
  const alerts = realDb.prepare('SELECT * FROM alert_states').all();
  const notes = realDb.prepare("SELECT * FROM notes_and_feedback WHERE kind = 'note'").all();

  maskedDb.exec('BEGIN IMMEDIATE');
  try {
    maskedDb.exec(`
      DELETE FROM meta;
      DELETE FROM masked_books;
      DELETE FROM masked_tb;
      DELETE FROM masked_aux;
      DELETE FROM masked_je;
      DELETE FROM masked_alerts;
      DELETE FROM masked_notes;
    `);

    const insMeta = maskedDb.prepare('INSERT INTO meta(key, value) VALUES (?, ?)');
    insMeta.run('scale_factor', String(mode === 'mask_only' ? 1 : scale));
    insMeta.run('mode', mode);
    insMeta.run('synced_at', new Date().toISOString());

    const insBook = maskedDb.prepare('INSERT INTO masked_books(book_id, masked_code, masked_name, standard) VALUES (?, ?, ?, ?)');
    books.forEach((b, i) => {
      const mName = realToMasked.get(b.name) || `主体_${i + 1}`;
      insBook.run(b.id, `ENT_${String(b.id).padStart(3, '0')}`, mName, b.standard);
    });

    const insTb = maskedDb.prepare(`
      INSERT INTO masked_tb(book_id, period, account_code, account_name, open_dr, open_cr, period_dr, period_cr, end_dr, end_cr)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const r of tbs) {
      insTb.run(
        r.book_id, r.period, r.account_code, maskTextWithPairs(r.account_name, replacePairs),
        scaleCents(r.open_dr, scale, mode), scaleCents(r.open_cr, scale, mode),
        scaleCents(r.period_dr, scale, mode), scaleCents(r.period_cr, scale, mode),
        scaleCents(r.end_dr, scale, mode), scaleCents(r.end_cr, scale, mode)
      );
    }

    const insAux = maskedDb.prepare(`
      INSERT INTO masked_aux(book_id, period, account_code, aux_dim, aux_code, masked_aux_name, open_dr, open_cr, period_dr, period_cr, end_dr, end_cr)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const r of auxs) {
      const dimKeep = cfg.dimModes?.[r.aux_dim] === 'keep';
      const mAux = dimKeep ? r.aux_name : (realToMasked.get(r.aux_name) || maskTextWithPairs(r.aux_name, replacePairs) || '往来方_X');
      insAux.run(
        r.book_id, r.period, r.account_code, r.aux_dim, `AUX_${r.id}`, mAux,
        scaleCents(r.open_dr, scale, mode), scaleCents(r.open_cr, scale, mode),
        scaleCents(r.period_dr, scale, mode), scaleCents(r.period_cr, scale, mode),
        scaleCents(r.end_dr, scale, mode), scaleCents(r.end_cr, scale, mode)
      );
    }

    const insJe = maskedDb.prepare(`
      INSERT INTO masked_je(book_id, period, voucher_date, voucher_no, line_no, masked_summary, account_code, account_name, debit_cents, credit_cents, masked_aux, is_closing)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const e of jes) {
      // 默认不发送凭证摘要；开启时仅允许走替换+PII 清洗
      const cleanSummary = cfg.allowSummary
        ? maskTextWithPairs(e.summary || '', replacePairs)
        : (e.is_closing ? '[损益结转]' : `[业务分录:${e.root_name || e.account_name}]`);
      const auxPairs = [
        ['客户', e.aux_customer], ['供应商', e.aux_supplier], ['人员', e.aux_person], ['部门', e.aux_dept],
      ].filter(([, v]) => !!v);
      const rawAux = auxPairs.map(([dim, v]) => (cfg.dimModes?.[dim] === 'keep' ? v : (realToMasked.get(v) || '辅助项_X'))).join('/');
      insJe.run(
        e.book_id, e.period, e.voucher_date, `V-${e.id}`, e.line_no,
        cleanSummary, e.account_code, maskTextWithPairs(e.account_name, replacePairs),
        scaleCents(e.debit_cents, scale, mode), scaleCents(e.credit_cents, scale, mode),
        rawAux, e.is_closing
      );
    }

    const insAl = maskedDb.prepare(`
      INSERT INTO masked_alerts(book_id, period, rule_code, category, perspective, status, severity, masked_summary, amount_cents, masked_note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const a of alerts) {
      insAl.run(
        a.book_id, a.period, a.rule_code, a.category, a.perspective, a.status, a.severity,
        maskTextWithPairs(a.summary, replacePairs), scaleCents(a.amount_cents, scale, mode),
        maskTextWithPairs(a.self_note || '', replacePairs)
      );
    }

    const insNote = maskedDb.prepare('INSERT INTO masked_notes(book_id, period, masked_text) VALUES (?, ?, ?)');
    for (const n of notes) {
      insNote.run(n.book_id, n.period, maskTextWithPairs(`${n.title}: ${n.content}`, replacePairs));
    }

    maskedDb.exec('COMMIT');
  } catch (err) {
    try { maskedDb.exec('ROLLBACK'); } catch {}
    throw err;
  }

  return { synced: true, books: books.length, tbRows: tbs.length, auxRows: auxs.length, jeRows: jes.length };
}

// ============================================================================
// 5 Physical Read-Only Tools strictly querying workbench-masked.sqlite
// ============================================================================

export function runMaskedAiTools(bookId, period) {
  const mdb = getMaskedReadOnlyDb();
  try {
    const meta = Object.fromEntries(mdb.prepare('SELECT key, value FROM meta').all().map((r) => [r.key, r.value]));
    const book = mdb.prepare('SELECT * FROM masked_books WHERE book_id = ?').get(bookId);

    // Tool 1: 报表对比 (from masked_tb & masked_je)
    const tbSummary = mdb.prepare(`
      SELECT SUBSTR(account_code, 1, 1) AS cls,
             SUM(end_dr - end_cr) AS net_bal,
             SUM(period_dr) AS pdr, SUM(period_cr) AS pcr
      FROM masked_tb WHERE book_id = ? AND period = ?
      GROUP BY SUBSTR(account_code, 1, 1)
    `).all(bookId, period);

    // Tool 2: 科目余额 (top 15 accounts)
    const accBalances = mdb.prepare(`
      SELECT account_code, account_name, open_dr, open_cr, period_dr, period_cr, end_dr, end_cr
      FROM masked_tb WHERE book_id = ? AND period = ?
      ORDER BY ABS(end_dr - end_cr) + period_dr + period_cr DESC LIMIT 15
    `).all(bookId, period);

    // Tool 3: 核算项目排名
    const auxRanking = mdb.prepare(`
      SELECT account_code, aux_dim, masked_aux_name, (end_dr - end_cr) AS bal
      FROM masked_aux WHERE book_id = ? AND period = ?
      ORDER BY ABS(end_dr - end_cr) DESC LIMIT 10
    `).all(bookId, period);

    // Tool 4: 凭证分录抽样
    const jeSample = mdb.prepare(`
      SELECT voucher_date, voucher_no, account_code, account_name, masked_summary, debit_cents, credit_cents, masked_aux
      FROM masked_je WHERE book_id = ? AND period = ? AND is_closing = 0
      ORDER BY ABS(debit_cents) + ABS(credit_cents) DESC LIMIT 12
    `).all(bookId, period);

    // Tool 5: 预警与自查备注
    const alerts = mdb.prepare(`
      SELECT rule_code, category, status, severity, masked_summary, amount_cents
      FROM masked_alerts WHERE book_id = ? AND period = ? LIMIT 15
    `).all(bookId, period);
    const notes = mdb.prepare(`
      SELECT masked_text FROM masked_notes WHERE book_id = ? OR book_id = 0 LIMIT 10
    `).all(bookId);

    return {
      dbFile: 'workbench-masked.sqlite (READONLY)',
      meta,
      book,
      tools: {
        tool_statement_compare: tbSummary,
        tool_account_balances: accBalances,
        tool_aux_ranking: auxRanking,
        tool_journal_search: jeSample,
        tool_alerts_and_notes: { alerts, notes },
      },
    };
  } finally {
    try { mdb.close(); } catch {}
  }
}

export function restoreBracketedAmounts(text, scaleFactor, mode = 'mask_and_scale') {
  const { maskedToReal } = buildDictMaps();
  let out = String(text ?? '');
  for (const [m, r] of maskedToReal.entries()) {
    out = out.split(m).join(r);
  }
  const factor = mode === 'mask_only' ? 1 : (Number(scaleFactor) || DEFAULT_SCALE);
  out = out.replace(/\[(-?[\d,]+(?:\.\d+)?)\]/g, (_, numStr) => {
    const val = Number(numStr.replace(/,/g, ''));
    if (!Number.isFinite(val)) return `[${numStr}]`;
    const realYuan = val / factor;
    return realYuan.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  });
  return out;
}

// ============================================================================
// Offline Desensitize Package & Smart Text / Table Restoration
// ============================================================================

export function exportMaskedWorkbook(bookId, period) {
  const mdb = getMaskedReadOnlyDb();
  try {
    const book = mdb.prepare('SELECT * FROM masked_books WHERE book_id = ?').get(bookId);
    const tb = mdb.prepare('SELECT account_code, account_name, open_dr, open_cr, period_dr, period_cr, end_dr, end_cr FROM masked_tb WHERE book_id = ? AND period = ?').all(bookId, period);
    const aux = mdb.prepare('SELECT account_code, aux_dim, masked_aux_name, end_dr, end_cr FROM masked_aux WHERE book_id = ? AND period = ?').all(bookId, period);
    const je = mdb.prepare('SELECT voucher_date, voucher_no, account_code, account_name, masked_summary, debit_cents, credit_cents FROM masked_je WHERE book_id = ? AND period = ? LIMIT 500').all(bookId, period);
    const meta = Object.fromEntries(mdb.prepare('SELECT key, value FROM meta').all().map((r) => [r.key, r.value]));

    const sheets = [
      {
        name: '脱敏说明与映射',
        rows: [
          ['项目', '说明值'],
          ['脱敏主体', book?.masked_name || `ENT_${bookId}`],
          ['会计期间', period],
          ['缩放系数', meta.scale_factor || String(DEFAULT_SCALE)],
          ['提示', '发给外部AI时请要求AI用方括号标注金额，例如 [12345.67] 万元'],
        ],
      },
      {
        name: '脱敏科目余额表',
        rows: [
          ['科目编码', '科目名称', '期初借方', '期初贷方', '本期借方', '本期贷方', '期末借方', '期末贷方'],
          ...tb.map((r) => [r.account_code, r.account_name, r.open_dr / 100, r.open_cr / 100, r.period_dr / 100, r.period_cr / 100, r.end_dr / 100, r.end_cr / 100]),
        ],
      },
      {
        name: '脱敏辅助明细',
        rows: [
          ['科目编码', '辅助维度', '脱敏名称', '期末借方', '期末贷方'],
          ...aux.map((r) => [r.account_code, r.aux_dim, r.masked_aux_name, r.end_dr / 100, r.end_cr / 100]),
        ],
      },
      {
        name: '脱敏序时账摘要样本',
        rows: [
          ['日期', '脱敏凭证号', '科目编码', '科目名称', '脱敏摘要', '借方金额', '贷方金额'],
          ...je.map((r) => [r.voucher_date, r.voucher_no, r.account_code, r.account_name, r.masked_summary, r.debit_cents / 100, r.credit_cents / 100]),
        ],
      },
    ];
    return buildXlsx(sheets);
  } finally {
    try { mdb.close(); } catch {}
  }
}

export function smartRestoreOfflineText(rawText, scaleFactor = DEFAULT_SCALE, decimals = 2, overrides = {}) {
  const { maskedToReal } = buildDictMaps();
  let text = String(rawText ?? '');
  for (const [m, r] of maskedToReal.entries()) {
    text = text.split(m).join(r);
  }

  const factor = Number(scaleFactor) || DEFAULT_SCALE;
  const candidates = [];
  let idx = 0;

  // Match numbers cleanly (supports both comma-grouped 1,234.56 and plain 51400.00) while avoiding splitting digits
  const numRe = /(?<![\d.])\[?(?:(?<![\d])-)?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?\]?(?:\s*(?:万元|亿元|元|%|人|名|家|个|张|份|次|笔|条|年|月|日))?/g;
  const tokens = [];
  let lastIndex = 0;
  let m;

  while ((m = numRe.exec(text)) !== null) {
    const matchStr = m[0];
    const start = m.index;
    const end = start + matchStr.length;

    // Context window around match to detect dates like 2026-11-30 or ratios like 1:2
    const before = text.slice(Math.max(0, start - 6), start);
    const after = text.slice(end, Math.min(text.length, end + 6));
    const isDatePart = /\d[-/.年]$/.test(before) || /^[-/.年月日]\d/.test(after) || /第\s*$/.test(before);
    const isPercent = matchStr.includes('%') || /^%/.test(after);
    const isCount = /(?:人|名|家|个|张|份|次|笔|条|年|月|日)$/.test(matchStr);
    const hasExplicitYuan = /\[.*\]/.test(matchStr) || /(?:万元|亿元|元)$/.test(matchStr);

    if (isDatePart || isPercent || isCount) {
      continue;
    }

    const cleanNum = Number(matchStr.replace(/[\[\],万元亿]/g, ''));
    if (!Number.isFinite(cleanNum)) continue;

    const cid = `c_${idx++}`;
    const userChoice = overrides[cid]; // 'restore_yuan' | 'restore_wan' | 'ignore'
    const unitTag = /亿元/.test(matchStr) ? '亿元' : (/万元/.test(matchStr) ? '万元' : (/元/.test(matchStr) ? '元' : ''));

    let action = 'pending_confirm';
    if (userChoice) action = userChoice;
    else if (hasExplicitYuan) action = 'auto_restore';

    const snippet = text.slice(Math.max(0, start - 16), Math.min(text.length, end + 16)).replace(/\n/g, ' ');
    const restoredVal = (cleanNum / factor).toLocaleString('zh-CN', {
      minimumFractionDigits: Number(decimals),
      maximumFractionDigits: Number(decimals),
    });

    candidates.push({
      id: cid,
      rawToken: matchStr,
      numericValue: cleanNum,
      unitTag: unitTag || '未标注单位(需确认)',
      action,
      restoredPreview: restoredVal,
      snippet,
    });

    if (action === 'auto_restore' || action === 'restore_yuan' || action === 'restore_wan') {
      tokens.push({
        start,
        end,
        replacement: `${restoredVal}${unitTag}`,
      });
    }
  }

  // Apply replacements from back to front
  let restoredText = text;
  for (let i = tokens.length - 1; i >= 0; i--) {
    const t = tokens[i];
    restoredText = restoredText.slice(0, t.start) + t.replacement + restoredText.slice(t.end);
  }

  return {
    restoredText,
    candidates,
    pendingConfirmCount: candidates.filter((c) => c.action === 'pending_confirm').length,
  };
}

export function restoreOfflineTable(buf, fileName, scaleFactor = DEFAULT_SCALE) {
  const { maskedToReal } = buildDictMaps();
  const factor = Number(scaleFactor) || DEFAULT_SCALE;
  const rows = fileName.toLowerCase().endsWith('.csv') ? parseCsv(buf) : parseXlsx(buf)[0].rows;
  const restoredRows = rows.map((row, ri) => row.map((cell) => {
    let s = String(cell ?? '');
    for (const [m, r] of maskedToReal.entries()) s = s.split(m).join(r);
    if (ri > 0 && /^-?\d+(\.\d+)?$/.test(s.trim()) && !/^20\d{4,6}$/.test(s.trim())) {
      const n = Number(s.trim());
      if (Math.abs(n) > 10) return Number((n / factor).toFixed(2));
    }
    return s;
  }));
  return buildXlsx([{ name: '还原结果', rows: restoredRows }]);
}

export async function callConfiguredLlm({ prompt, contextPayload, maskedProfile = null, historyMsgs = [] }) {
  const cfg = getDesensitizeConfig();
  if (!cfg.apiKey) {
    return {
      configured: false,
      error: '尚未配置外部大模型 API Key。本系统绝不编造 AI 结论：请先填写 DeepSeek / 通义千问 / 豆包 Key，或使用「一键复制脱敏提问包」+「粘贴外部 AI 回复还原」。',
    };
  }
  const url = `${cfg.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const sysParts = [
    '你是集团资深财务分析顾问。你看到的是经过名称代号替换与等比例缩放的脱敏财务数据。请在分析中保留主体的脱敏代号，并将所有引用到的财务金额用英文方括号包裹以便系统自动还原，例如 [12345.67]。',
  ];
  if (maskedProfile && maskedProfile.enabled !== false && (maskedProfile.nature || maskedProfile.business || maskedProfile.focus || maskedProfile.preference || maskedProfile.corrections?.length)) {
    sysParts.push(
      `【脱敏公司背景与分析偏好】\n` +
      `- 企业性质：${maskedProfile.nature || '未填写'}\n` +
      `- 核心业务：${maskedProfile.business || '未填写'}\n` +
      `- 管理关注点：${maskedProfile.focus || '未填写'}\n` +
      (maskedProfile.preference ? `- 分析偏好：${maskedProfile.preference}\n` : '') +
      (maskedProfile.corrections?.length
        ? `- 特殊会计口径与人工纠偏：\n${maskedProfile.corrections.map((c, i) => `  ${i + 1}. ${c}`).join('\n')}`
        : '')
    );
  }

  const msgs = [{ role: 'system', content: sysParts.join('\n\n') }];
  for (const hm of (historyMsgs || []).slice(-6)) {
    msgs.push({ role: hm.role === 'assistant' ? 'assistant' : 'user', content: hm.masked_text || hm.real_text || '' });
  }
  msgs.push({
    role: 'user',
    content: `问题：${prompt}\n\n脱敏只读工具查询结果(JSON)：\n${JSON.stringify(contextPayload).slice(0, 18000)}`,
  });

  const body = JSON.stringify({
    model: cfg.model || 'deepseek-chat',
    temperature: 0.2,
    messages: msgs,
  });

  const parsedUrl = new URL(url);
  const lib = parsedUrl.protocol === 'https:' ? https : http;

  const rawResp = await new Promise((resolve, reject) => {
    const req = lib.request(parsedUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${cfg.apiKey}`,
        'Content-Length': Buffer.byteLength(body),
      },
      timeout: 30000,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode >= 400) reject(new Error(`LLM HTTP ${res.statusCode}: ${text.slice(0, 200)}`));
        else resolve(JSON.parse(text));
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(new Error('LLM 请求超时')); });
    req.write(body);
    req.end();
  });

  const rawAnswer = rawResp?.choices?.[0]?.message?.content || '';
  const restoredAnswer = restoreBracketedAmounts(rawAnswer, cfg.scaleFactor, cfg.mode);
  return {
    configured: true,
    model: cfg.model,
    rawMaskedAnswer: rawAnswer,
    restoredAnswer,
  };
}

export function getCompanyProfile(bookId) {
  const saved = getSetting(`ai_company_profile_${bookId}`, null);
  if (saved) return { enabled: true, preference: '', corrections: [], ...saved };
  const book = realDb.prepare('SELECT id, code, name FROM books WHERE id = ?').get(bookId);
  if (book?.code === '9438') {
    return {
      enabled: true,
      nature: '民营企业（吉利控股集团旗下三级子公司·吉利百矿集团总部）',
      business: '集团总部管理协调、下属矿山/发电/铝业子公司技术服务及集团资金池统借统还',
      focus: '现金流安全、资金池利差、管理费用率、应收内部单位回款与税负合规',
      preference: '面向财务总监汇报，先给核心结论再拆解科目明细与原因；金额均以万元或元精准说明。',
      corrections: [
        '本部 6051 其他业务收入主要为向子公司收取的技术服务费，无对应 6401 主营业务成本属正常业务结构，非漏转成本。',
        '1221001 单位往来与 2241001 单位往来金额较大，系集团资金池内部归集与下拨款项。',
      ],
    };
  }
  return { enabled: true, nature: '', business: '', focus: '', preference: '', corrections: [] };
}

export function saveCompanyProfile(bookId, profile) {
  const clean = {
    enabled: profile?.enabled !== false,
    nature: String(profile?.nature || '').trim(),
    business: String(profile?.business || '').trim(),
    focus: String(profile?.focus || '').trim(),
    preference: String(profile?.preference || '').trim(),
    corrections: Array.isArray(profile?.corrections)
      ? profile.corrections.map((x) => String(x || '').trim()).filter(Boolean)
      : [],
  };
  setSetting(`ai_company_profile_${bookId}`, clean);
  return clean;
}

export function maskUserPrompt(realPrompt) {
  const cfg = getDesensitizeConfig();
  const scale = Number(cfg.scaleFactor) || DEFAULT_SCALE;
  const mode = cfg.mode || 'mask_and_scale';
  const { replacePairs } = buildDictMaps();

  let out = maskTextWithPairs(String(realPrompt || ''), replacePairs);
  if (mode === 'mask_and_scale') {
    out = out.replace(/(?<![\d.\-])((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(万元|亿元|元)/g, (full, numStr, unit) => {
      const val = Number(numStr.replace(/,/g, ''));
      if (!Number.isFinite(val)) return full;
      const scaled = (val * scale).toFixed(2);
      return `[${scaled}]${unit}`;
    });
  }
  return out;
}

export function getMaskedCompanyProfile(bookId) {
  const prof = getCompanyProfile(bookId);
  const { replacePairs } = buildDictMaps();
  return {
    enabled: prof.enabled !== false,
    nature: maskTextWithPairs(prof.nature, replacePairs),
    business: maskTextWithPairs(prof.business, replacePairs),
    focus: maskTextWithPairs(prof.focus, replacePairs),
    preference: maskTextWithPairs(prof.preference || '', replacePairs),
    corrections: (prof.corrections || []).map((c) => maskTextWithPairs(c, replacePairs)),
  };
}

export function testMaskPreview(sampleText) {
  const original = String(sampleText || '');
  const cfg = getDesensitizeConfig();
  const { replacePairs } = buildDictMaps();
  const piiHits = [];
  if (/(?<!\d)1[3-9]\d{9}(?!\d)/.test(original)) piiHits.push('手机号');
  if (/(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/.test(original)) piiHits.push('身份证号');
  if (/(?<!\d)\d{16,19}(?!\d)/.test(original)) piiHits.push('银行卡号');
  if (/(?<![A-Za-z0-9])[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}(?![A-Za-z0-9])/.test(original)) piiHits.push('税号');
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(original)) piiHits.push('邮箱');

  const entityHits = [];
  for (const [real, masked] of replacePairs) {
    if (real && original.includes(real)) entityHits.push(`${real} → ${masked}`);
  }
  const masked = maskUserPrompt(original);
  return { original, masked, mode: cfg.mode, scaleFactor: cfg.scaleFactor, piiHits, entityHits: entityHits.slice(0, 12) };
}

export function getMaskedDbStatus() {
  const mdb = getMaskedReadOnlyDb();
  try {
    const meta = Object.fromEntries(mdb.prepare('SELECT key, value FROM meta').all().map((r) => [r.key, r.value]));
    const counts = {
      books: mdb.prepare('SELECT COUNT(*) AS c FROM masked_books').get().c,
      tb: mdb.prepare('SELECT COUNT(*) AS c FROM masked_tb').get().c,
      aux: mdb.prepare('SELECT COUNT(*) AS c FROM masked_aux').get().c,
      je: mdb.prepare('SELECT COUNT(*) AS c FROM masked_je').get().c,
      alerts: mdb.prepare('SELECT COUNT(*) AS c FROM masked_alerts').get().c,
    };
    let sizeKb = 0;
    try { sizeKb = Math.round(fs.statSync(MASK_DB_PATH).size / 1024); } catch {}
    return { exists: true, meta, counts, sizeKb };
  } finally {
    try { mdb.close(); } catch {}
  }
}

export function runLeakSelfCheck() {
  const cfg = getDesensitizeConfig();
  const { rows } = buildDictMaps();
  const forbiddenTerms = [];
  for (const r of rows) {
    if (cfg.dimModes?.[r.category] === 'keep' || r.masked_name === '(保留原名)') continue;
    if (r.real_name && r.real_name.length >= 2) forbiddenTerms.push({ term: r.real_name, cat: r.category });
  }
  for (const kw of (cfg.customKeywords || [])) {
    if (kw.word && String(kw.word).trim().length >= 2) {
      forbiddenTerms.push({ term: String(kw.word).trim(), cat: '自定义关键词' });
    }
  }

  const piiPatterns = [
    { name: '手机号', re: /(?<!\d)1[3-9]\d{9}(?!\d)/ },
    { name: '身份证号', re: /(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/ },
    { name: '银行卡号', re: /(?<!\d)\d{16,19}(?!\d)/ },
    { name: '税号', re: /(?<![A-Za-z0-9])[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}(?![A-Za-z0-9])/ },
    { name: '邮箱', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
  ];

  const mdb = getMaskedReadOnlyDb();
  const leaks = [];
  let scannedRows = 0;
  try {
    const tables = [
      ['masked_books', mdb.prepare('SELECT masked_name AS txt FROM masked_books').all()],
      ['masked_aux', mdb.prepare('SELECT masked_aux_name AS txt FROM masked_aux').all()],
      ['masked_je', mdb.prepare("SELECT (masked_summary || ' ' || masked_aux) AS txt FROM masked_je").all()],
      ['masked_alerts', mdb.prepare("SELECT (masked_summary || ' ' || masked_note) AS txt FROM masked_alerts").all()],
      ['masked_notes', mdb.prepare('SELECT masked_text AS txt FROM masked_notes').all()],
    ];
    for (const [tbl, list] of tables) {
      for (const row of list) {
        scannedRows++;
        const s = String(row.txt || '');
        if (!s) continue;
        for (const f of forbiddenTerms) {
          if (s.includes(f.term)) {
            leaks.push({ table: tbl, type: f.cat, hit: f.term });
            if (leaks.length >= 20) break;
          }
        }
        if (leaks.length >= 20) break;
        for (const p of piiPatterns) {
          if (p.re.test(s)) {
            leaks.push({ table: tbl, type: p.name, hit: '疑似PII格式' });
            if (leaks.length >= 20) break;
          }
        }
        if (leaks.length >= 20) break;
      }
      if (leaks.length >= 20) break;
    }
  } finally {
    try { mdb.close(); } catch {}
  }

  return {
    ok: leaks.length === 0,
    scannedRows,
    leakCount: leaks.length,
    leaks,
    checkedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
  };
}

function httpJsonRequest(urlStr, method, apiKey, payload = null, timeoutMs = 12000) {
  const parsedUrl = new URL(urlStr);
  const lib = parsedUrl.protocol === 'https:' ? https : http;
  const body = payload ? JSON.stringify(payload) : null;
  return new Promise((resolve, reject) => {
    const req = lib.request(parsedUrl, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}),
      },
      timeout: timeoutMs,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode >= 400) reject(new Error(`HTTP ${res.statusCode}: ${text.slice(0, 180)}`));
        else {
          try { resolve(JSON.parse(text)); } catch { reject(new Error('接口返回非 JSON 格式')); }
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    if (body) req.write(body);
    req.end();
  });
}

export async function fetchProviderModels({ baseUrl, apiKey }) {
  const cfg = getDesensitizeConfig();
  const key = apiKey || cfg.apiKey;
  const base = (baseUrl || cfg.baseUrl || '').replace(/\/+$/, '');
  if (!key) throw new Error('请先填写 API Key 再拉取模型列表');
  if (!base) throw new Error('请先填写接口地址 Base URL');
  const data = await httpJsonRequest(`${base}/models`, 'GET', key);
  const models = Array.isArray(data?.data) ? data.data.map((m) => m.id).filter(Boolean) : [];
  return { ok: true, models };
}

export async function testProviderConnection({ baseUrl, apiKey, model }) {
  const cfg = getDesensitizeConfig();
  const key = apiKey || cfg.apiKey;
  const base = (baseUrl || cfg.baseUrl || '').replace(/\/+$/, '');
  const mdl = model || cfg.model || 'deepseek-chat';
  if (!key) throw new Error('请先填写 API Key');
  if (!base) throw new Error('请先填写接口地址 Base URL');
  const t0 = performance.now();
  await httpJsonRequest(`${base}/chat/completions`, 'POST', key, {
    model: mdl,
    max_tokens: 5,
    messages: [{ role: 'user', content: 'ping' }],
  });
  return { ok: true, latencyMs: Math.round(performance.now() - t0), model: mdl };
}

export function buildMaskedPromptBundle({ bookId, period, realPrompt }) {
  const maskedPrompt = maskUserPrompt(realPrompt);
  const maskedProfile = getMaskedCompanyProfile(bookId);
  const maskedPayload = runMaskedAiTools(bookId, period);
  const copyablePackage = [
    '【系统指令】你是资深财务分析顾问。以下数据已完成主体脱敏与等比例金额缩放，请在分析中保留脱敏代号，并将所有引用到的金额用英文方括号包裹（如 [12345.67]），以便我本地还原。',
    (maskedProfile.nature || maskedProfile.business || maskedProfile.corrections?.length)
      ? `【脱敏公司背景】\n企业性质：${maskedProfile.nature || '—'}\n核心业务：${maskedProfile.business || '—'}\n关注指标：${maskedProfile.focus || '—'}\n口径说明：${(maskedProfile.corrections || []).join('；') || '无'}`
      : '',
    `【脱敏提问】\n${maskedPrompt}`,
    `【脱敏只读数据包 (JSON)】\n${JSON.stringify(maskedPayload, null, 2).slice(0, 12000)}`,
  ].filter(Boolean).join('\n\n');

  return { maskedPrompt, maskedProfile, maskedPayload, copyablePackage };
}
