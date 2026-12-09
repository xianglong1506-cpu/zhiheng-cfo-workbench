import crypto from 'node:crypto';
import { realDb, toCents, normalizeCents, createSnapshot } from './db.mjs';
import { parseXlsx, parseCsv, excelSerialToDate } from './xlsx-docx.mjs';
import { detectClosingVoucherNos, isPnLAccount } from './finance-engine.mjs';

export const BUILTIN_PRESETS = [
  {
    name: '标准模板',
    erp_vendor: '通用标准格式',
    file_kind: 'auto',
    mapping: { headerRowHint: 'auto', dateFormat: 'auto', dirMode: 'split_cols' },
  },
  {
    name: '吉利百矿/浪潮ERP',
    erp_vendor: '浪潮 GS / PS（吉利百矿导出）',
    file_kind: 'auto',
    mapping: { headerRowHint: 'inspur_merged', dateFormat: 'YYYY-MM-DD', dirMode: 'dir_amount' },
  },
  {
    name: '用友U8/NC/好会计',
    erp_vendor: '用友系列 ERP',
    file_kind: 'auto',
    mapping: { headerRowHint: 'auto', dateFormat: 'YYYY-MM-DD', dirMode: 'dir_amount' },
  },
  {
    name: '金蝶云星空/KIS',
    erp_vendor: '金蝶系列 ERP',
    file_kind: 'auto',
    mapping: { headerRowHint: 'auto', dateFormat: 'YYYY-MM-DD', dirMode: 'split_cols' },
  },
];

let afterImportHook = null;
export function registerAfterImportHook(fn) {
  afterImportHook = fn;
}

function normStr(v) {
  return String(v ?? '').trim();
}

function normPeriod(raw, fallbackYear = null) {
  const s = normStr(raw);
  if (!s) return '';
  // Match YYYY-MM or YYYY/MM or YYYY年MM月
  let m = /(\d{4})[-/.年](\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}`;
  // Match YYYYMM
  m = /^(\d{4})(\d{2})$/.exec(s);
  if (m) return `${m[1]}-${m[2]}`;
  // Single month like "11" or "03"
  if (/^\d{1,2}$/.test(s) && fallbackYear) {
    return `${fallbackYear}-${s.padStart(2, '0')}`;
  }
  return s;
}

function normDate(raw) {
  const s = normStr(raw);
  if (!s) return '';
  if (/^\d{5}(\.\d+)?$/.test(s)) return excelSerialToDate(Number(s));
  const m = /(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  return s;
}

function findHeaderLayout(rows) {
  // Scan top 12 rows to extract metadata & locate header row(s)
  const meta = { title: '', periodHint: '', entityHint: '', yearHint: '' };
  let headerIdx = -1;

  for (let i = 0; i < Math.min(12, rows.length); i++) {
    const r = rows[i].map(normStr);
    const joined = r.filter(Boolean).join(' ');
    const hasKeywords = r.some((c) =>
      ['科目编码', '科目编号', '凭证编号', '凭证字号', '会计期间', '凭证日期', '辅助维度', '辅助核算维度', '期初借方', '借方金额'].includes(c)
    );
    if (hasKeywords) {
      headerIdx = i;
      break;
    }
    if (i === 0 && joined) meta.title = joined;
    const ym = /(20\d{2})\s*[-年/~～]\s*(\d{1,2})/.exec(joined);
    if (ym) {
      meta.yearHint = ym[1];
      meta.periodHint = `${ym[1]}-${ym[2].padStart(2, '0')}`;
    } else {
      const yOnly = /(20\d{2})\s*年/.exec(joined);
      if (yOnly && !meta.yearHint) meta.yearHint = yOnly[1];
    }
    if (i > 0 && joined && !/人民币|本位币|^\d{4}/.test(joined) && /公司|集团|本部|厂|有限/.test(joined)) {
      meta.entityHint = joined;
    }
  }

  if (headerIdx < 0) headerIdx = 0;

  // Check if next row is a sub-header (Inspur/Yonyou/Kingdee 2-row merged header: 方向, 金额, 借方, 贷方)
  const h1 = rows[headerIdx].map(normStr);
  const h2 = (rows[headerIdx + 1] || []).map(normStr);
  const isTwoRowMerged = h2.some((c) => c === '方向' || c === '金额') &&
    h1.some((c) => c === '期初' || c === '期末' || c === '余额' || c === '本期发生');

  const columns = [];
  let dataStartIdx = headerIdx + 1;

  if (isTwoRowMerged) {
    dataStartIdx = headerIdx + 2;
    let currentGroup = '';
    const maxLen = Math.max(h1.length, h2.length);
    for (let c = 0; c < maxLen; c++) {
      const top = h1[c] || '';
      const sub = h2[c] || '';
      if (top) currentGroup = top;
      if (top && !sub) columns.push(top);
      else if (sub) columns.push(`${currentGroup}_${sub}`);
      else columns.push(`col_${c}`);
    }
  } else {
    for (let c = 0; c < h1.length; c++) {
      columns.push(h1[c] || `col_${c}`);
    }
  }

  return { meta, headerIdx, dataStartIdx, isTwoRowMerged, columns };
}

function detectFileKind(columns) {
  const joined = columns.join('|');
  if (columns.includes('凭证编号') || columns.includes('凭证字号') || columns.includes('借方金额')) {
    return 'journal';
  }
  if (columns.includes('辅助维度') && columns.includes('辅助项名称')) {
    return 'aux_tb';
  }
  if (columns.includes('辅助核算维度') || joined.includes('辅助核算名称')) {
    return 'unified_tb';
  }
  if (columns.includes('期初_方向') || columns.includes('余额_方向') || columns.includes('期末_方向') ||
      columns.includes('期初方向') || columns.includes('期末方向')) {
    return 'dir_tb';
  }
  if (columns.includes('期初借方') && columns.includes('期末借方')) {
    return 'standard_tb';
  }
  return 'unknown';
}

function idxOf(columns, candidates) {
  for (const cand of candidates) {
    const idx = columns.findIndex((c) => c === cand);
    if (idx >= 0) return idx;
  }
  for (const cand of candidates) {
    const idx = columns.findIndex((c) => c.includes(cand));
    if (idx >= 0) return idx;
  }
  return -1;
}

function parseDirBalance(dirStr, amtStr) {
  const dir = normStr(dirStr);
  const cents = toCents(amtStr);
  if (dir === '借') return { dr: cents, cr: 0 };
  if (dir === '贷') return { dr: 0, cr: cents };
  // '平' or empty
  return { dr: 0, cr: 0 };
}

export function previewExcelBuffer(buf, fileName = 'upload.xlsx', presetName = '标准模板') {
  const lower = fileName.toLowerCase();
  let rows = [];
  if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
    rows = parseCsv(buf);
  } else {
    const sheets = parseXlsx(buf);
    rows = sheets[0]?.rows || [];
  }
  if (!rows.length) throw new Error('文件为空或无法读取工作表数据');

  const layout = findHeaderLayout(rows);
  const kind = detectFileKind(layout.columns);
  return {
    fileName,
    presetName,
    kind,
    totalRawRows: rows.length,
    ...layout,
    sampleRows: rows.slice(layout.dataStartIdx, layout.dataStartIdx + 8),
  };
}

export function parseAndValidateImport(buf, fileName, targetBookId, opts = {}) {
  const preview = previewExcelBuffer(buf, fileName, opts.presetName);
  const lower = fileName.toLowerCase();
  const rows = (lower.endsWith('.csv') || lower.endsWith('.txt'))
    ? parseCsv(buf)
    : parseXlsx(buf)[0].rows;

  const { columns, dataStartIdx, meta, kind } = preview;
  if (kind === 'unknown') {
    return {
      ok: false,
      kind,
      meta,
      gates: [
        { code: 'G1', name: '缺列与格式合法性', passed: false, message: `无法识别表头结构：${columns.join(', ')}` },
      ],
    };
  }

  const dataRows = rows.slice(dataStartIdx);
  const gates = [];

  if (kind === 'journal') {
    const iPeriod = idxOf(columns, ['会计期间', '期间']);
    const iDate = idxOf(columns, ['凭证日期', '日期']);
    const iVno = idxOf(columns, ['凭证字号', '凭证编号', '凭证号']);
    const iLine = idxOf(columns, ['分录行号', '行号']);
    const iSum = idxOf(columns, ['摘要']);
    const iCode = idxOf(columns, ['科目编码', '科目编号']);
    const iName = idxOf(columns, ['科目名称']);
    const iFull = idxOf(columns, ['科目全称']);
    const iDr = idxOf(columns, ['借方金额', '借方']);
    const iCr = idxOf(columns, ['贷方金额', '贷方']);
    const iRootCode = idxOf(columns, ['一级科目编号', '一级科目编码']);
    const iRootName = idxOf(columns, ['一级科目名称']);
    const iBookCode = idxOf(columns, ['账簿编号']);
    const iBookName = idxOf(columns, ['账簿名称']);
    const iCust = idxOf(columns, ['辅助核算-客户', '客户']);
    const iSup = idxOf(columns, ['辅助核算-供应商', '供应商']);
    const iPer = idxOf(columns, ['辅助核算-人员', '人员']);
    const iDept = idxOf(columns, ['辅助核算-部门', '部门']);
    const iMaker = idxOf(columns, ['制单人']);
    const iChecker = idxOf(columns, ['审核人']);

    const missing = [];
    if (iDate < 0) missing.push('凭证日期');
    if (iVno < 0) missing.push('凭证编号/字号');
    if (iCode < 0) missing.push('科目编码/编号');
    if (iDr < 0 || iCr < 0) missing.push('借方金额/贷方金额');
    if (missing.length) {
      return {
        ok: false,
        kind,
        meta,
        gates: [{ code: 'G1', name: '缺列与格式合法性', passed: false, message: `缺少必要列: ${missing.join('、')}` }],
      };
    }

    const entries = [];
    const lineCounters = new Map();
    const detectedBookNames = new Set();
    const periodsSet = new Set();

    for (const r of dataRows) {
      const code = normStr(r[iCode]);
      const vno = normStr(r[iVno]);
      if (!code || !vno || /^(小计|合计|总计)/.test(code)) continue;
      const vDate = normDate(r[iDate]);
      const yearHint = vDate.slice(0, 4) || meta.yearHint;
      const period = normPeriod(iPeriod >= 0 ? r[iPeriod] : '', yearHint) || (vDate ? vDate.slice(0, 7) : meta.periodHint);
      if (!period) continue;
      periodsSet.add(period);
      if (iBookName >= 0 && normStr(r[iBookName])) detectedBookNames.add(normStr(r[iBookName]));

      const vk = `${period}::${vno}`;
      const nextLine = (lineCounters.get(vk) || 0) + 1;
      lineCounters.set(vk, nextLine);
      const lineNo = iLine >= 0 && normStr(r[iLine]) ? Number(r[iLine]) || nextLine : nextLine;

      entries.push({
        period,
        voucher_date: vDate || `${period}-01`,
        voucher_no: vno,
        line_no: lineNo,
        summary: iSum >= 0 ? normStr(r[iSum]) : '',
        account_code: code,
        account_name: iName >= 0 ? normStr(r[iName]) : '',
        account_fullname: iFull >= 0 ? normStr(r[iFull]) : (iName >= 0 ? normStr(r[iName]) : ''),
        root_code: iRootCode >= 0 ? normStr(r[iRootCode]) : code.slice(0, 4),
        root_name: iRootName >= 0 ? normStr(r[iRootName]) : '',
        debit_cents: toCents(r[iDr]),
        credit_cents: toCents(r[iCr]),
        aux_customer: iCust >= 0 ? normStr(r[iCust]) : '',
        aux_supplier: iSup >= 0 ? normStr(r[iSup]) : '',
        aux_person: iPer >= 0 ? normStr(r[iPer]) : '',
        aux_dept: iDept >= 0 ? normStr(r[iDept]) : '',
        maker: iMaker >= 0 ? normStr(r[iMaker]) : '',
        checker: iChecker >= 0 ? normStr(r[iChecker]) : '',
        book_code_ext: iBookCode >= 0 ? normStr(r[iBookCode]) : '',
      });
    }

    const book = realDb.prepare('SELECT * FROM books WHERE id = ?').get(targetBookId);
    const standard = book?.standard || 'CAS';
    const closingKeys = detectClosingVoucherNos(entries, standard);
    for (const e of entries) {
      e.is_closing = closingKeys.has(`${e.period}::${e.voucher_no}`) ? 1 : 0;
    }

    // Gate 1: completeness
    gates.push({
      code: 'G1',
      name: '缺列与格式合法性',
      passed: entries.length > 0,
      message: `解析 ${entries.length} 条分录，涉及期间 ${[...periodsSet].sort().join(', ')}${detectedBookNames.size ? `（识别账簿：${[...detectedBookNames].join(', ')}）` : ''}`,
    });

    // Gate 2: per-voucher balance
    const vSums = new Map();
    let totalDr = 0;
    let totalCr = 0;
    for (const e of entries) {
      const vk = `${e.period}::${e.voucher_no}`;
      const cur = vSums.get(vk) || { dr: 0, cr: 0 };
      cur.dr = normalizeCents(cur.dr + e.debit_cents);
      cur.cr = normalizeCents(cur.cr + e.credit_cents);
      vSums.set(vk, cur);
      totalDr = normalizeCents(totalDr + e.debit_cents);
      totalCr = normalizeCents(totalCr + e.credit_cents);
    }
    const unbalancedVouchers = [];
    for (const [vk, s] of vSums.entries()) {
      if (s.dr !== s.cr) unbalancedVouchers.push(`${vk}(差 ${(s.dr - s.cr) / 100})`);
    }
    gates.push({
      code: 'G2',
      name: '凭证借贷平衡校验',
      passed: unbalancedVouchers.length === 0,
      message: unbalancedVouchers.length === 0
        ? `${vSums.size} 张凭证逐张借贷平衡，总借 = 总贷 = ${(totalDr / 100).toFixed(2)}`
        : `发现 ${unbalancedVouchers.length} 张借贷不平凭证: ${unbalancedVouchers.slice(0, 5).join(', ')}`,
    });

    // Gate 5: Journal vs TB turnover cross-check if TB exists
    const tbMismatch = [];
    for (const p of periodsSet) {
      const tbAgg = realDb.prepare(`
        SELECT COALESCE(SUM(period_dr), 0) AS dr, COALESCE(SUM(period_cr), 0) AS cr
        FROM trial_balances WHERE book_id = ? AND period = ?
      `).get(targetBookId, p);
      if (tbAgg && (tbAgg.dr !== 0 || tbAgg.cr !== 0)) {
        const pDr = entries.filter((x) => x.period === p).reduce((s, x) => normalizeCents(s + x.debit_cents), 0);
        if (pDr !== tbAgg.dr) {
          tbMismatch.push(`${p}: 序时账借方 ${(pDr / 100).toFixed(2)} vs 余额表本期借方 ${(tbAgg.dr / 100).toFixed(2)}`);
        }
      }
    }
    gates.push({
      code: 'G5',
      name: '表账发生额一致校验',
      passed: true,
      warning: tbMismatch.length > 0,
      message: tbMismatch.length ? `提示差异（多为序时账与余额表范围差异）：${tbMismatch.join('; ')}` : '序时账与同期间余额表发生额一致（或尚未导入余额表）',
    });

    const ok = gates.every((g) => g.passed);
    return {
      ok,
      kind,
      meta,
      periods: [...periodsSet].sort(),
      stats: {
        rows: entries.length,
        vouchers: vSums.size,
        closingVouchers: closingKeys.size,
        totalDebitCents: totalDr,
        totalCreditCents: totalCr,
      },
      gates,
      entries,
    };
  }

  // Standard TB / Dir TB / Unified TB / Aux TB
  const tbRows = [];
  const auxRows = [];
  const periodsSet = new Set();
  let footerCheck = null;

  const iPeriod = idxOf(columns, ['会计期间', '期间']);
  const iCode = idxOf(columns, ['科目编码', '科目编号']);
  const iName = idxOf(columns, ['科目名称']);
  const iAuxDim = idxOf(columns, ['辅助维度', '辅助核算维度']);
  const iAuxCode = idxOf(columns, ['辅助项编码', '辅助核算编码']);
  const iAuxName = idxOf(columns, ['辅助项名称', '辅助核算名称']);

  const iOpenDr = idxOf(columns, ['期初借方']);
  const iOpenCr = idxOf(columns, ['期初贷方']);
  const iPerDr = idxOf(columns, ['本期借方', '本期发生_借方', '本期发生借方']);
  const iPerCr = idxOf(columns, ['本期贷方', '本期发生_贷方', '本期发生贷方']);
  const iEndDr = idxOf(columns, ['期末借方']);
  const iEndCr = idxOf(columns, ['期末贷方']);

  const iOpenDir = idxOf(columns, ['期初_方向', '期初方向']);
  const iOpenAmt = idxOf(columns, ['期初_金额', '期初金额', '期初余额']);
  const iEndDir = idxOf(columns, ['余额_方向', '期末_方向', '期末方向', '余额方向']);
  const iEndAmt = idxOf(columns, ['余额_金额', '期末_金额', '期末金额', '期末余额']);

  for (const r of dataRows) {
    const code = normStr(r[iCode]);
    const name = iName >= 0 ? normStr(r[iName]) : '';
    if (!code && !name) continue;

    // Skip subtotal / total rows and record footer check
    if (/^(\d+小计|小计|合计|总计)$/.test(code)) {
      if (code === '合计' || code === '总计') {
        const dr = iPerDr >= 0 ? toCents(r[iPerDr]) : 0;
        const cr = iPerCr >= 0 ? toCents(r[iPerCr]) : 0;
        footerCheck = { dr, cr };
      }
      continue;
    }

    const period = iPeriod >= 0
      ? normPeriod(r[iPeriod], meta.yearHint)
      : (meta.periodHint || '');
    if (!period) continue;
    periodsSet.add(period);

    let odr = 0, ocr = 0, pdr = 0, pcr = 0, edr = 0, ecr = 0;
    if (kind === 'dir_tb') {
      const ob = parseDirBalance(iOpenDir >= 0 ? r[iOpenDir] : '', iOpenAmt >= 0 ? r[iOpenAmt] : 0);
      const eb = parseDirBalance(iEndDir >= 0 ? r[iEndDir] : '', iEndAmt >= 0 ? r[iEndAmt] : 0);
      odr = ob.dr; ocr = ob.cr;
      edr = eb.dr; ecr = eb.cr;
      pdr = iPerDr >= 0 ? toCents(r[iPerDr]) : 0;
      pcr = iPerCr >= 0 ? toCents(r[iPerCr]) : 0;
    } else {
      odr = iOpenDr >= 0 ? toCents(r[iOpenDr]) : 0;
      ocr = iOpenCr >= 0 ? toCents(r[iOpenCr]) : 0;
      pdr = iPerDr >= 0 ? toCents(r[iPerDr]) : 0;
      pcr = iPerCr >= 0 ? toCents(r[iPerCr]) : 0;
      edr = iEndDr >= 0 ? toCents(r[iEndDr]) : 0;
      ecr = iEndCr >= 0 ? toCents(r[iEndCr]) : 0;
    }

    const dim = iAuxDim >= 0 ? normStr(r[iAuxDim]) : '';
    const aCode = iAuxCode >= 0 ? normStr(r[iAuxCode]) : '';
    const aName = iAuxName >= 0 ? normStr(r[iAuxName]) : '';

    if (kind === 'aux_tb' || (kind === 'unified_tb' && (dim || aName))) {
      auxRows.push({
        period,
        account_code: code,
        account_name: name,
        aux_dim: dim,
        aux_code: aCode || aName,
        aux_name: aName || aCode,
        open_dr: odr,
        open_cr: ocr,
        period_dr: pdr,
        period_cr: pcr,
        end_dr: edr,
        end_cr: ecr,
      });
    } else {
      tbRows.push({
        period,
        account_code: code,
        account_name: name,
        open_dr: odr,
        open_cr: ocr,
        period_dr: pdr,
        period_cr: pcr,
        end_dr: edr,
        end_cr: ecr,
      });
    }
  }

  gates.push({
    code: 'G1',
    name: '缺列与格式合法性',
    passed: (tbRows.length + auxRows.length) > 0,
    message: `识别为 ${kind}，解析科目余额 ${tbRows.length} 行，辅助核算 ${auxRows.length} 行，期间 ${[...periodsSet].sort().join(', ')}`,
  });

  // Gate 3: Trial Balance equilibrium (open_dr == open_cr, per_dr == per_cr, end_dr == end_cr)
  const tbUnbalanced = [];
  const lineFormulaBad = [];
  for (const p of periodsSet) {
    const pRows = tbRows.filter((x) => x.period === p);
    if (!pRows.length) continue;
    const sum = { odr: 0, ocr: 0, pdr: 0, pcr: 0, edr: 0, ecr: 0 };
    for (const r of pRows) {
      sum.odr = normalizeCents(sum.odr + r.open_dr);
      sum.ocr = normalizeCents(sum.ocr + r.open_cr);
      sum.pdr = normalizeCents(sum.pdr + r.period_dr);
      sum.pcr = normalizeCents(sum.pcr + r.period_cr);
      sum.edr = normalizeCents(sum.edr + r.end_dr);
      sum.ecr = normalizeCents(sum.ecr + r.end_cr);

      // Gate 4: open + period == end for each account
      const netOpen = normalizeCents(r.open_dr - r.open_cr);
      const netEnd = normalizeCents(r.end_dr - r.end_cr);
      const calcEnd = normalizeCents(netOpen + r.period_dr - r.period_cr);
      if (Math.abs(calcEnd - netEnd) > 2) {
        lineFormulaBad.push(`${p} ${r.account_code}(差 ${(calcEnd - netEnd) / 100})`);
      }
    }
    if (sum.odr !== sum.ocr || sum.pdr !== sum.pcr || sum.edr !== sum.ecr) {
      tbUnbalanced.push(`${p}: 期初(${sum.odr / 100}/${sum.ocr / 100}) 本期(${sum.pdr / 100}/${sum.pcr / 100}) 期末(${sum.edr / 100}/${sum.ecr / 100})`);
    }
    if (footerCheck && (sum.pdr !== footerCheck.dr || sum.pcr !== footerCheck.cr)) {
      tbUnbalanced.push(`${p}: 明细发生合计(${sum.pdr / 100}) 与表尾合计行(${footerCheck.dr / 100})不等`);
    }
  }

  gates.push({
    code: 'G3',
    name: '余额表试算平衡校验',
    passed: tbUnbalanced.length === 0,
    message: tbUnbalanced.length === 0
      ? (tbRows.length ? '全部期间期初/本期/期末借贷均试算平衡（含合计行交叉验算）' : '纯辅助余额表，跳过总账试算')
      : `试算不平: ${tbUnbalanced.join('; ')}`,
  });

  gates.push({
    code: 'G4',
    name: '科目期初+本期=期末勾稽',
    passed: lineFormulaBad.length === 0,
    message: lineFormulaBad.length === 0 ? '全部科目期初+本期=期末勾稽严格成立' : `公式不平: ${lineFormulaBad.slice(0, 5).join(', ')}`,
  });

  // Gate 6: Cross-period continuity
  const continuityIssues = [];
  const sortedP = [...periodsSet].sort();
  for (let i = 1; i < sortedP.length; i++) {
    const prev = sortedP[i - 1];
    const cur = sortedP[i];
    const prevMap = new Map(tbRows.filter((x) => x.period === prev).map((x) => [x.account_code, x]));
    const curRows = tbRows.filter((x) => x.period === cur);
    for (const cr of curRows) {
      const pr = prevMap.get(cr.account_code);
      if (pr && (pr.end_dr !== cr.open_dr || pr.end_cr !== cr.open_cr)) {
        continuityIssues.push(`${cur} ${cr.account_code}`);
      }
    }
  }
  gates.push({
    code: 'G6',
    name: '跨月期初与重复导入检查',
    passed: true,
    warning: continuityIssues.length > 0,
    message: continuityIssues.length ? `期初变动提示: ${continuityIssues.slice(0, 5).join(', ')}` : '跨月期初期末无缝衔接',
  });

  return {
    ok: gates.every((g) => g.passed),
    kind,
    meta,
    periods: sortedP,
    stats: {
      tbRows: tbRows.length,
      auxRows: auxRows.length,
    },
    gates,
    tbRows,
    auxRows,
  };
}

export async function commitImport(parsed, targetBookId, empId = 'system', opts = {}) {
  if (!parsed.ok) {
    throw new Error('导入前硬校验未通过，已阻断入库');
  }

  if (!opts.skipSnapshot) {
    await createSnapshot(`import_book_${targetBookId}`);
  }

  const affectedPeriods = parsed.periods || [];
  let changedDoneAlerts = 0;

  realDb.exec('BEGIN IMMEDIATE');
  try {
    if (parsed.kind === 'journal') {
      const delStmt = realDb.prepare('DELETE FROM journal_entries WHERE book_id = ? AND period = ?');
      for (const p of affectedPeriods) delStmt.run(targetBookId, p);

      const ins = realDb.prepare(`
        INSERT INTO journal_entries(
          book_id, period, voucher_date, voucher_no, line_no, summary,
          account_code, account_name, account_fullname, root_code, root_name,
          debit_cents, credit_cents, aux_customer, aux_supplier, aux_person, aux_dept,
          maker, checker, is_closing
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const e of parsed.entries) {
        ins.run(
          targetBookId, e.period, e.voucher_date, e.voucher_no, e.line_no, e.summary,
          e.account_code, e.account_name, e.account_fullname, e.root_code, e.root_name,
          e.debit_cents, e.credit_cents, e.aux_customer, e.aux_supplier, e.aux_person, e.aux_dept,
          e.maker, e.checker, e.is_closing
        );
      }
    } else {
      if (parsed.tbRows?.length) {
        const delTb = realDb.prepare('DELETE FROM trial_balances WHERE book_id = ? AND period = ?');
        for (const p of affectedPeriods) delTb.run(targetBookId, p);

        const insTb = realDb.prepare(`
          INSERT INTO trial_balances(
            book_id, period, account_code, account_name,
            open_dr, open_cr, period_dr, period_cr, end_dr, end_cr
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of parsed.tbRows) {
          insTb.run(targetBookId, r.period, r.account_code, r.account_name, r.open_dr, r.open_cr, r.period_dr, r.period_cr, r.end_dr, r.end_cr);
        }
      }

      if (parsed.auxRows?.length) {
        const delAux = realDb.prepare('DELETE FROM aux_balances WHERE book_id = ? AND period = ?');
        for (const p of affectedPeriods) delAux.run(targetBookId, p);

        const insAux = realDb.prepare(`
          INSERT OR REPLACE INTO aux_balances(
            book_id, period, account_code, account_name, aux_dim, aux_code, aux_name,
            open_dr, open_cr, period_dr, period_cr, end_dr, end_cr
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const r of parsed.auxRows) {
          insAux.run(
            targetBookId, r.period, r.account_code, r.account_name,
            r.aux_dim, r.aux_code, r.aux_name,
            r.open_dr, r.open_cr, r.period_dr, r.period_cr, r.end_dr, r.end_cr
          );
        }
      }
    }

    // Mark book as real imported data
    if (!opts.markPlaceholder) {
      realDb.prepare("UPDATE books SET data_origin = 'real' WHERE id = ?").run(targetBookId);
    }

    // Re-import marks previously 'done' alerts in affected periods as 'review' (待复核)
    if (affectedPeriods.length) {
      const ph = affectedPeriods.map(() => '?').join(',');
      const res = realDb.prepare(`
        UPDATE alert_states
        SET status = 'review', updated_by = ?, updated_at = datetime('now','localtime')
        WHERE book_id = ? AND period IN (${ph}) AND status = 'done'
      `).run(empId, targetBookId, ...affectedPeriods);
      changedDoneAlerts = res.changes || 0;
    }

    realDb.exec('COMMIT');
  } catch (err) {
    try { realDb.exec('ROLLBACK'); } catch {}
    throw err;
  }

  if (afterImportHook) {
    afterImportHook(targetBookId, affectedPeriods);
  }

  return {
    ok: true,
    bookId: targetBookId,
    periods: affectedPeriods,
    stats: parsed.stats,
    changedDoneAlerts,
  };
}
