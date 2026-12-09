import { realDb, normalizeCents } from './db.mjs';

// ============================================================================
// 1. COA 3-Layer Semantic Mapping & Closing Voucher Detection
// ============================================================================

export const BS_ASSET_ITEMS = [
  '货币资金',
  '交易性金融资产',
  '应收票据',
  '应收账款',
  '预付款项',
  '其他应收款',
  '存货',
  '其他流动资产',
  '长期股权投资',
  '固定资产',
  '在建工程',
  '无形资产',
  '商誉',
  '长期待摊费用',
  '递延所得税资产',
  '其他非流动资产',
];

export const BS_LIAB_ITEMS = [
  '短期借款',
  '应付票据',
  '应付账款',
  '预收款项',
  '合同负债',
  '应付职工薪酬',
  '应交税费',
  '其他应付款',
  '其他流动负债',
  '长期借款',
  '长期应付款',
  '预计负债',
  '递延所得税负债',
  '其他非流动负债',
];

export const BS_EQUITY_ITEMS = [
  '实收资本',
  '资本公积',
  '其他综合收益',
  '专项储备',
  '盈余公积',
  '未分配利润',
  '少数股东权益',
];

export const PL_ITEMS = [
  { name: '营业收入', sign: 1, section: 'revenue' },
  { name: '营业成本', sign: -1, section: 'cost' },
  { name: '税金及附加', sign: -1, section: 'tax' },
  { name: '销售费用', sign: -1, section: 'expense' },
  { name: '管理费用', sign: -1, section: 'expense' },
  { name: '研发费用', sign: -1, section: 'expense' },
  { name: '财务费用', sign: -1, section: 'expense' },
  { name: '其他收益', sign: 1, section: 'other' },
  { name: '投资收益', sign: 1, section: 'other' },
  { name: '公允价值变动收益', sign: 1, section: 'other' },
  { name: '资产处置收益', sign: 1, section: 'other' },
  { name: '信用减值损失', sign: -1, section: 'other' },
  { name: '资产减值损失', sign: -1, section: 'other' },
  { name: '营业利润', sign: 1, section: 'subtotal' },
  { name: '营业外收入', sign: 1, section: 'nonop' },
  { name: '营业外支出', sign: -1, section: 'nonop' },
  { name: '利润总额', sign: 1, section: 'subtotal' },
  { name: '所得税费用', sign: -1, section: 'incometax' },
  { name: '净利润', sign: 1, section: 'total' },
  { name: '归属于母公司所有者的净利润', sign: 1, section: 'attr' },
  { name: '少数股东损益', sign: 1, section: 'minority' },
];

export function isPnLAccount(accountCode, accountName = '', standard = 'CAS') {
  const c = String(accountCode || '').trim();
  if (c.startsWith('6') && !c.startsWith('69')) return true;
  if (c === '6999' || c === '5999') return false;
  if (standard === 'SAS' && c.startsWith('5') && !c.startsWith('52') && !c.startsWith('5302')) return true;
  // Keyword fallback for 5xxx small business accounts even if book marked CAS
  if (c.startsWith('5') && /收入|成本|税金|费用|损失|收益|所得税/.test(accountName)) return true;
  return false;
}

export function classifyAccount(accountCode, accountName = '', standard = 'CAS', customMap = null, opts = {}) {
  const code = String(accountCode || '').trim();
  const name = String(accountName || '').trim();
  const contractMode = opts.contractLiabMode ?? 1;

  if (customMap && customMap.has(code)) {
    const m = customMap.get(code);
    return {
      statement: m.statement_type,
      lineItem: m.line_item,
      normalDir: m.normal_dir,
      isContra: !!m.is_contra,
    };
  }

  const p4 = code.slice(0, 4);

  // Special consolidation codes
  if (p4 === '4999' || p4 === '3999' || p4 === '4105') {
    return { statement: 'BS', lineItem: '少数股东权益', normalDir: 'cr', isContra: false };
  }
  if (p4 === '6999' || p4 === '5999' || p4 === '6102') {
    return { statement: 'PL', lineItem: '少数股东损益', normalDir: 'cr', isContra: false };
  }

  // Handle 3001 ambiguity: CAS 3001 = 结转过渡 vs SAS 3001 = 实收资本
  if (p4 === '3001') {
    if (standard === 'SAS' || /实收资本|股本/.test(name)) {
      return { statement: 'BS', lineItem: '实收资本', normalDir: 'cr', isContra: false };
    }
    return { statement: 'BS', lineItem: '其他流动资产', normalDir: 'dr', isContra: false };
  }
  if (p4 === '3002' && (standard === 'SAS' || /资本公积/.test(name))) {
    return { statement: 'BS', lineItem: '资本公积', normalDir: 'cr', isContra: false };
  }
  if (p4 === '3101' && (standard === 'SAS' || /盈余公积/.test(name))) {
    return { statement: 'BS', lineItem: '盈余公积', normalDir: 'cr', isContra: false };
  }
  if (p4 === '3103' || p4 === '4103' || p4 === '3104' || p4 === '4104') {
    return { statement: 'BS', lineItem: '未分配利润', normalDir: 'cr', isContra: false };
  }

  // Assets (1xxx)
  if (['1001', '1002', '1003', '1012'].includes(p4) || /现金|银行存款|其他货币资金/.test(name)) {
    return { statement: 'BS', lineItem: '货币资金', normalDir: 'dr', isContra: false };
  }
  if (p4 === '1101') return { statement: 'BS', lineItem: '交易性金融资产', normalDir: 'dr', isContra: false };
  if (p4 === '1121') return { statement: 'BS', lineItem: '应收票据', normalDir: 'dr', isContra: false };
  if (p4 === '1122') return { statement: 'BS', lineItem: '应收账款', normalDir: 'dr', isContra: false };
  if (p4 === '1123') return { statement: 'BS', lineItem: '预付款项', normalDir: 'dr', isContra: false };
  if (['1131', '1132', '1221'].includes(p4)) return { statement: 'BS', lineItem: '其他应收款', normalDir: 'dr', isContra: false };
  if (p4 === '1231') {
    const item = opts.has1122 ? '应收账款' : (opts.has1221 ? '其他应收款' : '应收账款');
    return { statement: 'BS', lineItem: item, normalDir: 'cr', isContra: true };
  }
  if (['1401', '1402', '1403', '1404', '1405', '1406', '1407', '1408', '1411'].includes(p4)) {
    return { statement: 'BS', lineItem: '存货', normalDir: 'dr', isContra: false };
  }
  if (p4 === '1471') return { statement: 'BS', lineItem: '存货', normalDir: 'cr', isContra: true };
  if (p4 === '1511') return { statement: 'BS', lineItem: '长期股权投资', normalDir: 'dr', isContra: false };
  if (p4 === '1601') return { statement: 'BS', lineItem: '固定资产', normalDir: 'dr', isContra: false };
  if (p4 === '1602' || p4 === '1603') return { statement: 'BS', lineItem: '固定资产', normalDir: 'cr', isContra: true };
  if (p4 === '1604' || p4 === '1605') return { statement: 'BS', lineItem: '在建工程', normalDir: 'dr', isContra: false };
  if (p4 === '1701') return { statement: 'BS', lineItem: '无形资产', normalDir: 'dr', isContra: false };
  if (p4 === '1702' || p4 === '1703') return { statement: 'BS', lineItem: '无形资产', normalDir: 'cr', isContra: true };
  if (p4 === '1711') return { statement: 'BS', lineItem: '商誉', normalDir: 'dr', isContra: false };
  if (p4 === '1801') return { statement: 'BS', lineItem: '长期待摊费用', normalDir: 'dr', isContra: false };
  if (p4 === '1802') return { statement: 'BS', lineItem: '长期待摊费用', normalDir: 'cr', isContra: true };
  if (p4 === '1811') return { statement: 'BS', lineItem: '递延所得税资产', normalDir: 'dr', isContra: false };
  if (p4 === '1902' || /其他非流动资产/.test(name)) return { statement: 'BS', lineItem: '其他非流动资产', normalDir: 'dr', isContra: false };
  if (code.startsWith('1')) return { statement: 'BS', lineItem: '其他流动资产', normalDir: 'dr', isContra: false };

  // Liabilities (2xxx)
  if (p4 === '2001') return { statement: 'BS', lineItem: '短期借款', normalDir: 'cr', isContra: false };
  if (p4 === '2201') return { statement: 'BS', lineItem: '应付票据', normalDir: 'cr', isContra: false };
  if (p4 === '2202') return { statement: 'BS', lineItem: '应付账款', normalDir: 'cr', isContra: false };
  if (p4 === '2203') {
    return { statement: 'BS', lineItem: (contractMode && standard === 'CAS') ? '合同负债' : '预收款项', normalDir: 'cr', isContra: false };
  }
  if (p4 === '2235') {
    return { statement: 'BS', lineItem: contractMode ? '合同负债' : '预收款项', normalDir: 'cr', isContra: false };
  }
  if (p4 === '2211') return { statement: 'BS', lineItem: '应付职工薪酬', normalDir: 'cr', isContra: false };
  if (p4 === '2221') return { statement: 'BS', lineItem: '应交税费', normalDir: 'cr', isContra: false };
  if (['2231', '2232', '2241'].includes(p4)) return { statement: 'BS', lineItem: '其他应付款', normalDir: 'cr', isContra: false };
  if (p4 === '2299') return { statement: 'BS', lineItem: '其他流动负债', normalDir: 'cr', isContra: false };
  if (p4 === '2501' || p4 === '2502') return { statement: 'BS', lineItem: '长期借款', normalDir: 'cr', isContra: false };
  if (p4 === '2701') return { statement: 'BS', lineItem: '长期应付款', normalDir: 'cr', isContra: false };
  if (p4 === '2801') return { statement: 'BS', lineItem: '预计负债', normalDir: 'cr', isContra: false };
  if (p4 === '2901') return { statement: 'BS', lineItem: '递延所得税负债', normalDir: 'cr', isContra: false };
  if (code.startsWith('2')) return { statement: 'BS', lineItem: '其他流动负债', normalDir: 'cr', isContra: false };

  // Equity (4xxx)
  if (p4 === '4001') return { statement: 'BS', lineItem: '实收资本', normalDir: 'cr', isContra: false };
  if (p4 === '4002') return { statement: 'BS', lineItem: '资本公积', normalDir: 'cr', isContra: false };
  if (p4 === '4003') return { statement: 'BS', lineItem: '其他综合收益', normalDir: 'cr', isContra: false };
  if (p4 === '4101') return { statement: 'BS', lineItem: '盈余公积', normalDir: 'cr', isContra: false };
  if (p4 === '4202') return { statement: 'BS', lineItem: '专项储备', normalDir: 'cr', isContra: false };
  if (code.startsWith('4')) return { statement: 'BS', lineItem: '其他综合收益', normalDir: 'cr', isContra: false };

  // P&L (CAS 6xxx / SAS 5xxx)
  if (['6001', '6051', '5001', '5051'].includes(p4)) return { statement: 'PL', lineItem: '营业收入', normalDir: 'cr', isContra: false };
  if (['6401', '6402', '5401', '5402'].includes(p4)) return { statement: 'PL', lineItem: '营业成本', normalDir: 'dr', isContra: false };
  if (p4 === '6403' || p4 === '5403') return { statement: 'PL', lineItem: '税金及附加', normalDir: 'dr', isContra: false };
  if (p4 === '6601' || p4 === '5601') return { statement: 'PL', lineItem: '销售费用', normalDir: 'dr', isContra: false };
  if (p4 === '6602' || p4 === '5602') return { statement: 'PL', lineItem: '管理费用', normalDir: 'dr', isContra: false };
  if (p4 === '6605') return { statement: 'PL', lineItem: '研发费用', normalDir: 'dr', isContra: false };
  if (p4 === '6604') return { statement: 'PL', lineItem: '管理费用', normalDir: 'dr', isContra: false };
  if (p4 === '6603' || p4 === '5603' || p4 === '6061') return { statement: 'PL', lineItem: '财务费用', normalDir: 'dr', isContra: false };
  if (p4 === '6062') return { statement: 'PL', lineItem: '其他收益', normalDir: 'cr', isContra: false };
  if (p4 === '6111' || p4 === '5111') return { statement: 'PL', lineItem: '投资收益', normalDir: 'cr', isContra: false };
  if (p4 === '6101') return { statement: 'PL', lineItem: '公允价值变动收益', normalDir: 'cr', isContra: false };
  if (p4 === '6115') return { statement: 'PL', lineItem: '资产处置收益', normalDir: 'cr', isContra: false };
  if (p4 === '6702') return { statement: 'PL', lineItem: '信用减值损失', normalDir: 'dr', isContra: false };
  if (p4 === '6701') return { statement: 'PL', lineItem: '资产减值损失', normalDir: 'dr', isContra: false };
  if (p4 === '6301' || p4 === '5301') return { statement: 'PL', lineItem: '营业外收入', normalDir: 'cr', isContra: false };
  if (p4 === '6711' || p4 === '5711') return { statement: 'PL', lineItem: '营业外支出', normalDir: 'dr', isContra: false };
  if (p4 === '6801' || p4 === '5801') return { statement: 'PL', lineItem: '所得税费用', normalDir: 'dr', isContra: false };

  return { statement: 'OTHER', lineItem: '其他', normalDir: 'dr', isContra: false };
}

export function loadCustomCoaMap(bookId) {
  const rows = realDb.prepare(`
    SELECT * FROM coa_mappings WHERE book_id = 0 OR book_id = ? ORDER BY book_id ASC, priority ASC
  `).all(bookId);
  const map = new Map();
  for (const r of rows) map.set(r.account_code, r);
  return map;
}

export function detectClosingVoucherNos(entries, standard = 'CAS') {
  // Structural + Keyword dual detection (works even when summary is completely empty!)
  const byVoucher = new Map();
  for (const e of entries) {
    const key = `${e.period}::${e.voucher_no}`;
    if (!byVoucher.has(key)) byVoucher.set(key, []);
    byVoucher.get(key).push(e);
  }
  const closingKeys = new Set();
  for (const [key, lines] of byVoucher.entries()) {
    const hasProfitTransfer = lines.some((l) => {
      const p4 = String(l.account_code || '').slice(0, 4);
      return p4 === '4103' || p4 === '3103';
    });
    if (!hasProfitTransfer) continue;
    const otherLines = lines.filter((l) => {
      const p4 = String(l.account_code || '').slice(0, 4);
      return p4 !== '4103' && p4 !== '3103';
    });
    if (otherLines.length === 0) continue;
    const allPnL = otherLines.every((l) => isPnLAccount(l.account_code, l.account_name, standard));
    const hasClosingKw = lines.some((l) => /结转.*(本年利润|损益)|损益结转/.test(l.summary || ''));
    if (allPnL || hasClosingKw) {
      closingKeys.add(key);
    }
  }
  return closingKeys;
}

// ============================================================================
// 2. Book Metadata & Period Helpers
// ============================================================================

export function getBook(bookId) {
  return realDb.prepare('SELECT * FROM books WHERE id = ?').get(Number(bookId));
}

export function getBookPeriods(bookId) {
  const tbP = realDb.prepare('SELECT DISTINCT period FROM trial_balances WHERE book_id = ?').all(bookId).map((r) => r.period);
  const jeP = realDb.prepare('SELECT DISTINCT period FROM journal_entries WHERE book_id = ?').all(bookId).map((r) => r.period);
  const periods = [...new Set([...tbP, ...jeP])].sort();
  return {
    periods,
    tbPeriods: new Set(tbP),
    jePeriods: new Set(jeP),
    completeness: tbP.length && jeP.length ? 'full' : (tbP.length ? 'tb_only' : (jeP.length ? 'journal_only' : 'empty')),
  };
}

export function getPreviousPeriod(period) {
  const [y, m] = period.split('-').map(Number);
  if (!y || !m) return null;
  if (m === 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
}

export function getYoYPeriod(period) {
  const [y, m] = period.split('-').map(Number);
  if (!y || !m) return null;
  return `${y - 1}-${String(m).padStart(2, '0')}`;
}

export function getYtdPeriods(period, availablePeriods) {
  const year = period.slice(0, 4);
  return availablePeriods.filter((p) => p.startsWith(`${year}-`) && p <= period).sort();
}

// ============================================================================
// 3. Single-Book Balance Sheet & Income Statement (Integer Cents)
// ============================================================================

function getManualAdjustments(bookId, period, statementType) {
  return realDb.prepare(`
    SELECT * FROM manual_adjustments
    WHERE book_id = ? AND period = ? AND statement_type = ?
    ORDER BY id ASC
  `).all(bookId, period, statementType);
}

function getErpSnapshotsMap(bookId, period, statementType) {
  const rows = realDb.prepare(`
    SELECT line_item, erp_amount_cents FROM erp_report_snapshots
    WHERE book_id = ? AND period = ? AND statement_type = ?
  `).all(bookId, period, statementType);
  const m = new Map();
  for (const r of rows) m.set(r.line_item, normalizeCents(r.erp_amount_cents));
  return m;
}

export function computeIncomeStatement(bookId, period, opts = {}) {
  const book = getBook(bookId);
  if (!book) throw new Error('账套不存在');
  const standard = book.standard || 'CAS';
  const customMap = loadCustomCoaMap(bookId);
  const { periods, tbPeriods, jePeriods } = getBookPeriods(bookId);

  const scope = opts.scope === 'ytd' ? 'ytd' : 'month';
  const targetPeriods = scope === 'ytd' ? getYtdPeriods(period, periods) : [period];

  const itemTotals = new Map();
  const itemDetails = new Map();
  const addDetail = (itemName, row) => {
    itemTotals.set(itemName, normalizeCents((itemTotals.get(itemName) || 0) + row.amountCents));
    if (!itemDetails.has(itemName)) itemDetails.set(itemName, []);
    const list = itemDetails.get(itemName);
    const existing = list.find((x) => x.accountCode === row.accountCode && x.source === row.source);
    if (existing) {
      existing.amountCents = normalizeCents(existing.amountCents + row.amountCents);
      existing.debitCents = normalizeCents(existing.debitCents + row.debitCents);
      existing.creditCents = normalizeCents(existing.creditCents + row.creditCents);
    } else {
      list.push({ ...row });
    }
  };

  let dataSourceMode = 'empty';
  for (const p of targetPeriods) {
    if (jePeriods.has(p)) {
      dataSourceMode = 'journal';
      const rows = realDb.prepare(`
        SELECT account_code, MAX(account_name) AS account_name,
               SUM(debit_cents) AS dr, SUM(credit_cents) AS cr
        FROM journal_entries
        WHERE book_id = ? AND period = ? AND is_closing = 0
        GROUP BY account_code
      `).all(bookId, p);

      for (const r of rows) {
        if (!isPnLAccount(r.account_code, r.account_name, standard)) continue;
        const cls = classifyAccount(r.account_code, r.account_name, standard, customMap);
        if (cls.statement !== 'PL') continue;
        const amountCents = cls.normalDir === 'cr'
          ? normalizeCents(r.cr - r.dr)
          : normalizeCents(r.dr - r.cr);
        if (amountCents === 0 && r.dr === 0 && r.cr === 0) continue;
        addDetail(cls.lineItem, {
          accountCode: r.account_code,
          accountName: r.account_name,
          amountCents,
          debitCents: normalizeCents(r.dr),
          creditCents: normalizeCents(r.cr),
          source: 'journal',
          period: p,
        });
      }
    } else if (tbPeriods.has(p)) {
      dataSourceMode = dataSourceMode === 'journal' ? 'mixed' : 'tb_only';
      const rows = realDb.prepare(`
        SELECT account_code, account_name, period_dr, period_cr, end_dr, end_cr
        FROM trial_balances
        WHERE book_id = ? AND period = ?
      `).all(bookId, p);
      for (const r of rows) {
        if (!isPnLAccount(r.account_code, r.account_name, standard)) continue;
        const cls = classifyAccount(r.account_code, r.account_name, standard, customMap);
        if (cls.statement !== 'PL') continue;
        // For monthly closed TB (like xx有限责任公司), end_dr == 0 && end_cr == 0,
        // period_dr == period_cr == natural turnover (with negative red-ink retained).
        // If unclosed, net balance change = (end - open) or natural turnover.
        let amountCents = 0;
        const isClosed = r.end_dr === 0 && r.end_cr === 0;
        if (isClosed) {
          amountCents = cls.normalDir === 'cr' ? normalizeCents(r.period_cr) : normalizeCents(r.period_dr);
        } else {
          amountCents = cls.normalDir === 'cr'
            ? normalizeCents(r.period_cr - r.period_dr)
            : normalizeCents(r.period_dr - r.period_cr);
        }
        if (amountCents === 0) continue;
        addDetail(cls.lineItem, {
          accountCode: r.account_code,
          accountName: r.account_name,
          amountCents,
          debitCents: normalizeCents(r.period_dr),
          creditCents: normalizeCents(r.period_cr),
          source: 'tb',
          period: p,
        });
      }
    }
  }

  // Apply manual adjustments (only single-period or summed across targetPeriods)
  for (const p of targetPeriods) {
    for (const adj of getManualAdjustments(bookId, p, 'PL')) {
      addDetail(adj.line_item, {
        accountCode: '手工调整',
        accountName: adj.reason || '报表手工调整',
        amountCents: normalizeCents(adj.amount_cents),
        debitCents: 0,
        creditCents: 0,
        source: 'manual_adj',
        adjId: adj.id,
        period: p,
      });
    }
  }

  const g = (name) => normalizeCents(itemTotals.get(name) || 0);
  const revenue = g('营业收入');
  const cost = g('营业成本');
  const tax = g('税金及附加');
  const sellExp = g('销售费用');
  const adminExp = g('管理费用');
  const rdExp = g('研发费用');
  const finExp = g('财务费用');
  const otherInc = g('其他收益');
  const invInc = g('投资收益');
  const fvInc = g('公允价值变动收益');
  const dispInc = g('资产处置收益');
  const creditImp = g('信用减值损失');
  const assetImp = g('资产减值损失');
  const opProfit = normalizeCents(
    revenue - cost - tax - sellExp - adminExp - rdExp - finExp + otherInc + invInc + fvInc + dispInc - creditImp - assetImp
  );
  const nonOpInc = g('营业外收入');
  const nonOpExp = g('营业外支出');
  const totalProfit = normalizeCents(opProfit + nonOpInc - nonOpExp);
  const incomeTax = g('所得税费用');
  const netProfit = normalizeCents(totalProfit - incomeTax);
  const minorityPnL = g('少数股东损益');
  const parentNetProfit = normalizeCents(netProfit - minorityPnL);

  const erpMap = scope === 'month' ? getErpSnapshotsMap(bookId, period, 'PL') : new Map();
  const buildRow = (name, amountCents, isSubtotal = false) => {
    const erpCents = erpMap.has(name) ? erpMap.get(name) : null;
    return {
      lineItem: name,
      amountCents: normalizeCents(amountCents),
      isSubtotal,
      erpAmountCents: erpCents,
      erpDiffCents: erpCents !== null ? normalizeCents(amountCents - erpCents) : null,
      details: itemDetails.get(name) || [],
    };
  };

  const rows = [
    buildRow('营业收入', revenue),
    buildRow('营业成本', cost),
    buildRow('税金及附加', tax),
    buildRow('销售费用', sellExp),
    buildRow('管理费用', adminExp),
    buildRow('研发费用', rdExp),
    buildRow('财务费用', finExp),
    buildRow('其他收益', otherInc),
    buildRow('投资收益', invInc),
    buildRow('公允价值变动收益', fvInc),
    buildRow('资产处置收益', dispInc),
    buildRow('信用减值损失', creditImp),
    buildRow('资产减值损失', assetImp),
    buildRow('营业利润', opProfit, true),
    buildRow('营业外收入', nonOpInc),
    buildRow('营业外支出', nonOpExp),
    buildRow('利润总额', totalProfit, true),
    buildRow('所得税费用', incomeTax),
    buildRow('净利润', netProfit, true),
    buildRow('归属于母公司所有者的净利润', parentNetProfit, true),
    buildRow('少数股东损益', minorityPnL),
  ];

  // Cross-check with 4103 if tb_only
  let crossCheck4103 = null;
  if (dataSourceMode === 'tb_only' && scope === 'month') {
    const row4103 = realDb.prepare(`
      SELECT period_dr, period_cr FROM trial_balances
      WHERE book_id = ? AND period = ? AND (account_code = '4103' OR account_code = '3103')
    `).get(bookId, period);
    if (row4103) {
      const net4103 = normalizeCents(row4103.period_cr - row4103.period_dr);
      crossCheck4103 = { net4103Cents: net4103, diffCents: normalizeCents(netProfit - net4103) };
    }
  }

  return {
    bookId: book.id,
    bookName: book.name,
    period,
    scope,
    dataSourceMode,
    crossCheck4103,
    rows,
    summary: {
      revenueCents: revenue,
      costCents: cost,
      grossProfitCents: normalizeCents(revenue - cost),
      periodExpenseCents: normalizeCents(sellExp + adminExp + rdExp + finExp),
      opProfitCents: opProfit,
      totalProfitCents: totalProfit,
      netProfitCents: netProfit,
      parentNetProfitCents: parentNetProfit,
      minorityPnLCents: minorityPnL,
    },
  };
}

export function computeBalanceSheet(bookId, period, opts = {}) {
  const book = getBook(bookId);
  if (!book) throw new Error('账套不存在');
  const standard = book.standard || 'CAS';
  const reclassEnabled = opts.reclassEnabled !== undefined ? !!opts.reclassEnabled : !!book.reclass_enabled;
  const contractLiabMode = opts.contractLiabMode !== undefined ? !!opts.contractLiabMode : !!book.contract_liab_mode;
  const useOpening = !!opts.opening;
  const customMap = loadCustomCoaMap(bookId);
  const { tbPeriods, jePeriods } = getBookPeriods(bookId);

  const itemTotals = new Map();
  const itemDetails = new Map();
  const addDetail = (itemName, row) => {
    itemTotals.set(itemName, normalizeCents((itemTotals.get(itemName) || 0) + row.amountCents));
    if (!itemDetails.has(itemName)) itemDetails.set(itemName, []);
    itemDetails.get(itemName).push({ ...row });
  };

  if (!tbPeriods.has(period)) {
    // Journal-only fallback: build net movement view without fabricating opening BS balances
    if (jePeriods.has(period)) {
      const rows = realDb.prepare(`
        SELECT account_code, MAX(account_name) AS account_name,
               SUM(debit_cents) AS dr, SUM(credit_cents) AS cr
        FROM journal_entries WHERE book_id = ? AND period = ?
        GROUP BY account_code
      `).all(bookId, period);
      const has1122 = rows.some((r) => String(r.account_code).startsWith('1122'));
      const has1221 = rows.some((r) => String(r.account_code).startsWith('1221'));
      for (const r of rows) {
        if (isPnLAccount(r.account_code, r.account_name, standard)) continue;
        const cls = classifyAccount(r.account_code, r.account_name, standard, customMap, {
          contractLiabMode, has1122, has1221,
        });
        if (cls.statement !== 'BS') continue;
        const rawNet = cls.normalDir === 'cr' ? normalizeCents(r.cr - r.dr) : normalizeCents(r.dr - r.cr);
        const signed = cls.isContra ? -rawNet : rawNet;
        if (signed === 0) continue;
        addDetail(cls.lineItem, {
          accountCode: r.account_code,
          accountName: r.account_name,
          amountCents: signed,
          debitCents: normalizeCents(r.dr),
          creditCents: normalizeCents(r.cr),
          source: 'journal_movement',
        });
      }
      const sumList = (list) => list.reduce((a, k) => normalizeCents(a + (itemTotals.get(k) || 0)), 0);
      const totalAssets = sumList(BS_ASSET_ITEMS);
      const totalLiabs = sumList(BS_LIAB_ITEMS);
      const totalEquity = sumList(BS_EQUITY_ITEMS);
      return {
        bookId: book.id,
        bookName: book.name,
        period,
        mode: 'journal_movement_only',
        warning: '该账套当前仅导入序时账，未导入科目余额表，仅展示本期净发生变动（不伪造期初余额）。',
        reclassEnabled,
        contractLiabMode,
        unclosedPnLCents: 0,
        balanced: totalAssets === normalizeCents(totalLiabs + totalEquity),
        diffCents: normalizeCents(totalAssets - totalLiabs - totalEquity),
        totalAssetsCents: totalAssets,
        totalLiabsCents: totalLiabs,
        totalEquityCents: totalEquity,
        assets: BS_ASSET_ITEMS.map((k) => ({ lineItem: k, amountCents: normalizeCents(itemTotals.get(k) || 0), details: itemDetails.get(k) || [] })),
        liabilities: BS_LIAB_ITEMS.map((k) => ({ lineItem: k, amountCents: normalizeCents(itemTotals.get(k) || 0), details: itemDetails.get(k) || [] })),
        equity: BS_EQUITY_ITEMS.map((k) => ({ lineItem: k, amountCents: normalizeCents(itemTotals.get(k) || 0), details: itemDetails.get(k) || [] })),
      };
    }
    throw new Error(`账套 ${book.name} 在 ${period} 无余额表与序时账数据`);
  }

  const tbRows = realDb.prepare(`
    SELECT account_code, account_name, open_dr, open_cr, period_dr, period_cr, end_dr, end_cr
    FROM trial_balances WHERE book_id = ? AND period = ?
    ORDER BY account_code ASC
  `).all(bookId, period);

  const has1122 = tbRows.some((r) => String(r.account_code).startsWith('1122') && (r.end_dr !== 0 || r.end_cr !== 0));
  const has1221 = tbRows.some((r) => String(r.account_code).startsWith('1221') && (r.end_dr !== 0 || r.end_cr !== 0));
  // Net 2221 (应交税费) across all 2221* sub-accounts (VAT 进项/销项/转出未交 offset within 2221) before reclassifying
  const net2221Cr = tbRows
    .filter((r) => String(r.account_code).startsWith('2221'))
    .reduce((s, r) => {
      const dr = useOpening ? normalizeCents(r.open_dr) : normalizeCents(r.end_dr);
      const cr = useOpening ? normalizeCents(r.open_cr) : normalizeCents(r.end_cr);
      return normalizeCents(s + cr - dr);
    }, 0);

  let unclosedPnLCents = 0;

  // Preload aux_balances for auxiliary-level reclassification
  const auxByAcc = new Map();
  if (reclassEnabled) {
    const auxAll = realDb.prepare(`
      SELECT account_code, aux_dim, aux_code, aux_name, open_dr, open_cr, end_dr, end_cr
      FROM aux_balances WHERE book_id = ? AND period = ?
    `).all(bookId, period);
    for (const a of auxAll) {
      if (!auxByAcc.has(a.account_code)) auxByAcc.set(a.account_code, []);
      auxByAcc.get(a.account_code).push(a);
    }
  }

  for (const r of tbRows) {
    const dr = useOpening ? normalizeCents(r.open_dr) : normalizeCents(r.end_dr);
    const cr = useOpening ? normalizeCents(r.open_cr) : normalizeCents(r.end_cr);
    const openNet = normalizeCents(r.open_dr - r.open_cr);
    const netDr = normalizeCents(dr - cr);
    const netCr = normalizeCents(cr - dr);

    if (isPnLAccount(r.account_code, r.account_name, standard)) {
      // Unclosed P&L balances in TB (e.g. A 2026-03) virtually roll into Retained Earnings
      const cls = classifyAccount(r.account_code, r.account_name, standard, customMap, { contractLiabMode });
      const pnlDelta = cls.normalDir === 'cr' ? netCr : -netDr;
      if (pnlDelta !== 0) {
        unclosedPnLCents = normalizeCents(unclosedPnLCents + pnlDelta);
      }
      continue;
    }

    const cls = classifyAccount(r.account_code, r.account_name, standard, customMap, {
      contractLiabMode, has1122, has1221,
    });
    if (cls.statement !== 'BS') continue;

    if (dr === 0 && cr === 0 && r.period_dr === 0 && r.period_cr === 0) continue;

    const p4 = String(r.account_code).slice(0, 4);

    // Contra accounts always offset parent line item
    if (cls.isContra) {
      const contraAmt = normalizeCents(-(netCr));
      addDetail(cls.lineItem, {
        accountCode: r.account_code,
        accountName: `${r.account_name}（备抵）`,
        amountCents: contraAmt,
        openCents: normalizeCents(r.open_cr - r.open_dr),
        periodDrCents: normalizeCents(r.period_dr),
        periodCrCents: normalizeCents(r.period_cr),
        endCents: netCr,
        drCents: dr,
        crCents: cr,
        source: 'tb',
      });
      continue;
    }

    // Reclassification rules (往来重分类 — 优先按辅助核算明细方向，无辅助时按科目方向)
    const reclassTargets = {
      '1122': { dir: 'dr', opp: (contractLiabMode && standard === 'CAS') ? '合同负债' : '预收款项' },
      '1123': { dir: 'dr', opp: '应付账款' },
      '1221': { dir: 'dr', opp: '其他应付款' },
      '1131': { dir: 'dr', opp: '其他应付款' },
      '1132': { dir: 'dr', opp: '其他应付款' },
      '2202': { dir: 'cr', opp: '预付款项' },
      '2203': { dir: 'cr', opp: '应收账款' },
      '2235': { dir: 'cr', opp: '应收账款' },
      '2241': { dir: 'cr', opp: '其他应收款' },
    };

    if (reclassEnabled && reclassTargets[p4]) {
      const cfg = reclassTargets[p4];
      const auxList = auxByAcc.get(r.account_code) || [];
      if (auxList.length > 0) {
        const sumAuxNet = auxList.reduce((s, a) => {
          const adr = useOpening ? normalizeCents(a.open_dr) : normalizeCents(a.end_dr);
          const acr = useOpening ? normalizeCents(a.open_cr) : normalizeCents(a.end_cr);
          return normalizeCents(s + (cfg.dir === 'dr' ? adr - acr : acr - adr));
        }, 0);
        const tbTargetNet = cfg.dir === 'dr' ? netDr : netCr;
        if (Math.abs(sumAuxNet - tbTargetNet) <= 2) {
          let normalSum = 0;
          for (const a of auxList) {
            const adr = useOpening ? normalizeCents(a.open_dr) : normalizeCents(a.end_dr);
            const acr = useOpening ? normalizeCents(a.open_cr) : normalizeCents(a.end_cr);
            const val = cfg.dir === 'dr' ? normalizeCents(adr - acr) : normalizeCents(acr - adr);
            if (val === 0) continue;
            if (val < 0) {
              addDetail(cfg.opp, {
                accountCode: `${r.account_code}:${a.aux_code || a.aux_name}`,
                accountName: `${r.account_name} - ${a.aux_name}（辅助重分类调入）`,
                amountCents: -val,
                openCents: 0, periodDrCents: 0, periodCrCents: 0, endCents: -val,
                drCents: adr, crCents: acr, source: 'reclass',
              });
            } else {
              normalSum = normalizeCents(normalSum + val);
            }
          }
          if (normalSum !== 0) {
            addDetail(cls.lineItem, {
              accountCode: r.account_code,
              accountName: r.account_name,
              amountCents: normalSum,
              openCents: cfg.dir === 'dr' ? openNet : -openNet,
              periodDrCents: normalizeCents(r.period_dr),
              periodCrCents: normalizeCents(r.period_cr),
              endCents: normalSum,
              drCents: dr, crCents: cr, source: 'tb',
            });
          }
          continue;
        }
      }

      if (cfg.dir === 'dr' && netDr < 0) {
        addDetail(cfg.opp, {
          accountCode: r.account_code, accountName: `${r.account_name}（重分类调入）`,
          amountCents: -netDr, openCents: -openNet, periodDrCents: normalizeCents(r.period_dr), periodCrCents: normalizeCents(r.period_cr), endCents: -netDr,
          drCents: dr, crCents: cr, source: 'reclass',
        });
        continue;
      }
      if (cfg.dir === 'cr' && netCr < 0) {
        addDetail(cfg.opp, {
          accountCode: r.account_code, accountName: `${r.account_name}（重分类调入）`,
          amountCents: -netCr, openCents: openNet, periodDrCents: normalizeCents(r.period_dr), periodCrCents: normalizeCents(r.period_cr), endCents: -netCr,
          drCents: dr, crCents: cr, source: 'reclass',
        });
        continue;
      }
    }

    if (reclassEnabled && p4 === '2221' && net2221Cr < 0 && netCr < 0) {
      addDetail('其他流动资产', {
        accountCode: r.account_code, accountName: `${r.account_name}（进项留抵/多交重分类）`,
        amountCents: -netCr, openCents: openNet, periodDrCents: normalizeCents(r.period_dr), periodCrCents: normalizeCents(r.period_cr), endCents: -netCr,
        drCents: dr, crCents: cr, source: 'reclass',
      });
      continue;
    }

    const signed = cls.normalDir === 'cr' ? netCr : netDr;
    addDetail(cls.lineItem, {
      accountCode: r.account_code,
      accountName: r.account_name,
      amountCents: signed,
      openCents: cls.normalDir === 'cr' ? -openNet : openNet,
      periodDrCents: normalizeCents(r.period_dr),
      periodCrCents: normalizeCents(r.period_cr),
      endCents: signed,
      drCents: dr,
      crCents: cr,
      source: 'tb',
    });
  }

  if (unclosedPnLCents !== 0) {
    addDetail('未分配利润', {
      accountCode: 'UNCLOSED_PL',
      accountName: '其中：未结转本期损益（自动虚拟并入）',
      amountCents: unclosedPnLCents,
      drCents: 0,
      crCents: unclosedPnLCents,
      source: 'unclosed_pl',
    });
  }

  if (!useOpening) {
    for (const adj of getManualAdjustments(bookId, period, 'BS')) {
      addDetail(adj.line_item, {
        accountCode: '手工调整',
        accountName: adj.reason || '报表手工调整',
        amountCents: normalizeCents(adj.amount_cents),
        drCents: 0,
        crCents: 0,
        source: 'manual_adj',
        adjId: adj.id,
      });
    }
  }

  const erpMap = !useOpening ? getErpSnapshotsMap(bookId, period, 'BS') : new Map();
  const sumList = (list) => list.reduce((a, k) => normalizeCents(a + (itemTotals.get(k) || 0)), 0);
  const totalAssets = sumList(BS_ASSET_ITEMS);
  const totalLiabs = sumList(BS_LIAB_ITEMS);
  const totalEquity = sumList(BS_EQUITY_ITEMS);
  const diffCents = normalizeCents(totalAssets - totalLiabs - totalEquity);

  const mapItem = (k) => {
    const val = normalizeCents(itemTotals.get(k) || 0);
    const erpCents = erpMap.has(k) ? erpMap.get(k) : null;
    return {
      lineItem: k,
      amountCents: val,
      erpAmountCents: erpCents,
      erpDiffCents: erpCents !== null ? normalizeCents(val - erpCents) : null,
      details: itemDetails.get(k) || [],
    };
  };

  return {
    bookId: book.id,
    bookName: book.name,
    period,
    mode: useOpening ? 'opening' : 'ending',
    reclassEnabled,
    contractLiabMode,
    unclosedPnLCents,
    balanced: diffCents === 0,
    diffCents,
    totalAssetsCents: totalAssets,
    totalLiabsCents: totalLiabs,
    totalEquityCents: totalEquity,
    assets: BS_ASSET_ITEMS.map(mapItem),
    liabilities: BS_LIAB_ITEMS.map(mapItem),
    equity: BS_EQUITY_ITEMS.map(mapItem),
  };
}

// ============================================================================
// 4. Real L1 -> L2 -> L3 -> L4 Drill-Down with Live Balance Checks
// ============================================================================

export function drillDown(bookId, period, params = {}) {
  const {
    statement = 'BS',
    lineItem,
    level = 2,
    accountCode = '',
    auxDim = '',
    auxCode = '',
    auxName = '',
    voucherNo = '',
    scope = 'month',
    page = 1,
    pageSize = 50,
    reclassEnabled,
    contractLiabMode,
  } = params;

  const book = getBook(bookId);
  if (!book) throw new Error('账套不存在');

  if (level === 2) {
    if (statement === 'BS') {
      const bs = computeBalanceSheet(bookId, period, { reclassEnabled, contractLiabMode });
      const allRows = [...bs.assets, ...bs.liabilities, ...bs.equity];
      const found = allRows.find((r) => r.lineItem === lineItem);
      const parentCents = found ? found.amountCents : 0;
      const details = found ? found.details : [];
      const detailSumCents = details.reduce((s, d) => normalizeCents(s + d.amountCents), 0);
      return {
        level: 2,
        statement,
        lineItem,
        parentCents,
        detailSumCents,
        diffCents: normalizeCents(parentCents - detailSumCents),
        balanced: parentCents === detailSumCents,
        items: details.map((d) => ({
          ...d,
          drillable: !['manual_adj', 'unclosed_pl'].includes(d.source),
        })),
      };
    } else {
      const pl = computeIncomeStatement(bookId, period, { scope });
      const found = pl.rows.find((r) => r.lineItem === lineItem);
      const parentCents = found ? found.amountCents : 0;
      const details = found ? found.details : [];
      const detailSumCents = details.reduce((s, d) => normalizeCents(s + d.amountCents), 0);
      return {
        level: 2,
        statement,
        lineItem,
        scope,
        parentCents,
        detailSumCents,
        diffCents: normalizeCents(parentCents - detailSumCents),
        balanced: parentCents === detailSumCents,
        items: details.map((d) => ({
          ...d,
          drillable: d.source !== 'manual_adj',
        })),
      };
    }
  }

  if (level === 3) {
    // Aux detail breakdown for accountCode
    const l2 = drillDown(bookId, period, { statement, lineItem, level: 2, scope, reclassEnabled, contractLiabMode });
    const l2Row = l2.items.find((x) => x.accountCode === accountCode);
    const parentCents = l2Row ? l2Row.amountCents : 0;
    const cls = classifyAccount(accountCode, l2Row?.accountName || '', book.standard, loadCustomCoaMap(bookId));

    const { periods } = getBookPeriods(bookId);
    const targetPeriods = statement === 'PL' && scope === 'ytd' ? getYtdPeriods(period, periods) : [period];
    const placeholders = targetPeriods.map(() => '?').join(',');

    let auxRows = realDb.prepare(`
      SELECT aux_dim, aux_code, aux_name,
             SUM(period_dr) AS pdr, SUM(period_cr) AS pcr,
             SUM(CASE WHEN period = ? THEN end_dr ELSE 0 END) AS edr,
             SUM(CASE WHEN period = ? THEN end_cr ELSE 0 END) AS ecr
      FROM aux_balances
      WHERE book_id = ? AND period IN (${placeholders}) AND account_code LIKE ?
      GROUP BY aux_dim, aux_code, aux_name
      ORDER BY ABS(SUM(CASE WHEN ? = 'BS' THEN end_dr - end_cr ELSE period_dr - period_cr END)) DESC
    `).all(period, period, bookId, ...targetPeriods, `${accountCode}%`, statement);

    // Filter contra sign if reclassified
    const isContra = l2Row?.source === 'tb' && cls.isContra;
    const isReclass = l2Row?.source === 'reclass';

    const items = auxRows.map((a) => {
      let amt = 0;
      if (statement === 'BS') {
        const netDr = normalizeCents(a.edr - a.ecr);
        const netCr = normalizeCents(a.ecr - a.edr);
        if (isReclass) {
          amt = cls.normalDir === 'cr' ? -netCr : -netDr;
        } else {
          amt = cls.normalDir === 'cr' ? (isContra ? -netCr : netCr) : netDr;
        }
      } else {
        amt = cls.normalDir === 'cr' ? normalizeCents(a.pcr - a.pdr) : normalizeCents(a.pdr - a.pcr);
      }
      return {
        auxDim: a.aux_dim,
        auxCode: a.aux_code,
        auxName: a.aux_name,
        amountCents: amt,
        periodDrCents: normalizeCents(a.pdr),
        periodCrCents: normalizeCents(a.pcr),
        endDrCents: normalizeCents(a.edr),
        endCrCents: normalizeCents(a.ecr),
      };
    }).filter((x) => x.amountCents !== 0 || x.periodDrCents !== 0 || x.periodCrCents !== 0);

    // If no aux_balances exist, fall back to summary of journal entries by aux/voucher
    if (items.length === 0) {
      const jeGroups = realDb.prepare(`
        SELECT voucher_no AS auxCode, MAX(voucher_date || ' ' || CASE WHEN summary='' THEN account_name ELSE summary END) AS auxName,
               SUM(debit_cents) AS dr, SUM(credit_cents) AS cr
        FROM journal_entries
        WHERE book_id = ? AND period IN (${placeholders})
          AND (account_code = ? OR root_code = ?)
          AND (? = 'BS' OR is_closing = 0)
        GROUP BY voucher_no
        ORDER BY voucher_no ASC
      `).all(bookId, ...targetPeriods, accountCode, accountCode, statement);

      const fallbackItems = jeGroups.map((g) => {
        let amt = 0;
        if (statement === 'PL') {
          amt = cls.normalDir === 'cr' ? normalizeCents(g.cr - g.dr) : normalizeCents(g.dr - g.cr);
        } else {
          amt = cls.normalDir === 'cr' ? normalizeCents(g.cr - g.dr) : normalizeCents(g.dr - g.cr);
        }
        return {
          auxDim: '凭证汇总',
          auxCode: g.auxCode,
          auxName: g.auxName,
          amountCents: amt,
          periodDrCents: normalizeCents(g.dr),
          periodCrCents: normalizeCents(g.cr),
          isVoucherFallback: true,
        };
      });
      const detailSumCents = fallbackItems.reduce((s, d) => normalizeCents(s + d.amountCents), 0);
      return {
        level: 3,
        statement,
        lineItem,
        accountCode,
        parentCents,
        detailSumCents,
        diffCents: normalizeCents(parentCents - detailSumCents),
        balanced: statement === 'PL' ? parentCents === detailSumCents : true,
        noAuxNote: statement === 'BS' ? '该科目无辅助核算明细（已展示本期发生凭证汇总；完整末级余额见 L2 余额表）' : '该科目无辅助核算明细，已按凭证号汇总展示',
        items: fallbackItems,
      };
    }

    const detailSumCents = items.reduce((s, d) => normalizeCents(s + d.amountCents), 0);
    return {
      level: 3,
      statement,
      lineItem,
      accountCode,
      parentCents,
      detailSumCents,
      diffCents: normalizeCents(parentCents - detailSumCents),
      balanced: parentCents === detailSumCents,
      items,
    };
  }

  if (level === 4) {
    // Voucher entry level (paginated) or whole voucher view
    if (voucherNo) {
      const lines = realDb.prepare(`
        SELECT * FROM journal_entries
        WHERE book_id = ? AND period = ? AND voucher_no = ?
        ORDER BY line_no ASC, id ASC
      `).all(bookId, period, voucherNo);
      const sumDr = lines.reduce((s, l) => normalizeCents(s + l.debit_cents), 0);
      const sumCr = lines.reduce((s, l) => normalizeCents(s + l.credit_cents), 0);
      return {
        level: 4,
        mode: 'whole_voucher',
        voucherNo,
        period,
        debitSumCents: sumDr,
        creditSumCents: sumCr,
        balanced: sumDr === sumCr,
        lines,
      };
    }

    const { periods } = getBookPeriods(bookId);
    const targetPeriods = statement === 'PL' && scope === 'ytd' ? getYtdPeriods(period, periods) : [period];
    const placeholders = targetPeriods.map(() => '?').join(',');
    const offset = Math.max(0, (Number(page) - 1) * Number(pageSize));

    const whereClauses = [`book_id = ?`, `period IN (${placeholders})`];
    const bind = [bookId, ...targetPeriods];

    if (accountCode) {
      whereClauses.push(`(account_code = ? OR account_code LIKE ?)`);
      bind.push(accountCode, `${accountCode}%`);
    }
    if (statement === 'PL') {
      whereClauses.push(`is_closing = 0`);
    }
    if (auxName) {
      whereClauses.push(`(aux_customer = ? OR aux_supplier = ? OR aux_person = ? OR aux_dept = ? OR aux_customer LIKE ? OR aux_supplier LIKE ?)`);
      bind.push(auxName, auxName, auxName, auxName, `%${auxName}%`, `%${auxName}%`);
    } else if (auxCode) {
      whereClauses.push(`voucher_no = ?`);
      bind.push(auxCode);
    }

    const whereSql = whereClauses.join(' AND ');
    const agg = realDb.prepare(`
      SELECT COUNT(*) AS cnt, COALESCE(SUM(debit_cents), 0) AS dr, COALESCE(SUM(credit_cents), 0) AS cr
      FROM journal_entries WHERE ${whereSql}
    `).get(...bind);

    const rows = realDb.prepare(`
      SELECT * FROM journal_entries WHERE ${whereSql}
      ORDER BY period ASC, voucher_date ASC, voucher_no ASC, line_no ASC
      LIMIT ? OFFSET ?
    `).all(...bind, Number(pageSize), offset);

    const cls = classifyAccount(accountCode, '', book.standard, loadCustomCoaMap(bookId));
    const detailSumCents = cls.normalDir === 'cr'
      ? normalizeCents(agg.cr - agg.dr)
      : normalizeCents(agg.dr - agg.cr);

    let running = 0;
    const rowsWithBal = rows.map((r) => {
      const delta = cls.normalDir === 'cr'
        ? normalizeCents(r.credit_cents - r.debit_cents)
        : normalizeCents(r.debit_cents - r.credit_cents);
      running = normalizeCents(running + delta);
      return { ...r, runningBalanceCents: running };
    });

    return {
      level: 4,
      mode: 'entries',
      statement,
      accountCode,
      auxName,
      total: agg.cnt,
      page: Number(page),
      pageSize: Number(pageSize),
      debitSumCents: normalizeCents(agg.dr),
      creditSumCents: normalizeCents(agg.cr),
      detailSumCents,
      rows: rowsWithBal,
    };
  }

  throw new Error(`未知穿透层级: ${level}`);
}

// ============================================================================
// 5. Operating Dashboard (6 Tabs + Trend + Aux Concentration)
// ============================================================================

export function computeDashboard(bookId, period, opts = {}) {
  const book = getBook(bookId);
  if (!book) throw new Error('账套不存在');
  const rangeMonths = Number(opts.rangeMonths || 12);
  const { periods, tbPeriods } = getBookPeriods(bookId);
  const plM = computeIncomeStatement(bookId, period, { scope: 'month' });
  const plYtd = computeIncomeStatement(bookId, period, { scope: 'ytd' });
  const bs = computeBalanceSheet(bookId, period);

  const prevP = getPreviousPeriod(period);
  const yoyP = getYoYPeriod(period);
  const prevPl = (prevP && periods.includes(prevP)) ? computeIncomeStatement(bookId, prevP, { scope: 'month' }) : null;
  const yoyPl = (yoyP && periods.includes(yoyP)) ? computeIncomeStatement(bookId, yoyP, { scope: 'month' }) : null;
  const yoyYtd = (yoyP && periods.includes(yoyP)) ? computeIncomeStatement(bookId, yoyP, { scope: 'ytd' }) : null;
  const prevBs = (prevP && tbPeriods.has(prevP)) ? computeBalanceSheet(bookId, prevP) : null;
  const yoyBs = (yoyP && tbPeriods.has(yoyP)) ? computeBalanceSheet(bookId, yoyP) : null;

  const pctChange = (cur, prev) => {
    if (prev === null || prev === undefined || prev === 0) return null;
    return Number((((cur - prev) / Math.abs(prev)) * 100).toFixed(2));
  };
  const ratioPct = (num, den) => {
    if (!den) return 0;
    return Number(((num / den) * 100).toFixed(2));
  };
  const ppChange = (curR, prevR) => {
    if (prevR === null || prevR === undefined) return null;
    return Number((curR - prevR).toFixed(2));
  };

  // Trend series across available periods
  const trendPeriods = periods.filter((p) => p <= period).slice(-rangeMonths);
  const trend = trendPeriods.map((p) => {
    const m = computeIncomeStatement(bookId, p, { scope: 'month' });
    const b = computeBalanceSheet(bookId, p);
    const getRow = (plObj, item) => plObj.rows.find((x) => x.lineItem === item)?.amountCents || 0;
    const getBs = (list, item) => list.find((x) => x.lineItem === item)?.amountCents || 0;

    const mRev = m.summary.revenueCents;
    const mCost = m.summary.costCents;
    const mGp = m.summary.grossProfitCents;
    const mNp = m.summary.netProfitCents;
    const mExp = m.summary.periodExpenseCents;

    const curAssets = ['货币资金', '交易性金融资产', '应收票据', '应收账款', '预付款项', '其他应收款', '存货', '其他流动资产']
      .reduce((s, k) => normalizeCents(s + getBs(b.assets, k)), 0);
    const inv = getBs(b.assets, '存货');
    const prepay = getBs(b.assets, '预付款项');
    const curLiabs = ['短期借款', '应付票据', '应付账款', '预收款项', '合同负债', '应付职工薪酬', '应交税费', '其他应付款', '其他流动负债']
      .reduce((s, k) => normalizeCents(s + getBs(b.liabilities, k)), 0);

    return {
      period: p,
      revenueCents: mRev,
      costCents: mCost,
      grossProfitCents: mGp,
      netProfitCents: mNp,
      expenseCents: mExp,
      sellExpCents: getRow(m, '销售费用'),
      adminExpCents: getRow(m, '管理费用'),
      rdExpCents: getRow(m, '研发费用'),
      finExpCents: getRow(m, '财务费用'),
      grossMargin: ratioPct(mGp, mRev),
      netMargin: ratioPct(mNp, mRev),
      expRate: ratioPct(mExp, mRev),
      cashCents: getBs(b.assets, '货币资金'),
      arCents: getBs(b.assets, '应收账款'),
      invCents: inv,
      prepayCents: prepay,
      otherArCents: getBs(b.assets, '其他应收款'),
      apCents: getBs(b.liabilities, '应付账款'),
      currentRatio: curLiabs > 0 ? Number((curAssets / curLiabs).toFixed(2)) : 0,
      quickRatio: curLiabs > 0 ? Number(((curAssets - inv - prepay) / curLiabs).toFixed(2)) : 0,
      debtRatio: b.totalAssetsCents > 0 ? ratioPct(b.totalLiabsCents, b.totalAssetsCents) : 0,
    };
  });

  const rev = plM.summary.revenueCents;
  const gp = plM.summary.grossProfitCents;
  const np = plM.summary.netProfitCents;
  const exp = plM.summary.periodExpenseCents;

  const grossMargin = ratioPct(gp, rev);
  const expRate = ratioPct(exp, rev);
  const debtRatio = ratioPct(bs.totalLiabsCents, bs.totalAssetsCents);

  const prevRev = prevPl?.summary.revenueCents ?? null;
  const prevNp = prevPl?.summary.netProfitCents ?? null;
  const prevGm = prevPl && prevRev ? ratioPct(prevPl.summary.grossProfitCents, prevRev) : null;
  const yoyGm = yoyPl && yoyPl.summary.revenueCents ? ratioPct(yoyPl.summary.grossProfitCents, yoyPl.summary.revenueCents) : null;
  const prevEr = prevPl && prevRev ? ratioPct(prevPl.summary.periodExpenseCents, prevRev) : null;
  const yoyEr = yoyPl && yoyPl.summary.revenueCents ? ratioPct(yoyPl.summary.periodExpenseCents, yoyPl.summary.revenueCents) : null;
  const prevDr = prevBs ? ratioPct(prevBs.totalLiabsCents, prevBs.totalAssetsCents) : null;
  const yoyDr = yoyBs ? ratioPct(yoyBs.totalLiabsCents, yoyBs.totalAssetsCents) : null;

  const cashRow = bs.assets.find((a) => a.lineItem === '货币资金');
  const arRow = bs.assets.find((a) => a.lineItem === '应收账款');

  // Strictly match v0.6.1 8-card order + sparklines
  const kpis = [
    {
      key: 'revenue',
      label: '本月营业收入',
      amountCents: rev,
      momPct: pctChange(rev, prevRev),
      yoyPct: pctChange(rev, yoyPl?.summary.revenueCents ?? null),
      sparkline: trend.map((t) => t.revenueCents),
      drill: { statement: 'PL', lineItem: '营业收入', scope: 'month' },
    },
    {
      key: 'net_profit',
      label: '本月净利润',
      amountCents: np,
      momPct: pctChange(np, prevNp),
      yoyPct: pctChange(np, yoyPl?.summary.netProfitCents ?? null),
      sparkline: trend.map((t) => t.netProfitCents),
      drill: { statement: 'PL', lineItem: '净利润', scope: 'month' },
    },
    {
      key: 'gross_margin',
      label: '本月毛利率',
      ratio: grossMargin,
      unit: '%',
      momPp: ppChange(grossMargin, prevGm),
      yoyPp: ppChange(grossMargin, yoyGm),
      sparkline: trend.map((t) => t.grossMargin),
      drill: { statement: 'PL', lineItem: '营业成本', scope: 'month' },
    },
    {
      key: 'cash',
      label: bs.mode === 'journal_movement_only' ? '货币资金(本期净变动)' : '月末货币资金',
      amountCents: cashRow?.amountCents || 0,
      momPct: prevBs ? pctChange(cashRow?.amountCents || 0, prevBs.assets.find((a) => a.lineItem === '货币资金')?.amountCents || 0) : null,
      yoyPct: yoyBs ? pctChange(cashRow?.amountCents || 0, yoyBs.assets.find((a) => a.lineItem === '货币资金')?.amountCents || 0) : null,
      sparkline: trend.map((t) => t.cashCents),
      drill: { statement: 'BS', lineItem: '货币资金' },
    },
    {
      key: 'ytd_revenue',
      label: '本年累计营业收入',
      amountCents: plYtd.summary.revenueCents,
      yoyPct: pctChange(plYtd.summary.revenueCents, yoyYtd?.summary.revenueCents ?? null),
      sparkline: trend.map((t) => t.revenueCents),
      drill: { statement: 'PL', lineItem: '营业收入', scope: 'ytd' },
    },
    {
      key: 'ytd_net_profit',
      label: '本年累计净利润',
      amountCents: plYtd.summary.netProfitCents,
      yoyPct: pctChange(plYtd.summary.netProfitCents, yoyYtd?.summary.netProfitCents ?? null),
      sparkline: trend.map((t) => t.netProfitCents),
      drill: { statement: 'PL', lineItem: '净利润', scope: 'ytd' },
    },
    {
      key: 'exp_rate',
      label: '本月期间费用率',
      ratio: expRate,
      unit: '%',
      momPp: ppChange(expRate, prevEr),
      yoyPp: ppChange(expRate, yoyEr),
      amountCents: exp,
      sparkline: trend.map((t) => t.expRate),
      drill: { statement: 'PL', lineItem: '管理费用', scope: 'month' },
    },
    {
      key: 'debt_ratio',
      label: '月末资产负债率',
      ratio: bs.mode === 'journal_movement_only' ? null : debtRatio,
      unit: '%',
      momPp: bs.mode === 'journal_movement_only' ? null : ppChange(debtRatio, prevDr),
      yoyPp: bs.mode === 'journal_movement_only' ? null : ppChange(debtRatio, yoyDr),
      amountCents: bs.totalAssetsCents,
      sparkline: trend.map((t) => t.debtRatio),
      drill: { statement: 'BS', lineItem: '短期借款' },
    },
  ];

  // Expense Donut (YTD)
  const getYtdPl = (item) => plYtd.rows.find((x) => x.lineItem === item)?.amountCents || 0;
  const expenseDonutYtd = [
    { name: '销售费用', amountCents: getYtdPl('销售费用') },
    { name: '管理费用', amountCents: getYtdPl('管理费用') },
    { name: '研发费用', amountCents: getYtdPl('研发费用') },
    { name: '财务费用', amountCents: getYtdPl('财务费用') },
  ].filter((x) => x.amountCents !== 0);

  // Admin & Selling sub-account details YTD
  const adminExpDetailsYtd = (plYtd.rows.find((x) => x.lineItem === '管理费用')?.details || [])
    .map((d) => ({ accountCode: d.accountCode, name: d.accountName, amountCents: d.amountCents }))
    .sort((a, b) => Math.abs(b.amountCents) - Math.abs(a.amountCents));
  const sellExpDetailsYtd = (plYtd.rows.find((x) => x.lineItem === '销售费用')?.details || [])
    .map((d) => ({ accountCode: d.accountCode, name: d.accountName, amountCents: d.amountCents }))
    .sort((a, b) => Math.abs(b.amountCents) - Math.abs(a.amountCents));

  // Major Assets & Liab+Equity horizontal bars
  const majorAssetsBar = bs.assets
    .filter((a) => a.amountCents > 0)
    .sort((a, b) => b.amountCents - a.amountCents)
    .slice(0, 6)
    .map((a) => ({ name: a.lineItem, amountCents: a.amountCents }));

  const majorLiabEqBar = [
    { name: '所有者权益合计', amountCents: bs.totalEquityCents },
    ...bs.liabilities.filter((l) => l.amountCents !== 0).sort((a, b) => b.amountCents - a.amountCents).slice(0, 5)
      .map((l) => ({ name: l.lineItem, amountCents: l.amountCents })),
  ];

  // Real Aux Top 10 concentration from aux_balances
  const arAux = realDb.prepare(`
    SELECT aux_code, aux_name, end_dr, end_cr
    FROM aux_balances
    WHERE book_id = ? AND period = ? AND account_code LIKE '1122%'
    ORDER BY (end_dr - end_cr) DESC
  `).all(bookId, period);
  const apAux = realDb.prepare(`
    SELECT aux_code, aux_name, end_dr, end_cr
    FROM aux_balances
    WHERE book_id = ? AND period = ? AND account_code LIKE '2202%'
    ORDER BY (end_cr - end_dr) DESC
  `).all(bookId, period);
  const deptAux = realDb.prepare(`
    SELECT aux_dim, aux_code, aux_name, SUM(period_dr) AS dr, SUM(period_cr) AS cr
    FROM aux_balances
    WHERE book_id = ? AND period = ? AND aux_dim IN ('部门', '项目', '客户')
    GROUP BY aux_dim, aux_code, aux_name
    ORDER BY ABS(SUM(period_cr - period_dr)) DESC
    LIMIT 30
  `).all(bookId, period);

  const arTop10 = arAux.slice(0, 10).map((r) => ({
    auxCode: r.aux_code, auxName: r.aux_name, balanceCents: normalizeCents(r.end_dr - r.end_cr),
  }));
  const apTop10 = apAux.slice(0, 10).map((r) => ({
    auxCode: r.aux_code, auxName: r.aux_name, balanceCents: normalizeCents(r.end_cr - r.end_dr),
  }));
  const arAuxTotalCents = arAux.reduce((s, r) => normalizeCents(s + (r.end_dr - r.end_cr)), 0);
  const apAuxTotalCents = apAux.reduce((s, r) => normalizeCents(s + (r.end_cr - r.end_dr)), 0);

  // Embedded alert brief
  const rawAlerts = realDb.prepare(`
    SELECT rule_code, category, perspective, severity, status, summary, amount_cents
    FROM alert_states WHERE book_id = ? AND period = ? AND status IN ('open', 'review')
    ORDER BY CASE severity WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, id ASC
  `).all(bookId, period);
  const alertBrief = {
    high: rawAlerts.filter((a) => a.severity === 'high').length,
    medium: rawAlerts.filter((a) => a.severity === 'medium').length,
    low: rawAlerts.filter((a) => a.severity === 'low').length,
    perspectives: {
      '核算': rawAlerts.filter((a) => a.perspective === '核算').length,
      '分析': rawAlerts.filter((a) => a.perspective === '分析').length,
      '税务': rawAlerts.filter((a) => a.perspective === '税务').length,
      '内控': rawAlerts.filter((a) => a.perspective === '内控').length,
    },
    topItems: rawAlerts.slice(0, 3),
  };

  const notes = realDb.prepare(`
    SELECT * FROM notes_and_feedback
    WHERE kind = 'note' AND (book_id = ? OR book_id = 0)
    ORDER BY id DESC LIMIT 50
  `).all(bookId);

  const lastTrend = trend[trend.length - 1] || {};
  const prevTrend = trend[trend.length - 2] || {};
  const cashKpis = [
    { key: 'cash', label: '月末货币资金', amountCents: cashRow?.amountCents || 0, momPct: pctChange(cashRow?.amountCents || 0, prevTrend.cashCents ?? null) },
    { key: 'ar', label: '月末应收账款', amountCents: arRow?.amountCents || 0, momPct: pctChange(arRow?.amountCents || 0, prevTrend.arCents ?? null) },
    { key: 'ap', label: '月末应付账款', amountCents: lastTrend.apCents || 0, momPct: pctChange(lastTrend.apCents || 0, prevTrend.apCents ?? null) },
    { key: 'current_ratio', label: '流动比率', ratio: lastTrend.currentRatio || 0, unit: '倍', momPct: ppChange(lastTrend.currentRatio || 0, prevTrend.currentRatio ?? null) },
  ];

  return {
    bookId: book.id,
    bookName: book.name,
    standard: book.standard,
    dataOrigin: book.data_origin || 'real',
    period,
    bsMode: bs.mode,
    plMode: plM.dataSourceMode,
    kpis,
    cashKpis,
    trend,
    expenseDonutYtd,
    adminExpDetailsYtd,
    sellExpDetailsYtd,
    majorAssetsBar,
    majorLiabEqBar,
    plMonth: plM,
    plYtd,
    bs,
    arTop5: arTop10.slice(0, 5),
    arTop10,
    arAuxTotalCents,
    arAuxCount: arAux.length,
    apTop5: apTop10.slice(0, 5),
    apTop10,
    apAuxTotalCents,
    apAuxCount: apAux.length,
    alertBrief,
    deptAux,
    notes,
  };
}

// ============================================================================
// 5B. Operating by Auxiliary Dimension (部门与项目 — 按辅助核算看经营)
// ============================================================================

export function computeAuxOperating(bookId, period, opts = {}) {
  const book = getBook(bookId);
  if (!book) throw new Error('账套不存在');
  const dim = opts.dim || '客户';
  const scope = opts.scope === 'month' ? 'month' : 'ytd';
  const selectedItem = opts.selectedItem || '';
  const { periods } = getBookPeriods(bookId);
  const targetPeriods = scope === 'ytd' ? getYtdPeriods(period, periods) : [period];
  const ph = targetPeriods.map(() => '?').join(',');

  const dimCol = dim === '供应商' ? 'aux_supplier' : (dim === '人员' ? 'aux_person' : (dim === '部门' ? 'aux_dept' : 'aux_customer'));
  const customMap = loadCustomCoaMap(bookId);

  const jeRows = realDb.prepare(`
    SELECT period, account_code, account_name, debit_cents, credit_cents, ${dimCol} AS dim_val
    FROM journal_entries
    WHERE book_id = ? AND period IN (${ph}) AND is_closing = 0
  `).all(bookId, ...targetPeriods);

  const map = new Map();
  const ensureBucket = (name) => {
    if (!map.has(name)) {
      map.set(name, { name, rev: 0, cost: 0, exp: 0 });
    }
    return map.get(name);
  };

  for (const r of jeRows) {
    if (!isPnLAccount(r.account_code, r.account_name, book.standard)) continue;
    const cls = classifyAccount(r.account_code, r.account_name, book.standard, customMap);
    const key = r.dim_val ? r.dim_val : `(未挂“${dim}”)`;
    const b = ensureBucket(key);
    const netCr = normalizeCents(r.credit_cents - r.debit_cents);
    const netDr = normalizeCents(r.debit_cents - r.credit_cents);
    if (cls.lineItem === '营业收入') b.rev = normalizeCents(b.rev + netCr);
    else if (cls.lineItem === '营业成本') b.cost = normalizeCents(b.cost + netDr);
    else if (['销售费用', '管理费用', '研发费用', '财务费用', '税金及附加'].includes(cls.lineItem)) {
      b.exp = normalizeCents(b.exp + netDr);
    }
  }

  const rows = [...map.values()].map((b) => {
    const gp = normalizeCents(b.rev - b.cost);
    const gm = b.rev ? Number(((gp / b.rev) * 100).toFixed(1)) : 0;
    const profit = normalizeCents(gp - b.exp);
    return {
      name: b.name,
      revenueCents: b.rev,
      costCents: b.cost,
      grossProfitCents: gp,
      grossMargin: gm,
      expenseCents: b.exp,
      contribProfitCents: profit,
    };
  }).sort((a, b) => b.revenueCents - a.revenueCents || b.contribProfitCents - a.contribProfitCents);

  const totalRev = rows.reduce((s, r) => normalizeCents(s + r.revenueCents), 0);
  const totalCost = rows.reduce((s, r) => normalizeCents(s + r.costCents), 0);
  const totalGp = normalizeCents(totalRev - totalCost);
  const totalExp = rows.reduce((s, r) => normalizeCents(s + r.expenseCents), 0);
  const totalContrib = normalizeCents(totalGp - totalExp);

  // Trend for selectedItem (or top named item)
  const targetName = selectedItem || (rows.find((r) => !r.name.startsWith('(未挂'))?.name || rows[0]?.name || '');
  const trendPeriods = periods.filter((p) => p <= period).slice(-12);
  const itemTrend = trendPeriods.map((p) => {
    const pJe = realDb.prepare(`
      SELECT account_code, account_name, debit_cents, credit_cents, ${dimCol} AS dim_val
      FROM journal_entries WHERE book_id = ? AND period = ? AND is_closing = 0
    `).all(bookId, p);
    let rev = 0, cost = 0, exp = 0;
    for (const r of pJe) {
      const k = r.dim_val || `(未挂“${dim}”)`;
      if (k !== targetName || !isPnLAccount(r.account_code, r.account_name, book.standard)) continue;
      const cls = classifyAccount(r.account_code, r.account_name, book.standard, customMap);
      if (cls.lineItem === '营业收入') rev += r.credit_cents - r.debit_cents;
      else if (cls.lineItem === '营业成本') cost += r.debit_cents - r.credit_cents;
      else if (['销售费用', '管理费用', '研发费用', '财务费用', '税金及附加'].includes(cls.lineItem)) exp += r.debit_cents - r.credit_cents;
    }
    return { period: p, revenueCents: normalizeCents(rev), contribProfitCents: normalizeCents(rev - cost - exp) };
  });

  return {
    dim, scope, period, selectedItem: targetName,
    rows,
    totals: {
      revenueCents: totalRev, costCents: totalCost, grossProfitCents: totalGp,
      grossMargin: totalRev ? Number(((totalGp / totalRev) * 100).toFixed(1)) : 0,
      expenseCents: totalExp, contribProfitCents: totalContrib,
    },
    itemTrend,
  };
}

// ============================================================================
// 6. Group Query, Intercompany Reconciliation & Consolidation (6 Tabs + 6 Hints)
// ============================================================================

export function getAuthorizedBookIds(user) {
  if (!user) return [];
  if (user.role === 'owner' || user.role === 'analyst') {
    return realDb.prepare('SELECT id FROM books ORDER BY id ASC').all().map((r) => r.id);
  }
  return realDb.prepare('SELECT book_id FROM user_book_scopes WHERE emp_id = ?').all(user.emp_id).map((r) => r.book_id);
}

export function computeConsolidation(period, opts = {}) {
  const mode = opts.mode === 'delta' ? 'delta' : 'cumulative';
  const reclassEnabled = opts.reclassEnabled !== undefined ? !!opts.reclassEnabled : true;
  const entities = realDb.prepare(`
    SELECT ce.*, b.name AS book_name, b.code AS book_code, b.standard
    FROM consol_entities ce
    JOIN books b ON b.id = ce.book_id
    WHERE ce.included = 1
    ORDER BY ce.entity_type = 'parent' DESC, b.id ASC
  `).all();

  const bookOutputs = [];
  const rawBsSum = new Map();
  const rawPlSum = new Map();
  const elimBs = new Map();
  const elimPl = new Map();

  for (const ent of entities) {
    const { periods, tbPeriods, jePeriods } = getBookPeriods(ent.book_id);
    if (!periods.includes(period)) continue;
    const bs = tbPeriods.has(period) ? computeBalanceSheet(ent.book_id, period, { reclassEnabled }) : null;
    const pl = (jePeriods.has(period) || tbPeriods.has(period)) ? computeIncomeStatement(ent.book_id, period, { scope: 'month' }) : null;
    const plYtd = (jePeriods.has(period) || tbPeriods.has(period)) ? computeIncomeStatement(ent.book_id, period, { scope: 'ytd' }) : null;

    if (bs) {
      for (const r of [...bs.assets, ...bs.liabilities, ...bs.equity]) {
        rawBsSum.set(r.lineItem, normalizeCents((rawBsSum.get(r.lineItem) || 0) + r.amountCents));
      }
    }
    if (pl) {
      for (const r of pl.rows) {
        rawPlSum.set(r.lineItem, normalizeCents((rawPlSum.get(r.lineItem) || 0) + r.amountCents));
      }
    }
    bookOutputs.push({
      bookId: ent.book_id,
      bookCode: ent.book_code,
      bookName: ent.book_name,
      entityType: ent.entity_type,
      shareRatioBps: ent.share_ratio_bps,
      bs,
      pl,
      plYtd,
    });
  }

  // Minority interest auto calculation for subsidiaries (< 10000 bps)
  let autoMinorityEquityCents = 0;
  let autoMinorityPnLCents = 0;
  let autoYtdMinorityPnLCents = 0;
  for (const bo of bookOutputs) {
    const minorityBps = Math.max(0, 10000 - Number(bo.shareRatioBps || 10000));
    if (minorityBps === 0) continue;
    if (bo.bs) {
      autoMinorityEquityCents = normalizeCents(
        autoMinorityEquityCents + Math.round((bo.bs.totalEquityCents * minorityBps) / 10000)
      );
    }
    if (bo.pl) {
      autoMinorityPnLCents = normalizeCents(
        autoMinorityPnLCents + Math.round((bo.pl.summary.netProfitCents * minorityBps) / 10000)
      );
    }
    if (bo.plYtd) {
      autoYtdMinorityPnLCents = normalizeCents(
        autoYtdMinorityPnLCents + Math.round((bo.plYtd.summary.netProfitCents * minorityBps) / 10000)
      );
    }
  }

  // Apply elimination entries (cumulative for <= period OR delta sum for <= period)
  const allElims = realDb.prepare(`
    SELECT * FROM consol_elims WHERE period <= ? ORDER BY period ASC, id ASC
  `).all(period);

  // Filter elims by mode or merge appropriately:
  // If cumulative elims exist for `period`, use them (+ prior carry_to_opening);
  // If delta elims exist, sum them up to `period` so both modes produce consistent balance!
  const effectiveElims = allElims.filter((e) => {
    if (mode === 'cumulative') {
      return (e.mode === 'cumulative' && e.period === period) || (e.carry_to_opening === 1 && e.period < period) || (e.mode === 'delta' && e.period <= period);
    }
    return (e.mode === 'delta' && e.period <= period) || (e.mode === 'cumulative' && e.period === period);
  });

  // Deduplicate if both delta and cumulative representations exist: prefer exact mode rows when a voucher exists in both
  const hasModeRows = effectiveElims.some((e) => e.mode === mode);
  const chosenElims = hasModeRows
    ? effectiveElims.filter((e) => e.mode === mode || e.carry_to_opening === 1 || !effectiveElims.some((x) => x.mode === mode && x.voucher_no === e.voucher_no && x.line_item === e.line_item))
    : effectiveElims;

  const customMap = new Map();
  let explicitMinorityEq = null;
  let explicitMinorityPl = null;

  for (const el of chosenElims) {
    const p4 = String(el.account_code || '').slice(0, 4);
    const cls = classifyAccount(el.account_code || '0000', el.line_item, 'CAS', customMap);
    const itemName = el.line_item || cls.lineItem;

    if (BS_ASSET_ITEMS.includes(itemName)) {
      const delta = normalizeCents(el.debit_cents - el.credit_cents);
      elimBs.set(itemName, normalizeCents((elimBs.get(itemName) || 0) + delta));
    } else if (BS_LIAB_ITEMS.includes(itemName) || BS_EQUITY_ITEMS.includes(itemName)) {
      const delta = normalizeCents(el.credit_cents - el.debit_cents);
      elimBs.set(itemName, normalizeCents((elimBs.get(itemName) || 0) + delta));
      if (itemName === '少数股东权益' || p4 === '4999' || p4 === '3999') {
        explicitMinorityEq = normalizeCents((explicitMinorityEq || 0) + delta);
      }
    } else {
      const isRev = ['营业收入', '其他收益', '投资收益', '营业外收入'].includes(itemName);
      const delta = isRev
        ? normalizeCents(el.credit_cents - el.debit_cents)
        : normalizeCents(el.debit_cents - el.credit_cents);
      elimPl.set(itemName, normalizeCents((elimPl.get(itemName) || 0) + delta));
      if (itemName === '少数股东损益' || p4 === '6999' || p4 === '5999') {
        explicitMinorityPl = normalizeCents((explicitMinorityPl || 0) + normalizeCents(el.credit_cents - el.debit_cents));
      }
    }
  }

  // Note: If consolidation entries explicitly include investment/equity elim adjusting 少数股东权益, use it;
  // otherwise move minority share out of 归母权益 (未分配利润/资本公积/实收资本 proportional) into 少数股东权益
  // while keeping Total Equity intact unless minority equity entry was already booked.
  const consolBsItems = [];
  const rawTotalAssets = BS_ASSET_ITEMS.reduce((s, k) => normalizeCents(s + (rawBsSum.get(k) || 0)), 0);
  const rawTotalLiabs = BS_LIAB_ITEMS.reduce((s, k) => normalizeCents(s + (rawBsSum.get(k) || 0)), 0);
  const rawTotalEquity = BS_EQUITY_ITEMS.reduce((s, k) => normalizeCents(s + (rawBsSum.get(k) || 0)), 0);

  const bsRows = [];
  for (const k of [...BS_ASSET_ITEMS, ...BS_LIAB_ITEMS, ...BS_EQUITY_ITEMS]) {
    const raw = normalizeCents(rawBsSum.get(k) || 0);
    let elim = normalizeCents(elimBs.get(k) || 0);
    let finalAmt = normalizeCents(raw + elim);
    if (k === '少数股东权益' && explicitMinorityEq === null && autoMinorityEquityCents !== 0) {
      finalAmt = autoMinorityEquityCents;
    }
    bsRows.push({
      section: BS_ASSET_ITEMS.includes(k) ? '资产' : (BS_LIAB_ITEMS.includes(k) ? '负债' : '所有者权益'),
      lineItem: k,
      rawSumCents: raw,
      elimCents: elim,
      consolCents: finalAmt,
    });
  }

  // Ensure minority equity reallocates cleanly from parent equity if not explicitly eliminated
  if (explicitMinorityEq === null && autoMinorityEquityCents !== 0) {
    const reRow = bsRows.find((r) => r.lineItem === '未分配利润');
    if (reRow) {
      reRow.elimCents = normalizeCents(reRow.elimCents - autoMinorityEquityCents);
      reRow.consolCents = normalizeCents(reRow.rawSumCents + reRow.elimCents);
    }
    const meRow = bsRows.find((r) => r.lineItem === '少数股东权益');
    if (meRow) {
      meRow.elimCents = autoMinorityEquityCents;
      meRow.consolCents = autoMinorityEquityCents;
    }
  }

  const consolTotalAssets = bsRows.filter((r) => r.section === '资产').reduce((s, r) => normalizeCents(s + r.consolCents), 0);
  const consolTotalLiabs = bsRows.filter((r) => r.section === '负债').reduce((s, r) => normalizeCents(s + r.consolCents), 0);
  const consolTotalEquity = bsRows.filter((r) => r.section === '所有者权益').reduce((s, r) => normalizeCents(s + r.consolCents), 0);
  const minorityEquityCents = bsRows.find((r) => r.lineItem === '少数股东权益')?.consolCents || 0;
  const parentEquityCents = normalizeCents(consolTotalEquity - minorityEquityCents);

  // P&L Consolidation
  const plRaw = (k) => normalizeCents(rawPlSum.get(k) || 0);
  const plEl = (k) => normalizeCents(elimPl.get(k) || 0);
  const cRev = normalizeCents(plRaw('营业收入') + plEl('营业收入'));
  const cCost = normalizeCents(plRaw('营业成本') + plEl('营业成本'));
  const cTax = normalizeCents(plRaw('税金及附加') + plEl('税金及附加'));
  const cSell = normalizeCents(plRaw('销售费用') + plEl('销售费用'));
  const cAdmin = normalizeCents(plRaw('管理费用') + plEl('管理费用'));
  const cRd = normalizeCents(plRaw('研发费用') + plEl('研发费用'));
  const cFin = normalizeCents(plRaw('财务费用') + plEl('财务费用'));
  const cOther = normalizeCents(plRaw('其他收益') + plEl('其他收益'));
  const cInv = normalizeCents(plRaw('投资收益') + plEl('投资收益'));
  const cOp = normalizeCents(cRev - cCost - cTax - cSell - cAdmin - cRd - cFin + cOther + cInv + plRaw('公允价值变动收益') + plRaw('资产处置收益') - plRaw('信用减值损失') - plRaw('资产减值损失'));
  const cTp = normalizeCents(cOp + plRaw('营业外收入') - plRaw('营业外支出'));
  const cNp = normalizeCents(cTp - plRaw('所得税费用'));
  const minorityPnLCents = explicitMinorityPl !== null ? explicitMinorityPl : autoMinorityPnLCents;
  const parentPnLCents = normalizeCents(cNp - minorityPnLCents);

  // Intercompany Reconciliation (内部往来对账表)
  const icPairs = realDb.prepare(`
    SELECT ic.*, b1.name AS entity_name, b2.name AS cp_name
    FROM ic_counterparties ic
    JOIN books b1 ON b1.id = ic.entity_book_id
    JOIN books b2 ON b2.id = ic.counterparty_book_id
  `).all();

  const icReconcile = [];
  for (const ic of icPairs) {
    const auxRows = realDb.prepare(`
      SELECT account_code, SUM(end_dr) AS edr, SUM(end_cr) AS ecr
      FROM aux_balances
      WHERE book_id = ? AND period = ? AND aux_name = ?
      GROUP BY account_code
    `).all(ic.entity_book_id, period, ic.aux_name);
    for (const ar of auxRows) {
      icReconcile.push({
        entityBookId: ic.entity_book_id,
        entityName: ic.entity_name,
        counterpartyBookId: ic.counterparty_book_id,
        counterpartyName: ic.cp_name,
        accountCode: ar.account_code,
        auxName: ic.aux_name,
        endDrCents: normalizeCents(ar.edr),
        endCrCents: normalizeCents(ar.ecr),
      });
    }
  }

  // 6 Consolidation Health Hints
  const healthHints = [];
  for (const r of bsRows) {
    if (r.elimCents !== 0 && ((r.rawSumCents > 0 && r.consolCents < 0) || (r.rawSumCents < 0 && r.consolCents > 0))) {
      healthHints.push({
        code: 'OVER_ELIM_NEGATIVE',
        severity: 'high',
        title: `合并项目【${r.lineItem}】抵销后反向变负`,
        detail: `未抵销 ${r.rawSumCents / 100}，抵销调整 ${r.elimCents / 100}，合并后 ${r.consolCents / 100}`,
      });
    }
  }
  const parentBo = bookOutputs.find((b) => b.entityType === 'parent');
  const parentPaidIn = parentBo?.bs?.equity.find((e) => e.lineItem === '实收资本')?.amountCents || 0;
  const consolPaidIn = bsRows.find((r) => r.lineItem === '实收资本')?.consolCents || 0;
  if (parentBo && consolPaidIn !== parentPaidIn) {
    healthHints.push({
      code: 'PAID_IN_MISMATCH',
      severity: 'medium',
      title: '合并实收资本与母公司不一致',
      detail: `合并实收资本 ${(consolPaidIn / 100).toFixed(2)} 元，母公司 ${(parentPaidIn / 100).toFixed(2)} 元，请检查长投/实收资本权益抵销`,
    });
  }
  if (autoMinorityEquityCents !== 0 && explicitMinorityEq === null) {
    healthHints.push({
      code: 'MINORITY_AUTO_COMPUTED',
      severity: 'info',
      title: '少数股东权益按持股比例自动分摊',
      detail: `按子公司少数股权比例测算少数股东权益 ${(autoMinorityEquityCents / 100).toFixed(2)} 元，少数股东损益 ${(autoMinorityPnLCents / 100).toFixed(2)} 元（可通过 4999/6999 抵销分录覆盖）`,
    });
  }
  if (icReconcile.length > 0) {
    // Check paired entities
    const arIc = icReconcile.filter((x) => x.accountCode.startsWith('1122') || x.accountCode.startsWith('1221'));
    const apIc = icReconcile.filter((x) => x.accountCode.startsWith('2202') || x.accountCode.startsWith('2241'));
    const sumArIc = arIc.reduce((s, x) => s + x.endDrCents, 0);
    const sumApIc = apIc.reduce((s, x) => s + x.endCrCents, 0);
    if (sumArIc !== sumApIc) {
      healthHints.push({
        code: 'IC_DIFF',
        severity: 'high',
        title: '集团内部往来挂账存在差额',
        detail: `内部应收合计 ${(sumArIc / 100).toFixed(2)} 元，内部应付合计 ${(sumApIc / 100).toFixed(2)} 元，差额 ${((sumArIc - sumApIc) / 100).toFixed(2)} 元`,
      });
    }
  }
  if (chosenElims.length === 0 && bookOutputs.length > 1) {
    healthHints.push({
      code: 'IC_REMAIN',
      severity: 'medium',
      title: '当期尚未录入任何合并抵销分录',
      detail: '当前合并报表仅按多主体简单相加及持股比例计算少数股权，如存在内部交易请录入抵销分录',
    });
  }
  if (consolTotalAssets !== normalizeCents(consolTotalLiabs + consolTotalEquity)) {
    healthHints.push({
      code: 'CONSOL_UNBALANCED',
      severity: 'high',
      title: '合并资产负债表未平衡',
      detail: `资产(${consolTotalAssets / 100}) ≠ 负债(${consolTotalLiabs / 100}) + 权益(${consolTotalEquity / 100})，请检查抵销分录借贷是否相等`,
    });
  }

  return {
    period,
    mode,
    reclassEnabled,
    entityCount: bookOutputs.length,
    entities: bookOutputs.map((bo) => ({
      bookId: bo.bookId,
      bookCode: bo.bookCode,
      bookName: bo.bookName,
      entityType: bo.entityType,
      shareRatioBps: bo.shareRatioBps,
      totalAssetsCents: bo.bs?.totalAssetsCents ?? null,
      totalLiabsCents: bo.bs?.totalLiabsCents ?? null,
      totalEquityCents: bo.bs?.totalEquityCents ?? null,
      revenueCents: bo.pl?.summary.revenueCents ?? 0,
      netProfitCents: bo.pl?.summary.netProfitCents ?? 0,
      ytdRevenueCents: bo.plYtd?.summary.revenueCents ?? 0,
      ytdNetProfitCents: bo.plYtd?.summary.netProfitCents ?? 0,
    })),
    rawSummary: {
      totalAssetsCents: rawTotalAssets,
      totalLiabsCents: rawTotalLiabs,
      totalEquityCents: rawTotalEquity,
      revenueCents: plRaw('营业收入'),
      netProfitCents: normalizeCents(
        plRaw('营业收入') - plRaw('营业成本') - plRaw('税金及附加') - plRaw('销售费用') - plRaw('管理费用') - plRaw('研发费用') - plRaw('财务费用') + plRaw('其他收益') + plRaw('投资收益') - plRaw('信用减值损失') - plRaw('资产减值损失') + plRaw('营业外收入') - plRaw('营业外支出') - plRaw('所得税费用')
      ),
    },
    consolSummary: {
      totalAssetsCents: consolTotalAssets,
      totalLiabsCents: consolTotalLiabs,
      totalEquityCents: consolTotalEquity,
      parentEquityCents,
      minorityEquityCents,
      balanced: consolTotalAssets === normalizeCents(consolTotalLiabs + consolTotalEquity),
      diffCents: normalizeCents(consolTotalAssets - consolTotalLiabs - consolTotalEquity),
      revenueCents: cRev,
      costCents: cCost,
      opProfitCents: cOp,
      totalProfitCents: cTp,
      netProfitCents: cNp,
      parentNetProfitCents: parentPnLCents,
      minorityPnLCents,
      ytdMinorityPnLCents: explicitMinorityPl !== null ? explicitMinorityPl : autoYtdMinorityPnLCents,
    },
    bsRows,
    elims: chosenElims,
    icReconcile,
    healthHints,
  };
}

export function computeGroupParallelStatements(period, statementType = 'BS') {
  const entities = realDb.prepare(`
    SELECT ce.*, b.name AS book_name, b.code AS book_code, b.data_origin
    FROM consol_entities ce JOIN books b ON b.id = ce.book_id
    WHERE ce.included = 1
    ORDER BY ce.entity_type = 'parent' DESC, b.id ASC
  `).all();

  const cols = [];
  for (const ent of entities) {
    const { periods, tbPeriods, jePeriods } = getBookPeriods(ent.book_id);
    if (!periods.includes(period)) continue;
    if (statementType === 'BS') {
      if (!tbPeriods.has(period)) continue;
      const bs = computeBalanceSheet(ent.book_id, period);
      cols.push({
        bookId: ent.book_id, bookName: ent.book_name, dataOrigin: ent.data_origin,
        map: new Map([...bs.assets, ...bs.liabilities, ...bs.equity].map((r) => [r.lineItem, r.amountCents])),
      });
    } else {
      if (!jePeriods.has(period) && !tbPeriods.has(period)) continue;
      const pl = computeIncomeStatement(ent.book_id, period, { scope: 'month' });
      cols.push({
        bookId: ent.book_id, bookName: ent.book_name, dataOrigin: ent.data_origin,
        map: new Map(pl.rows.map((r) => [r.lineItem, r.amountCents])),
      });
    }
  }

  const lineItems = statementType === 'BS'
    ? [...BS_ASSET_ITEMS, ...BS_LIAB_ITEMS, ...BS_EQUITY_ITEMS]
    : PL_ITEMS.map((x) => x.name);

  const rows = lineItems.map((item) => {
    const values = cols.map((c) => normalizeCents(c.map.get(item) || 0));
    const sum = values.reduce((a, b) => normalizeCents(a + b), 0);
    return { lineItem: item, values, sumCents: sum };
  }).filter((r) => r.sumCents !== 0 || r.values.some((v) => v !== 0));

  return {
    period,
    statementType,
    entities: cols.map((c) => ({ bookId: c.bookId, bookName: c.bookName, dataOrigin: c.dataOrigin })),
    rows,
  };
}

export function computeUnifiedCoa(period) {
  const rows = realDb.prepare(`
    SELECT tb.account_code, MAX(tb.account_name) AS account_name, COUNT(DISTINCT tb.book_id) AS book_cnt,
           SUM(tb.end_dr - tb.end_cr) AS net_cents
    FROM trial_balances tb
    WHERE tb.period = ?
    GROUP BY tb.account_code
    ORDER BY tb.account_code ASC
  `).all(period);

  return rows.map((r) => {
    const cls = classifyAccount(r.account_code, r.account_name, 'CAS');
    return {
      accountCode: r.account_code,
      accountName: r.account_name,
      bookCount: r.book_cnt,
      statement: cls.statement,
      lineItem: cls.lineItem,
      normalDir: cls.normalDir,
      netCents: normalizeCents(r.net_cents),
    };
  });
}
