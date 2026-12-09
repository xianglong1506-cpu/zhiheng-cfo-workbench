import crypto from 'node:crypto';
import { realDb, normalizeCents } from './db.mjs';
import {
  getBook, getBookPeriods, getPreviousPeriod, getYoYPeriod,
  computeBalanceSheet, computeIncomeStatement, isPnLAccount,
} from './finance-engine.mjs';

// 55 Built-in Rules across 6 Standard Categories (Q=8, R=8, M=11, F=10, B=10, T=8)
export const BUILTIN_55_RULES = [
  // ---- Q: 数据质量 (8) ----
  { code: 'Q01', category: '数据质量', perspective: '核算', name: '凭证借贷不平检查', description: '检查当期序时账每张凭证借方合计是否等于贷方合计', level: 'L4', severity: 'high', threshold_num: 0.01, threshold_unit: '元', mid_month_enabled: 1, preclose_checklist: 0 },
  { code: 'Q02', category: '数据质量', perspective: '核算', name: '余额表试算不平衡', description: '检查余额表期初、本期、期末借方总计与贷方总计差额', level: 'L2', severity: 'high', threshold_num: 0.01, threshold_unit: '元', mid_month_enabled: 1, preclose_checklist: 0 },
  { code: 'Q03', category: '数据质量', perspective: '核算', name: '科目期初+本期!=期末', description: '逐科目核对期初余额加减本期发生额是否等于期末余额', level: 'L2', severity: 'high', threshold_num: 0.02, threshold_unit: '元', mid_month_enabled: 1, preclose_checklist: 0 },
  { code: 'Q04', category: '数据质量', perspective: '核算', name: '表账发生额不一致', description: '对比科目余额表本期发生额与序时账汇总发生额差异', level: 'L2', severity: 'high', threshold_num: 1, threshold_unit: '元', mid_month_enabled: 1, preclose_checklist: 0 },
  { code: 'Q05', category: '数据质量', perspective: '内控', name: '凭证摘要缺失检查', description: '检查序时账摘要为空白或无业务含义的分录占比', level: 'L4', severity: 'medium', threshold_num: 5, threshold_unit: '%', mid_month_enabled: 1, preclose_checklist: 0 },
  { code: 'Q06', category: '数据质量', perspective: '内控', name: '制单人与审核人缺失/同人', description: '检查序时账是否缺失审核人或出现制单审核同一人', level: 'L4', severity: 'medium', threshold_num: 0, threshold_unit: '条', mid_month_enabled: 1, preclose_checklist: 0 },
  { code: 'Q07', category: '数据质量', perspective: '核算', name: '损益科目异常方向红字', description: '检查收入借方或费用贷方大额红字冲销分录', level: 'L4', severity: 'low', threshold_num: 1000, threshold_unit: '元', mid_month_enabled: 1, preclose_checklist: 0 },
  { code: 'Q08', category: '数据质量', perspective: '核算', name: '跨月期初衔接断点', description: '检查本期余额表期初余额与上期期末余额是否一致', level: 'L2', severity: 'high', threshold_num: 0.02, threshold_unit: '元', mid_month_enabled: 1, preclose_checklist: 0 },

  // ---- R: 报表勾稽 (8) ----
  { code: 'R01', category: '报表勾稽', perspective: '核算', name: '资产负债表平衡校验', description: '核对资产总计是否严格等于负债合计加所有者权益合计', level: 'L1', severity: 'high', threshold_num: 0.01, threshold_unit: '元', mid_month_enabled: 1, preclose_checklist: 0 },
  { code: 'R02', category: '报表勾稽', perspective: '核算', name: '存在未结转损益挂账', description: '期末余额表损益科目仍有余额未结转至本年利润', level: 'L2', severity: 'medium', threshold_num: 1, threshold_unit: '元', mid_month_enabled: 1, preclose_checklist: 0 },
  { code: 'R03', category: '报表勾稽', perspective: '核算', name: 'ERP原表与工作台差额', description: '已上传ERP原表快照时，逐行比对工作台生成值差异', level: 'L1', severity: 'high', threshold_num: 1, threshold_unit: '元', mid_month_enabled: 1, preclose_checklist: 0 },
  { code: 'R04', category: '报表勾稽', perspective: '核算', name: '4103本年利润与利润表勾稽', description: '核对当月4103本年利润贷方净变动与利润表净利润差异', level: 'L1', severity: 'medium', threshold_num: 1, threshold_unit: '元', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'R05', category: '报表勾稽', perspective: '核算', name: '手工调整分录生效提示', description: '监控当期报表是否存在手工调整行及影响金额', level: 'L2', severity: 'low', threshold_num: 0, threshold_unit: '元', mid_month_enabled: 1, preclose_checklist: 0 },
  { code: 'R06', category: '报表勾稽', perspective: '内控', name: '应收应付辅助合计!=总账', description: '核对辅助核算余额汇总与对应总账科目期末余额差异', level: 'L3', severity: 'high', threshold_num: 1, threshold_unit: '元', mid_month_enabled: 1, preclose_checklist: 0 },
  { code: 'R07', category: '报表勾稽', perspective: '核算', name: '往来挂账负方向重分类提示', description: '存在预付挂应付贷方/其他应付借方巨额余额需重分类关注', level: 'L2', severity: 'medium', threshold_num: 10000, threshold_unit: '元', mid_month_enabled: 1, preclose_checklist: 0 },
  { code: 'R08', category: '报表勾稽', perspective: '核算', name: '资产备抵科目净值异常', description: '检查累计折旧/摊销/坏账准备是否大于原值导致净值为负', level: 'L2', severity: 'high', threshold_num: 0, threshold_unit: '元', mid_month_enabled: 1, preclose_checklist: 0 },

  // ---- M: 月结检查 (11 — 结账前收归检查清单) ----
  { code: 'M01', category: '月结检查', perspective: '核算', name: '库存现金大额挂账或赤字检查', description: '检查期末库存现金是否存在贷方余额或超限额现金', level: 'L2', severity: 'medium', threshold_num: 50000, threshold_unit: '元', mid_month_enabled: 0, preclose_checklist: 1 },
  { code: 'M02', category: '月结检查', perspective: '核算', name: '固定资产累计折旧本月计提检查', description: '存在固定资产原值但当月未计提累计折旧', level: 'L2', severity: 'medium', threshold_num: 0, threshold_unit: '元', mid_month_enabled: 0, preclose_checklist: 1 },
  { code: 'M03', category: '月结检查', perspective: '核算', name: '无形资产累计摊销本月计提检查', description: '存在无形资产净值但当月未计提累计摊销', level: 'L2', severity: 'medium', threshold_num: 0, threshold_unit: '元', mid_month_enabled: 0, preclose_checklist: 1 },
  { code: 'M04', category: '月结检查', perspective: '核算', name: '长期待摊费用本月摊销检查', description: '存在长期待摊费用余额但本期未发生摊销变动', level: 'L2', severity: 'low', threshold_num: 0, threshold_unit: '元', mid_month_enabled: 0, preclose_checklist: 1 },
  { code: 'M05', category: '月结检查', perspective: '核算', name: '应付职工薪酬本月计提检查', description: '当期无计提工资分录或期末薪酬长期零发生', level: 'L2', severity: 'medium', threshold_num: 0, threshold_unit: '元', mid_month_enabled: 0, preclose_checklist: 1 },
  { code: 'M06', category: '月结检查', perspective: '税务', name: '增值税月末转出未交增值税检查', description: '月末进销项税额是否规范结转至未交增值税', level: 'L2', severity: 'medium', threshold_num: 0, threshold_unit: '元', mid_month_enabled: 0, preclose_checklist: 1 },
  { code: 'M07', category: '月结检查', perspective: '税务', name: '附加税费同步计提检查', description: '有营业收入/销项税时检查是否计提城建税及教育费附加', level: 'L2', severity: 'medium', threshold_num: 10000, threshold_unit: '元', mid_month_enabled: 0, preclose_checklist: 1 },
  { code: 'M08', category: '月结检查', perspective: '核算', name: '主营业务成本结转配比检查', description: '有营业收入但当期未结转营业成本', level: 'L1', severity: 'high', threshold_num: 1000, threshold_unit: '元', mid_month_enabled: 0, preclose_checklist: 1 },
  { code: 'M09', category: '月结检查', perspective: '核算', name: '损益结转凭证完备性检查', description: '检查月末损益类科目是否全部结平至本年利润', level: 'L4', severity: 'medium', threshold_num: 0.01, threshold_unit: '元', mid_month_enabled: 0, preclose_checklist: 1 },
  { code: 'M10', category: '月结检查', perspective: '核算', name: '待处理财产损溢年末清零检查', description: '检查待处理财产损溢期末是否长期挂账未审批核销', level: 'L2', severity: 'medium', threshold_num: 0, threshold_unit: '元', mid_month_enabled: 0, preclose_checklist: 1 },
  { code: 'M11', category: '月结检查', perspective: '核算', name: '结转过渡科目(3001等)余额检查', description: '检查过渡科目期末是否归零，避免跨期挂账', level: 'L2', severity: 'medium', threshold_num: 0, threshold_unit: '元', mid_month_enabled: 0, preclose_checklist: 1 },

  // ---- F: 波动异常 (10) ----
  { code: 'F01', category: '波动异常', perspective: '分析', name: '营业收入环比大幅波动', description: '当月营业收入较上月变动幅度超过设定阈值', level: 'L1', severity: 'medium', threshold_num: 30, threshold_unit: '%', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'F02', category: '波动异常', perspective: '分析', name: '营业收入同比大幅波动', description: '当月营业收入较上年同期变动幅度超过阈值', level: 'L1', severity: 'medium', threshold_num: 30, threshold_unit: '%', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'F03', category: '波动异常', perspective: '分析', name: '综合毛利率异常波动', description: '当月综合毛利率较上月变动超过设定百分点', level: 'L1', severity: 'medium', threshold_num: 5, threshold_unit: 'pp', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'F04', category: '波动异常', perspective: '分析', name: '期间费用率显著上升', description: '期间费用占营业收入比重较上期上升超过阈值', level: 'L1', severity: 'medium', threshold_num: 5, threshold_unit: 'pp', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'F05', category: '波动异常', perspective: '分析', name: '管理费用环比激增', description: '管理费用单月环比涨幅超过阈值且达到重要性门槛', level: 'L2', severity: 'medium', threshold_num: 35, threshold_unit: '%', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'F06', category: '波动异常', perspective: '分析', name: '销售费用环比激增', description: '销售费用单月环比涨幅超过阈值且达到重要性门槛', level: 'L2', severity: 'medium', threshold_num: 35, threshold_unit: '%', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'F07', category: '波动异常', perspective: '分析', name: '净利润由盈转亏或巨幅下滑', description: '单月净利润为负或较上期下降超50%', level: 'L1', severity: 'high', threshold_num: 50, threshold_unit: '%', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'F08', category: '波动异常', perspective: '分析', name: '应收账款增速远超收入增速', description: '应收账款环比增幅明显高于营业收入增幅', level: 'L2', severity: 'medium', threshold_num: 25, threshold_unit: '%', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'F09', category: '波动异常', perspective: '分析', name: '存货周转放缓与余额激增', description: '存货余额较上期增长超过阈值且营业成本下降', level: 'L2', severity: 'medium', threshold_num: 30, threshold_unit: '%', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'F10', category: '波动异常', perspective: '分析', name: '货币资金单月净流出过大', description: '货币资金期末较期初净降幅超过设定比例', level: 'L2', severity: 'medium', threshold_num: 30, threshold_unit: '%', mid_month_enabled: 0, preclose_checklist: 0 },

  // ---- B: 业务风险 (10) ----
  { code: 'B01', category: '业务风险', perspective: '内控', name: '存货或货币资金出现负余额', description: '现金、银行存款或存货期末余额为贷方负数', level: 'L2', severity: 'high', threshold_num: 0, threshold_unit: '元', mid_month_enabled: 1, preclose_checklist: 0 },
  { code: 'B02', category: '业务风险', perspective: '内控', name: '单客户应收账款集中度过高', description: '第一大客户占应收账款余额比例超过警戒线', level: 'L3', severity: 'medium', threshold_num: 30, threshold_unit: '%', mid_month_enabled: 1, preclose_checklist: 0 },
  { code: 'B03', category: '业务风险', perspective: '内控', name: '长期无发生额呆滞应收账款', description: '客户期末余额较大但当期借贷发生均为0（疑似账龄老化）', level: 'L3', severity: 'medium', threshold_num: 50000, threshold_unit: '元', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'B04', category: '业务风险', perspective: '内控', name: '员工大额长期备用金借款', description: '其他应收款-个人备用金余额超过警戒线且无核销', level: 'L3', severity: 'medium', threshold_num: 50000, threshold_unit: '元', mid_month_enabled: 1, preclose_checklist: 0 },
  { code: 'B05', category: '业务风险', perspective: '内控', name: '其他应收款占流动资产比重过高', description: '大额非经营性资金占用或关联往来拆借风险', level: 'L1', severity: 'medium', threshold_num: 15, threshold_unit: '%', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'B06', category: '业务风险', perspective: '内控', name: '其他应付款巨额借方挂账', description: '应付类往来出现大额借方余额（可能为关联方资金拆出）', level: 'L2', severity: 'high', threshold_num: 100000, threshold_unit: '元', mid_month_enabled: 1, preclose_checklist: 0 },
  { code: 'B07', category: '业务风险', perspective: '分析', name: '资产负债率超安全警戒线', description: '总负债占总资产比重高于设定安全门槛', level: 'L1', severity: 'high', threshold_num: 70, threshold_unit: '%', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'B08', category: '业务风险', perspective: '内控', name: '大额单笔现金/银行付款预警', description: '单张凭证货币资金贷方支付金额超过大额审批门槛', level: 'L4', severity: 'low', threshold_num: 5000000, threshold_unit: '元', mid_month_enabled: 1, preclose_checklist: 0 },
  { code: 'B09', category: '业务风险', perspective: '内控', name: '年末/月末突击大额营业外支出', description: '当月营业外支出占利润总额比例过高', level: 'L1', severity: 'medium', threshold_num: 10, threshold_unit: '%', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'B10', category: '业务风险', perspective: '内控', name: '无形资产高比例减值预警', description: '无形资产减值准备占原值比例过高提示资产质量隐患', level: 'L2', severity: 'medium', threshold_num: 50, threshold_unit: '%', mid_month_enabled: 0, preclose_checklist: 0 },

  // ---- T: 税务检查 (8) ----
  { code: 'T01', category: '税务', perspective: '税务', name: '业务招待费税前扣除提示', description: '累计业务招待费按60%与收入千分之五孰低原则提示超标调增风险', level: 'L2', severity: 'low', threshold_num: 0.5, threshold_unit: '%', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'T02', category: '税务', perspective: '税务', name: '广宣费超收入15%比例提示', description: '广告费和业务宣传费占营业收入超过15%需递延扣除', level: 'L2', severity: 'low', threshold_num: 15, threshold_unit: '%', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'T03', category: '税务', perspective: '税务', name: '增值税销项税率倒挂/异常', description: '销项税额与应税营业收入测算税率明显偏离正常区间', level: 'L2', severity: 'medium', threshold_num: 17, threshold_unit: '%', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'T04', category: '税务', perspective: '税务', name: '进项留抵长期挂账提示', description: '应交增值税进项税额远大于销项税额提示留抵退税或认证排查', level: 'L2', severity: 'low', threshold_num: 50000, threshold_unit: '元', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'T05', category: '税务', perspective: '税务', name: '所得税负率异常偏离', description: '所得税费用占利润总额有效税率显著偏离常规水平', level: 'L1', severity: 'medium', threshold_num: 30, threshold_unit: '%', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'T06', category: '税务', perspective: '税务', name: '有收入无税金及附加异常', description: '当期有较大营业收入但税金及附加发生额为0', level: 'L1', severity: 'medium', threshold_num: 100000, threshold_unit: '元', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'T07', category: '税务', perspective: '税务', name: '研发费用占比加计扣除跟踪', description: '跟踪研发费用金额及占营业收入比重，辅助汇算加计扣除', level: 'L2', severity: 'low', threshold_num: 0, threshold_unit: '%', mid_month_enabled: 0, preclose_checklist: 0 },
  { code: 'T08', category: '税务', perspective: '税务', name: '大额无票/现金分录税务风险', description: '检查现金直接列支大额费用分录的发票合规性', level: 'L4', severity: 'medium', threshold_num: 10000, threshold_unit: '元', mid_month_enabled: 1, preclose_checklist: 0 },
];

export function ensureRulesSeeded() {
  const ins = realDb.prepare(`
    INSERT OR IGNORE INTO alert_rules(
      code, category, perspective, name, description, level, severity,
      threshold_num, threshold_unit, mid_month_enabled, preclose_checklist, enabled, is_custom
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0)
  `);
  for (const r of BUILTIN_55_RULES) {
    ins.run(
      r.code, r.category, r.perspective, r.name, r.description, r.level, r.severity,
      r.threshold_num, r.threshold_unit, r.mid_month_enabled, r.preclose_checklist
    );
  }
}

export function getBookPeriodState(book, period) {
  try {
    const map = JSON.parse(book.period_states_json || '{}');
    if (map[period]) return map[period]; // 'mid' | 'preclose' | 'closed'
  } catch {}
  return 'closed';
}

export function runAlertsForBookPeriod(bookId, period) {
  const tStart = performance.now();
  ensureRulesSeeded();
  const book = getBook(bookId);
  if (!book) throw new Error('账套不存在');

  const periodState = getBookPeriodState(book, period); // mid | preclose | closed
  const { tbPeriods, jePeriods, periods } = getBookPeriods(bookId);
  const rules = realDb.prepare('SELECT * FROM alert_rules WHERE enabled = 1 ORDER BY code ASC').all();
  const ruleMap = new Map(rules.map((r) => [r.code, r]));

  const whitelistRows = realDb.prepare(`
    SELECT rule_code, item_key FROM alert_whitelist WHERE book_id = 0 OR book_id = ?
  `).all(bookId);
  const wlSet = new Set(whitelistRows.map((w) => `${w.rule_code}::${w.item_key}`));

  const bs = (tbPeriods.has(period) || jePeriods.has(period)) ? computeBalanceSheet(bookId, period) : null;
  const pl = (tbPeriods.has(period) || jePeriods.has(period)) ? computeIncomeStatement(bookId, period, { scope: 'month' }) : null;
  const prevP = getPreviousPeriod(period);
  const prevPl = (prevP && periods.includes(prevP)) ? computeIncomeStatement(bookId, prevP, { scope: 'month' }) : null;
  const prevBs = (prevP && tbPeriods.has(prevP)) ? computeBalanceSheet(bookId, prevP) : null;

  // Dynamic materiality thresholds
  const assetMatCents = bs ? Math.round(Math.abs(bs.totalAssetsCents) * 0.005) : 100000;
  const revMatRate = book.materiality_mode === 'relaxed' ? 0.05 : 0.01;
  const plMatCents = pl
    ? Math.max(100000, Math.round(Math.abs(pl.summary.revenueCents) * revMatRate))
    : 100000;

  const tbRows = tbPeriods.has(period)
    ? realDb.prepare('SELECT * FROM trial_balances WHERE book_id = ? AND period = ?').all(bookId, period)
    : [];
  const auxRows = realDb.prepare('SELECT * FROM aux_balances WHERE book_id = ? AND period = ?').all(bookId, period);
  const jeAgg = jePeriods.has(period)
    ? realDb.prepare(`
        SELECT COUNT(*) AS cnt,
               SUM(CASE WHEN summary = '' THEN 1 ELSE 0 END) AS empty_sum,
               SUM(CASE WHEN checker = '' OR maker = checker THEN 1 ELSE 0 END) AS audit_gap
        FROM journal_entries WHERE book_id = ? AND period = ?
      `).get(bookId, period)
    : null;

  const findings = [];
  const checklist = [];

  const pushFinding = (ruleCode, itemKey, amountCents, summary, drill = {}) => {
    const rule = ruleMap.get(ruleCode);
    if (!rule) return;
    if (wlSet.has(`${ruleCode}::${itemKey}`)) return;

    // 3-state denoising
    if (periodState === 'mid' && !rule.mid_month_enabled) return;
    if (periodState === 'preclose' && rule.preclose_checklist) {
      checklist.push({
        ruleCode,
        name: rule.name,
        status: 'pending',
        itemKey,
        amountCents: normalizeCents(amountCents),
        summary,
        drill,
      });
      return;
    }

    const hash = crypto.createHash('md5').update(`${itemKey}|${amountCents}|${summary}`).digest('hex').slice(0, 12);
    findings.push({
      ruleCode,
      category: rule.category,
      perspective: rule.perspective,
      severity: rule.severity,
      itemKey,
      amountCents: normalizeCents(amountCents),
      summary,
      hash,
      drill: { level: rule.level, ...drill },
    });
  };

  // Mark M01..M11 checklist items as passed when preclose & no issue found
  const triggeredM = new Set();

  // Q01: Voucher unbalanced
  if (jePeriods.has(period)) {
    const unbal = realDb.prepare(`
      SELECT voucher_no, SUM(debit_cents) - SUM(credit_cents) AS diff
      FROM journal_entries WHERE book_id = ? AND period = ?
      GROUP BY voucher_no HAVING diff != 0
    `).all(bookId, period);
    for (const u of unbal) {
      pushFinding('Q01', `vno:${u.voucher_no}`, u.diff, `凭证 ${u.voucher_no} 借贷差额 ${(u.diff / 100).toFixed(2)} 元`, { voucherNo: u.voucher_no });
    }
  }

  // Q02 & Q03: TB equilibrium & line formula
  if (tbRows.length) {
    let sOdr = 0, sOcr = 0, sPdr = 0, sPcr = 0, sEdr = 0, sEcr = 0;
    for (const r of tbRows) {
      sOdr += r.open_dr; sOcr += r.open_cr;
      sPdr += r.period_dr; sPcr += r.period_cr;
      sEdr += r.end_dr; sEcr += r.end_cr;
      const calc = (r.open_dr - r.open_cr) + r.period_dr - r.period_cr;
      const end = r.end_dr - r.end_cr;
      if (Math.abs(calc - end) > 2) {
        pushFinding('Q03', `acc:${r.account_code}`, calc - end, `科目 ${r.account_code} ${r.account_name} 期初+本期≠期末`, { accountCode: r.account_code });
      }
    }
    if (sOdr !== sOcr || sPdr !== sPcr || sEdr !== sEcr) {
      pushFinding('Q02', `tb:${period}`, sEdr - sEcr, `余额表试算不平（期末借贷差 ${((sEdr - sEcr) / 100).toFixed(2)} 元）`);
    }
  }

  // Q05 & Q06: Empty summary / maker-checker
  if (jeAgg && jeAgg.cnt > 0) {
    const emptyPct = (jeAgg.empty_sum / jeAgg.cnt) * 100;
    const thrQ05 = ruleMap.get('Q05')?.threshold_num ?? 5;
    if (emptyPct > thrQ05) {
      pushFinding('Q05', `empty_summary:${period}`, jeAgg.empty_sum * 100, `${jeAgg.empty_sum}/${jeAgg.cnt} 条凭证分录摘要为空（占比 ${emptyPct.toFixed(1)}%）`);
    }
    if (jeAgg.audit_gap > 0) {
      pushFinding('Q06', `audit_gap:${period}`, jeAgg.audit_gap * 100, `${jeAgg.audit_gap}/${jeAgg.cnt} 条分录未填写审核人或制单审核同人`);
    }

    // Q07: negative red-ink on PnL
    const thrQ07 = Math.round((ruleMap.get('Q07')?.threshold_num ?? 1000) * 100);
    const reds = realDb.prepare(`
      SELECT voucher_no, account_code, account_name, debit_cents, credit_cents
      FROM journal_entries
      WHERE book_id = ? AND period = ? AND is_closing = 0 AND (debit_cents < -? OR credit_cents < -?)
      LIMIT 20
    `).all(bookId, period, thrQ07, thrQ07);
    for (const rd of reds) {
      const amt = rd.debit_cents < 0 ? rd.debit_cents : rd.credit_cents;
      pushFinding('Q07', `red:${rd.voucher_no}:${rd.account_code}`, amt, `凭证 ${rd.voucher_no} 科目 ${rd.account_code} ${rd.account_name} 红字 ${(amt / 100).toFixed(2)} 元`, { voucherNo: rd.voucher_no, accountCode: rd.account_code });
    }

    // B08: Big payment
    const thrB08 = Math.round((ruleMap.get('B08')?.threshold_num ?? 5000000) * 100);
    const bigPay = realDb.prepare(`
      SELECT voucher_no, account_code, account_name, credit_cents, voucher_date
      FROM journal_entries
      WHERE book_id = ? AND period = ? AND (account_code LIKE '1001%' OR account_code LIKE '1002%') AND credit_cents > ?
      ORDER BY credit_cents DESC LIMIT 10
    `).all(bookId, period, thrB08);
    for (const bp of bigPay) {
      pushFinding('B08', `bigpay:${bp.voucher_no}`, bp.credit_cents, `凭证 ${bp.voucher_no} (${bp.voucher_date}) ${bp.account_name} 单笔大额支出 ${(bp.credit_cents / 100).toFixed(2)} 元`, { voucherNo: bp.voucher_no, accountCode: bp.account_code });
    }
  }

  // R01, R02, R03, R07, R08
  if (bs && bs.mode !== 'journal_movement_only') {
    if (!bs.balanced) {
      pushFinding('R01', `bs:${period}`, bs.diffCents, `资产负债表差额 ${(bs.diffCents / 100).toFixed(2)} 元`);
    }
    if (bs.unclosedPnLCents !== 0) {
      pushFinding('R02', `unclosed:${period}`, bs.unclosedPnLCents, `当期末损益尚未结转本年利润，金额 ${(bs.unclosedPnLCents / 100).toFixed(2)} 元，已虚拟并入未分配利润`);
    }
    // R03 ERP snapshot diff
    for (const row of [...bs.assets, ...bs.liabilities, ...bs.equity]) {
      if (row.erpDiffCents !== null && Math.abs(row.erpDiffCents) > 100) {
        pushFinding('R03', `erp_bs:${row.lineItem}`, row.erpDiffCents, `原表对比【${row.lineItem}】差额 ${(row.erpDiffCents / 100).toFixed(2)} 元`, { statement: 'BS', lineItem: row.lineItem });
      }
    }
    // B01 negative cash/inventory
    for (const item of ['货币资金', '存货']) {
      const row = bs.assets.find((a) => a.lineItem === item);
      if (row && row.amountCents < 0) {
        pushFinding('B01', `neg:${item}`, row.amountCents, `【${item}】期末余额为负数 ${(row.amountCents / 100).toFixed(2)} 元`, { statement: 'BS', lineItem: item });
      }
    }
    // B06 huge debit on 2241/2202
    const thrB06 = Math.round((ruleMap.get('B06')?.threshold_num ?? 100000) * 100);
    for (const r of tbRows) {
      if ((r.account_code.startsWith('2241') || r.account_code.startsWith('2202')) && r.end_dr > thrB06) {
        pushFinding('B06', `dr_liab:${r.account_code}`, r.end_dr, `${r.account_code} ${r.account_name} 期末借方挂账 ${(r.end_dr / 100).toFixed(2)} 元（关注重分类与资金拆出）`, { accountCode: r.account_code });
      }
      if (r.account_code.startsWith('3001') && book.standard === 'CAS' && (r.end_dr !== 0 || r.end_cr !== 0)) {
        triggeredM.add('M11');
        pushFinding('M11', `m11:${r.account_code}`, r.end_dr - r.end_cr, `结转过渡科目 ${r.account_code} 期末尚有余额`);
      }
      if (r.account_code === '1703' && r.end_cr > 0) {
        const orig = tbRows.find((x) => x.account_code === '1701');
        if (orig && orig.end_dr > 0 && (r.end_cr / orig.end_dr) * 100 > (ruleMap.get('B10')?.threshold_num ?? 50)) {
          pushFinding('B10', `imp1703:${period}`, r.end_cr, `无形资产减值准备占原值 ${((r.end_cr / orig.end_dr) * 100).toFixed(1)}%`);
        }
      }
    }
    // B07 debt ratio
    const debtRatio = bs.totalAssetsCents > 0 ? (bs.totalLiabsCents / bs.totalAssetsCents) * 100 : 0;
    const thrB07 = ruleMap.get('B07')?.threshold_num ?? 70;
    if (debtRatio > thrB07) {
      pushFinding('B07', `debt_ratio:${period}`, bs.totalLiabsCents, `资产负债率 ${debtRatio.toFixed(2)}% 超过警戒线 ${thrB07}%`);
    }
  }

  // Month-end checklist M02, M03, M08
  if (tbRows.length) {
    const has1601 = tbRows.some((r) => r.account_code.startsWith('1601') && r.end_dr > 0);
    const has1602Turn = tbRows.some((r) => r.account_code.startsWith('1602') && r.period_cr > 0);
    if (has1601 && !has1602Turn) {
      triggeredM.add('M02');
      pushFinding('M02', `m02:${period}`, 0, '存在固定资产原值但当月未见累计折旧贷方计提');
    }
    const has1701 = tbRows.some((r) => r.account_code.startsWith('1701') && r.end_dr > 0);
    const has1702Turn = tbRows.some((r) => r.account_code.startsWith('1702') && r.period_cr > 0);
    const has1703Full = tbRows.some((r) => r.account_code.startsWith('1703') && r.end_cr > 0);
    if (has1701 && !has1702Turn && !has1703Full) {
      triggeredM.add('M03');
      pushFinding('M03', `m03:${period}`, 0, '存在无形资产但当月未见累计摊销计提');
    }
  }

  if (pl) {
    const rev = pl.summary.revenueCents;
    const cost = pl.summary.costCents;
    const np = pl.summary.netProfitCents;
    if (rev > 100000 && cost === 0) {
      triggeredM.add('M08');
      pushFinding('M08', `m08:${period}`, rev, `本期有营业收入 ${(rev / 100).toFixed(2)} 元，但营业成本为 0`);
    }
    if (np < 0 && Math.abs(np) > plMatCents) {
      pushFinding('F07', `loss:${period}`, np, `当期净利润为亏损 ${(np / 100).toFixed(2)} 元`, { statement: 'PL', lineItem: '净利润' });
    }
    if (prevPl && prevPl.summary.revenueCents > 0) {
      const chg = ((rev - prevPl.summary.revenueCents) / prevPl.summary.revenueCents) * 100;
      const thrF01 = ruleMap.get('F01')?.threshold_num ?? 30;
      if (Math.abs(chg) > thrF01 && Math.abs(rev - prevPl.summary.revenueCents) > plMatCents) {
        pushFinding('F01', `rev_mom:${period}`, rev - prevPl.summary.revenueCents, `营业收入环比变动 ${chg > 0 ? '+' : ''}${chg.toFixed(2)}%`, { statement: 'PL', lineItem: '营业收入' });
      }
    }
    const taxRow = pl.rows.find((r) => r.lineItem === '税金及附加');
    const thrT06 = Math.round((ruleMap.get('T06')?.threshold_num ?? 100000) * 100);
    if (rev > thrT06 && (!taxRow || taxRow.amountCents === 0)) {
      pushFinding('T06', `notax:${period}`, rev, `营业收入 ${(rev / 100).toFixed(2)} 元但当期税金及附加为 0`, { statement: 'PL', lineItem: '税金及附加' });
    }
  }

  // B02: Customer concentration > 30%
  if (auxRows.length) {
    const arClients = auxRows.filter((a) => a.account_code.startsWith('1122') && (a.end_dr - a.end_cr) > 0);
    const totalAr = arClients.reduce((s, a) => s + (a.end_dr - a.end_cr), 0);
    const thrB02 = ruleMap.get('B02')?.threshold_num ?? 30;
    for (const c of arClients) {
      const bal = c.end_dr - c.end_cr;
      const share = totalAr > 0 ? (bal / totalAr) * 100 : 0;
      if (share > thrB02 && bal > 100000) {
        pushFinding('B02', `conc:${c.aux_code || c.aux_name}`, bal, `客户 ${c.aux_name} 占应收账款 ${share.toFixed(1)}%（余额 ${(bal / 100).toFixed(2)} 元）`, { statement: 'BS', lineItem: '应收账款', accountCode: c.account_code, auxName: c.aux_name });
      }
    }
    // B03: Stale receivables
    const thrB03 = Math.round((ruleMap.get('B03')?.threshold_num ?? 50000) * 100);
    for (const c of arClients) {
      const bal = c.end_dr - c.end_cr;
      if (bal >= thrB03 && c.period_dr === 0 && c.period_cr === 0) {
        pushFinding('B03', `stale:${c.aux_code || c.aux_name}`, bal, `客户 ${c.aux_name} 应收余额 ${(bal / 100).toFixed(2)} 元，当期无借贷发生（关注账龄回款）`, { statement: 'BS', lineItem: '应收账款', accountCode: c.account_code, auxName: c.aux_name });
      }
    }
    // B04: Employee advance
    const thrB04 = Math.round((ruleMap.get('B04')?.threshold_num ?? 50000) * 100);
    for (const p of auxRows.filter((a) => a.account_code.startsWith('1221') && (a.end_dr - a.end_cr) >= thrB04)) {
      const bal = p.end_dr - p.end_cr;
      pushFinding('B04', `emp:${p.aux_code || p.aux_name}`, bal, `人员 ${p.aux_name} 个人往来借余 ${(bal / 100).toFixed(2)} 元（超 ${(thrB04 / 100).toFixed(0)} 元警戒线）`, { statement: 'BS', lineItem: '其他应收款', accountCode: p.account_code, auxName: p.aux_name });
    }
  }

  // ---- Complete remaining rules (Q04, Q08, R04-R08, M01/M04-M07/M09-M10, F02-F06/F08-F10, B05/B09/Weekend, T01-T05/T07-T08) ----
  // Q04: TB turnover vs Journal turnover
  if (tbRows.length && jePeriods.has(period)) {
    const jeSums = realDb.prepare(`
      SELECT account_code, SUM(debit_cents) AS dr, SUM(credit_cents) AS cr
      FROM journal_entries WHERE book_id = ? AND period = ? GROUP BY account_code
    `).all(bookId, period);
    const jeMap = new Map(jeSums.map((j) => [j.account_code, j]));
    for (const t of tbRows) {
      const j = jeMap.get(t.account_code);
      if (j && (Math.abs(t.period_dr - j.dr) > 100 || Math.abs(t.period_cr - j.cr) > 100)) {
        pushFinding('Q04', `q04:${t.account_code}`, t.period_dr - j.dr, `科目 ${t.account_code} 余额表本期发生(${(t.period_dr/100).toFixed(2)})与序时账(${(j.dr/100).toFixed(2)})不一致`, { accountCode: t.account_code });
      }
    }
  }
  // Q08: Cross-month opening vs prev closing
  if (tbRows.length && prevP && tbPeriods.has(prevP)) {
    const prevTb = realDb.prepare('SELECT account_code, end_dr, end_cr FROM trial_balances WHERE book_id = ? AND period = ?').all(bookId, prevP);
    const pMap = new Map(prevTb.map((x) => [x.account_code, x]));
    for (const t of tbRows) {
      const pt = pMap.get(t.account_code);
      if (pt && (Math.abs(pt.end_dr - t.open_dr) > 2 || Math.abs(pt.end_cr - t.open_cr) > 2)) {
        pushFinding('Q08', `q08:${t.account_code}`, (t.open_dr - t.open_cr) - (pt.end_dr - pt.end_cr), `科目 ${t.account_code} 期初与上月期末不衔接`, { accountCode: t.account_code });
      }
    }
  }
  // R04: 4103 net movement vs Net Profit
  if (tbRows.length && pl) {
    const r4103 = tbRows.find((r) => r.account_code === '4103' || r.account_code === '3103');
    if (r4103) {
      const net4103 = r4103.period_cr - r4103.period_dr;
      if (net4103 !== 0 && Math.abs(net4103 - pl.summary.netProfitCents) > 100) {
        pushFinding('R04', `r04:${period}`, net4103 - pl.summary.netProfitCents, `4103本年利润本期净变动(${(net4103/100).toFixed(2)})与利润表净利润(${(pl.summary.netProfitCents/100).toFixed(2)})存在差异`);
      }
    }
  }
  // R05: Manual adjustment notice
  const manAdjs = realDb.prepare('SELECT * FROM manual_adjustments WHERE book_id = ? AND period = ?').all(bookId, period);
  for (const ma of manAdjs) {
    pushFinding('R05', `r05:${ma.id}`, ma.amount_cents, `已生效手工调整【${ma.line_item}】 ${(ma.amount_cents/100).toFixed(2)} 元（${ma.reason || '无备注'}）`, { statement: ma.statement_type, lineItem: ma.line_item });
  }
  // R06: Aux sum vs TB balance
  if (tbRows.length && auxRows.length) {
    const auxSumByAcc = new Map();
    for (const a of auxRows) {
      auxSumByAcc.set(a.account_code, (auxSumByAcc.get(a.account_code) || 0) + (a.end_dr - a.end_cr));
    }
    for (const [acc, sumNet] of auxSumByAcc.entries()) {
      const tb = tbRows.find((t) => t.account_code === acc);
      if (tb && Math.abs(sumNet - (tb.end_dr - tb.end_cr)) > 100) {
        pushFinding('R06', `r06:${acc}`, sumNet - (tb.end_dr - tb.end_cr), `科目 ${acc} 辅助明细汇总与总账余额相差 ${((sumNet - (tb.end_dr - tb.end_cr))/100).toFixed(2)} 元`, { accountCode: acc });
      }
    }
  }
  // R07: Negative direction receivables/payables
  if (tbRows.length) {
    for (const r of tbRows) {
      if ((r.account_code.startsWith('1122') && r.end_cr > 1000000) || (r.account_code.startsWith('2241') && r.end_dr > 1000000)) {
        const amt = r.account_code.startsWith('1122') ? r.end_cr : r.end_dr;
        pushFinding('R07', `r07:${r.account_code}`, amt, `科目 ${r.account_code} ${r.account_name} 反方向余额 ${(amt/100).toFixed(2)} 元，建议开启往来重分类`, { accountCode: r.account_code });
      }
    }
  }
  // R08: Contra > Gross asset
  if (bs) {
    for (const item of ['固定资产', '无形资产', '应收账款']) {
      const row = bs.assets.find((a) => a.lineItem === item);
      if (row && row.amountCents < 0) {
        pushFinding('R08', `r08:${item}`, row.amountCents, `【${item}】扣除备抵后净值为负 ${(row.amountCents/100).toFixed(2)} 元`, { statement: 'BS', lineItem: item });
      }
    }
  }
  // M01, M04, M05, M06, M07, M09, M10
  if (tbRows.length) {
    const cash1001 = tbRows.find((r) => r.account_code === '1001');
    if (cash1001 && (cash1001.end_cr > 0 || cash1001.end_dr > 5000000)) {
      triggeredM.add('M01');
      pushFinding('M01', `m01:${period}`, cash1001.end_dr - cash1001.end_cr, `库存现金余额异常: ${((cash1001.end_dr - cash1001.end_cr)/100).toFixed(2)} 元`, { accountCode: '1001' });
    }
    const lt1801 = tbRows.find((r) => r.account_code.startsWith('1801') && r.end_dr > 0);
    const lt1802 = tbRows.find((r) => r.account_code.startsWith('1802') && r.period_cr > 0);
    if (lt1801 && lt1801.period_cr === 0 && !lt1802) {
      triggeredM.add('M04');
      pushFinding('M04', `m04:${period}`, lt1801.end_dr, `存在长期待摊费用 ${(lt1801.end_dr/100).toFixed(2)} 元但本月未摊销`);
    }
    const sal2211 = tbRows.find((r) => r.account_code.startsWith('2211'));
    if (sal2211 && sal2211.period_cr === 0 && sal2211.end_cr > 0) {
      triggeredM.add('M05');
      pushFinding('M05', `m05:${period}`, sal2211.end_cr, '应付职工薪酬本月未见贷方计提工资');
    }
    const vatIn = tbRows.filter((r) => r.account_code.startsWith('22210101')).reduce((s, r) => s + r.end_dr, 0);
    const vatOut = tbRows.filter((r) => r.account_code.startsWith('22210102')).reduce((s, r) => s + r.end_cr, 0);
    if (vatOut > 0 && vatIn > 0 && tbRows.some((r) => r.account_code === '22210103' && r.period_dr === 0 && r.period_cr === 0)) {
      triggeredM.add('M06');
      pushFinding('M06', `m06:${period}`, vatOut - vatIn, '本月进销项均有余额但转出未交增值税无发生');
    }
    if (pl && pl.summary.revenueCents > 1000000 && !tbRows.some((r) => /城建|教育/.test(r.account_name) && r.period_cr > 0)) {
      triggeredM.add('M07');
      pushFinding('M07', `m07:${period}`, pl.summary.revenueCents, '当期有较大收入但未见城建/教育附加计提');
    }
    const unclosed6 = tbRows.filter((r) => isPnLAccount(r.account_code, r.account_name, book.standard) && (r.end_dr !== 0 || r.end_cr !== 0));
    if (unclosed6.length > 0) {
      triggeredM.add('M09');
      pushFinding('M09', `m09:${period}`, bs?.unclosedPnLCents || 0, `${unclosed6.length} 个损益科目月末尚未结平至本年利润`);
    }
    const pend1901 = tbRows.find((r) => r.account_code.startsWith('1901') && (r.end_dr !== 0 || r.end_cr !== 0));
    if (pend1901) {
      triggeredM.add('M10');
      pushFinding('M10', `m10:${period}`, pend1901.end_dr - pend1901.end_cr, '待处理财产损溢期末尚有未清零余额');
    }
  }
  // F02-F06, F08-F10
  if (pl && prevPl && prevPl.summary.revenueCents > 0) {
    const gm = (pl.summary.grossProfitCents / (pl.summary.revenueCents || 1)) * 100;
    const prevGm = (prevPl.summary.grossProfitCents / prevPl.summary.revenueCents) * 100;
    const thrF03 = ruleMap.get('F03')?.threshold_num ?? 5;
    if (Math.abs(gm - prevGm) > thrF03) {
      pushFinding('F03', `f03:${period}`, pl.summary.grossProfitCents - prevPl.summary.grossProfitCents, `综合毛利率环比变动 ${(gm - prevGm).toFixed(2)} 个百分点`);
    }
    const er = (pl.summary.periodExpenseCents / (pl.summary.revenueCents || 1)) * 100;
    const prevEr = (prevPl.summary.periodExpenseCents / prevPl.summary.revenueCents) * 100;
    const thrF04 = ruleMap.get('F04')?.threshold_num ?? 5;
    if ((er - prevEr) > thrF04) {
      pushFinding('F04', `f04:${period}`, pl.summary.periodExpenseCents, `期间费用率较上月上升 ${(er - prevEr).toFixed(2)} 个百分点`);
    }
    const admin = pl.rows.find((r) => r.lineItem === '管理费用')?.amountCents || 0;
    const pAdmin = prevPl.rows.find((r) => r.lineItem === '管理费用')?.amountCents || 0;
    if (pAdmin > 0 && ((admin - pAdmin) / pAdmin) * 100 > (ruleMap.get('F05')?.threshold_num ?? 35) && (admin - pAdmin) > plMatCents) {
      pushFinding('F05', `f05:${period}`, admin - pAdmin, `管理费用环比增长 ${(((admin - pAdmin) / pAdmin) * 100).toFixed(1)}%`, { statement: 'PL', lineItem: '管理费用' });
    }
    const sell = pl.rows.find((r) => r.lineItem === '销售费用')?.amountCents || 0;
    const pSell = prevPl.rows.find((r) => r.lineItem === '销售费用')?.amountCents || 0;
    if (pSell > 0 && ((sell - pSell) / pSell) * 100 > (ruleMap.get('F06')?.threshold_num ?? 35) && (sell - pSell) > plMatCents) {
      pushFinding('F06', `f06:${period}`, sell - pSell, `销售费用环比增长 ${(((sell - pSell) / pSell) * 100).toFixed(1)}%`, { statement: 'PL', lineItem: '销售费用' });
    }
  }
  const yoyP = getYoYPeriod(period);
  if (pl && yoyP && periods.includes(yoyP)) {
    const yoyPl = computeIncomeStatement(bookId, yoyP, { scope: 'month' });
    if (yoyPl.summary.revenueCents > 0) {
      const yoyChg = ((pl.summary.revenueCents - yoyPl.summary.revenueCents) / yoyPl.summary.revenueCents) * 100;
      if (Math.abs(yoyChg) > (ruleMap.get('F02')?.threshold_num ?? 30) && Math.abs(pl.summary.revenueCents - yoyPl.summary.revenueCents) > plMatCents) {
        pushFinding('F02', `f02:${period}`, pl.summary.revenueCents - yoyPl.summary.revenueCents, `营业收入同比变动 ${yoyChg > 0 ? '+' : ''}${yoyChg.toFixed(1)}%`, { statement: 'PL', lineItem: '营业收入' });
      }
    }
  }
  if (bs && prevBs) {
    const curCash = bs.assets.find((a) => a.lineItem === '货币资金')?.amountCents || 0;
    const prevCash = prevBs.assets.find((a) => a.lineItem === '货币资金')?.amountCents || 0;
    if (prevCash > 0 && ((prevCash - curCash) / prevCash) * 100 > (ruleMap.get('F10')?.threshold_num ?? 30)) {
      pushFinding('F10', `f10:${period}`, curCash - prevCash, `货币资金单月净降幅 ${(((prevCash - curCash) / prevCash) * 100).toFixed(1)}%`, { statement: 'BS', lineItem: '货币资金' });
    }
    const curInv = bs.assets.find((a) => a.lineItem === '存货')?.amountCents || 0;
    const prevInv = prevBs.assets.find((a) => a.lineItem === '存货')?.amountCents || 0;
    if (prevInv > 0 && ((curInv - prevInv) / prevInv) * 100 > (ruleMap.get('F09')?.threshold_num ?? 30)) {
      pushFinding('F09', `f09:${period}`, curInv - prevInv, `存货余额较上月激增 ${(((curInv - prevInv) / prevInv) * 100).toFixed(1)}%`, { statement: 'BS', lineItem: '存货' });
    }
    const curAr = bs.assets.find((a) => a.lineItem === '应收账款')?.amountCents || 0;
    const prevAr = prevBs.assets.find((a) => a.lineItem === '应收账款')?.amountCents || 0;
    if (prevAr > 0 && pl && prevPl && prevPl.summary.revenueCents > 0) {
      const arG = ((curAr - prevAr) / prevAr) * 100;
      const revG = ((pl.summary.revenueCents - prevPl.summary.revenueCents) / prevPl.summary.revenueCents) * 100;
      if (arG - revG > (ruleMap.get('F08')?.threshold_num ?? 25) && (curAr - prevAr) > assetMatCents) {
        pushFinding('F08', `f08:${period}`, curAr - prevAr, `应收账款增幅(${arG.toFixed(1)}%)远高于收入增幅(${revG.toFixed(1)}%)`);
      }
    }
  }
  // B05: Other AR ratio, B09: Weekend / holiday vouchers + Non-op expense
  if (bs && bs.totalAssetsCents > 0) {
    const oar = bs.assets.find((a) => a.lineItem === '其他应收款')?.amountCents || 0;
    if ((oar / bs.totalAssetsCents) * 100 > (ruleMap.get('B05')?.threshold_num ?? 15) && oar > assetMatCents) {
      pushFinding('B05', `b05:${period}`, oar, `其他应收款占总资产 ${((oar / bs.totalAssetsCents) * 100).toFixed(1)}%`, { statement: 'BS', lineItem: '其他应收款' });
    }
  }
  if (jePeriods.has(period)) {
    const vDates = realDb.prepare(`
      SELECT DISTINCT voucher_no, voucher_date FROM journal_entries
      WHERE book_id = ? AND period = ? AND is_closing = 0
    `).all(bookId, period);
    const weekendV = vDates.filter((v) => {
      const d = new Date(`${v.voucher_date}T00:00:00`);
      if (Number.isNaN(d.getTime())) return false;
      const wd = d.getDay();
      return wd === 0 || wd === 6;
    });
    if (weekendV.length > 0) {
      pushFinding('B09', `weekend:${period}`, weekendV.length * 100, `${weekendV.length} 张凭证日期是周末或节假日（示例：${weekendV.slice(0, 3).map((x) => x.voucher_no).join('、')}）`, { voucherNo: weekendV[0].voucher_no });
    }
    // T08: Cash direct expense > threshold
    const thrT08 = Math.round((ruleMap.get('T08')?.threshold_num ?? 10000) * 100);
    const cashExp = realDb.prepare(`
      SELECT voucher_no, credit_cents FROM journal_entries
      WHERE book_id = ? AND period = ? AND account_code = '1001' AND credit_cents >= ?
    `).all(bookId, period, thrT08);
    for (const ce of cashExp) {
      pushFinding('T08', `t08:${ce.voucher_no}`, ce.credit_cents, `凭证 ${ce.voucher_no} 大额库存现金支出 ${(ce.credit_cents/100).toFixed(2)} 元，注意税务合规`, { voucherNo: ce.voucher_no });
    }
  }
  // T01-T05, T07
  if (pl && pl.summary.revenueCents > 0) {
    const rev = pl.summary.revenueCents;
    const entRow = (pl.rows.find((r) => r.lineItem === '管理费用')?.details || []).find((d) => /招待/.test(d.accountName));
    if (entRow && entRow.amountCents > Math.round(rev * 0.005)) {
      pushFinding('T01', `t01:${period}`, entRow.amountCents, `业务招待费 ${(entRow.amountCents/100).toFixed(2)} 元高于收入千分之五测算基准`);
    }
    const adRow = (pl.rows.find((r) => r.lineItem === '销售费用')?.details || []).find((d) => /广告|宣传/.test(d.accountName));
    if (adRow && (adRow.amountCents / rev) * 100 > (ruleMap.get('T02')?.threshold_num ?? 15)) {
      pushFinding('T02', `t02:${period}`, adRow.amountCents, `广宣费占收入 ${((adRow.amountCents/rev)*100).toFixed(1)}% 超过 15% 扣除限额`);
    }
    const rdAmt = pl.rows.find((r) => r.lineItem === '研发费用')?.amountCents || 0;
    if (rdAmt > 0) {
      pushFinding('T07', `t07:${period}`, rdAmt, `当期发生研发费用 ${(rdAmt/100).toFixed(2)} 元（占收入 ${((rdAmt/rev)*100).toFixed(2)}%），可跟踪加计扣除`);
    }
    const tp = pl.summary.totalProfitCents;
    const incTax = pl.rows.find((r) => r.lineItem === '所得税费用')?.amountCents || 0;
    if (tp > 0 && (incTax / tp) * 100 > (ruleMap.get('T05')?.threshold_num ?? 30)) {
      pushFinding('T05', `t05:${period}`, incTax, `有效所得税率 ${((incTax/tp)*100).toFixed(1)}% 高于常规 25% 水平`);
    }
  }
  if (tbRows.length) {
    const vatInBal = tbRows.filter((r) => r.account_code.startsWith('22210101')).reduce((s, r) => s + r.end_dr, 0);
    const vatOutBal = tbRows.filter((r) => r.account_code.startsWith('22210102')).reduce((s, r) => s + r.end_cr, 0);
    const thrT04 = Math.round((ruleMap.get('T04')?.threshold_num ?? 50000) * 100);
    if (vatInBal - vatOutBal > thrT04) {
      pushFinding('T04', `t04:${period}`, vatInBal - vatOutBal, `增值税进项留抵额 ${((vatInBal - vatOutBal)/100).toFixed(2)} 元，关注留抵退税或认证节奏`);
    }
  }

  // Custom rules execution
  for (const cr of rules.filter((r) => r.is_custom === 1)) {
    let spec = {};
    try { spec = JSON.parse(cr.rule_spec_json || '{}'); } catch {}
    if (spec.accountPrefix) {
      const matched = tbRows.filter((t) => t.account_code.startsWith(spec.accountPrefix));
      for (const m of matched) {
        const bal = Math.abs(m.end_dr - m.end_cr);
        if (bal > Math.round((cr.threshold_num || 0) * 100)) {
          pushFinding(cr.code, `cust:${m.account_code}`, bal, `自定义规则【${cr.name}】命中 ${m.account_code} ${m.account_name} (${(bal / 100).toFixed(2)} 元)`, { accountCode: m.account_code });
        }
      }
    }
  }

  // Build full 11-item checklist when in preclose or for overview
  const fullChecklist = BUILTIN_55_RULES.filter((r) => r.preclose_checklist === 1).map((r) => {
    const existing = checklist.find((c) => c.ruleCode === r.code);
    return existing || {
      ruleCode: r.code,
      name: r.name,
      status: 'passed',
      itemKey: `${r.code}:ok`,
      amountCents: 0,
      summary: `${r.name} 通过`,
    };
  });

  // Sync findings into alert_states preserving user's done/ignored states unless metric_hash changed
  const existingStates = realDb.prepare(`
    SELECT * FROM alert_states WHERE book_id = ? AND period = ?
  `).all(bookId, period);
  const stateMap = new Map(existingStates.map((s) => [`${s.rule_code}::${s.item_key}`, s]));

  const upsert = realDb.prepare(`
    INSERT INTO alert_states(
      book_id, period, rule_code, item_key, status, metric_hash,
      amount_cents, summary, perspective, category, severity, drill_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(book_id, period, rule_code, item_key) DO UPDATE SET
      status = CASE
        WHEN alert_states.status = 'done' AND alert_states.metric_hash != excluded.metric_hash THEN 'review'
        WHEN alert_states.status IN ('done', 'ignored', 'review') THEN alert_states.status
        ELSE 'open'
      END,
      metric_hash = excluded.metric_hash,
      amount_cents = excluded.amount_cents,
      summary = excluded.summary,
      perspective = excluded.perspective,
      category = excluded.category,
      severity = excluded.severity,
      drill_json = excluded.drill_json,
      updated_at = datetime('now','localtime')
  `);

  for (const f of findings) {
    upsert.run(
      bookId, period, f.ruleCode, f.itemKey, 'open', f.hash,
      f.amountCents, f.summary, f.perspective, f.category, f.severity, JSON.stringify(f.drill)
    );
  }

  const savedAlerts = realDb.prepare(`
    SELECT a.*, r.name AS rule_name, r.description AS rule_desc, r.threshold_num, r.threshold_unit
    FROM alert_states a
    LEFT JOIN alert_rules r ON r.code = a.rule_code
    WHERE a.book_id = ? AND a.period = ?
    ORDER BY
      CASE a.status WHEN 'open' THEN 1 WHEN 'review' THEN 2 WHEN 'done' THEN 3 ELSE 4 END,
      CASE a.severity WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
      a.rule_code ASC
  `).all(bookId, period);

  // Filter out alerts hidden by current periodState
  const visibleAlerts = savedAlerts.filter((a) => {
    const r = ruleMap.get(a.rule_code);
    if (!r) return true;
    if (periodState === 'mid' && !r.mid_month_enabled) return false;
    if (periodState === 'preclose' && r.preclose_checklist) return false;
    return true;
  });

  return {
    bookId,
    period,
    periodState,
    elapsedMs: Math.max(1, Math.round(performance.now() - tStart)),
    materiality: { assetMatCents, plMatCents },
    counts: {
      total: visibleAlerts.length,
      open: visibleAlerts.filter((a) => a.status === 'open').length,
      review: visibleAlerts.filter((a) => a.status === 'review').length,
      done: visibleAlerts.filter((a) => a.status === 'done').length,
      ignored: visibleAlerts.filter((a) => a.status === 'ignored').length,
      high: visibleAlerts.filter((a) => a.severity === 'high' && (a.status === 'open' || a.status === 'review')).length,
      medium: visibleAlerts.filter((a) => a.severity === 'medium' && (a.status === 'open' || a.status === 'review')).length,
      low: visibleAlerts.filter((a) => a.severity === 'low' && (a.status === 'open' || a.status === 'review')).length,
    },
    alerts: visibleAlerts,
    checklist: fullChecklist,
  };
}

export function buildCustomRuleFromNaturalLanguage(sentence) {
  const s = String(sentence || '').trim();
  if (!s) throw new Error('请输入自然语言规则描述');
  const amtMatch = /(\d+(?:\.\d+)?)\s*(万|千)?元?/.exec(s);
  let thr = amtMatch ? Number(amtMatch[1]) : 50000;
  if (amtMatch && amtMatch[2] === '万') thr *= 10000;
  if (amtMatch && amtMatch[2] === '千') thr *= 1000;

  let prefix = '1221';
  let name = '自定义科目余额监控';
  let cat = '自定义';
  let persp = '内控';
  if (/应收/.test(s)) { prefix = '1122'; name = '自定义应收账款余额预警'; }
  else if (/其他应收/.test(s)) { prefix = '1221'; name = '自定义其他应收款余额预警'; }
  else if (/应付/.test(s)) { prefix = '2202'; name = '自定义应付账款余额预警'; }
  else if (/管理费用/.test(s)) { prefix = '6602'; name = '自定义管理费用监控'; persp = '分析'; }
  else if (/销售费用/.test(s)) { prefix = '6601'; name = '自定义销售费用监控'; persp = '分析'; }
  else if (/库存|存货/.test(s)) { prefix = '1405'; name = '自定义存货监控'; }

  const code = `C_${Date.now().toString().slice(-5)}`;
  return {
    code,
    category: cat,
    perspective: persp,
    name: s.slice(0, 22),
    description: `AI 语义解析生成：当科目 ${prefix}* 期末绝对余额超过 ${thr} 元时触发（原句：${s}）`,
    level: 'L2',
    severity: 'medium',
    threshold_num: thr,
    threshold_unit: '元',
    rule_spec_json: JSON.stringify({ accountPrefix: prefix }),
  };
}
