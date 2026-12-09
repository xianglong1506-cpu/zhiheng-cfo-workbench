import fs from 'node:fs';
import path from 'node:path';
import { realDb, normalizeCents } from './db.mjs';
import { buildXlsx } from './xlsx-docx.mjs';
import { parseAndValidateImport, commitImport } from './importer.mjs';
import { runAlertsForBookPeriod } from './alert-engine.mjs';
import { syncMaskedDb } from './ai-desensitizer.mjs';

const OUT_DIR = '/Users/longxiang/.gemini/项目库/财务总监工作台调研/真实测试样本/吉利百矿本部_11个月全套模拟表';

const PERIODS_10 = [
  '2026-01', '2026-02', '2026-03', '2026-04', '2026-05',
  '2026-06', '2026-07', '2026-08', '2026-09', '2026-10',
];
const PERIODS_11 = [...PERIODS_10, '2026-11'];

// 集团本部 6 个部门
const DEPTS = ['集团办公室', '财务数字化部', '运营管理部', '供应链中心', '安全环保部', '人力资源部'];
// 8 家内部/外部客户（用于 1122001 应收款辅助 & 收入挂接）
const CUSTOMERS = [
  { code: 'KH_BK01', name: '广西百矿铝业有限公司' },
  { code: 'KH_BK02', name: '广西德保百矿发电有限公司' },
  { code: 'KH_BK03', name: '广西百矿氧化铝有限公司' },
  { code: 'KH_BK04', name: '广西田林百矿铝业有限公司' },
  { code: 'KH_BK05', name: '百色百矿发电有限公司' },
  { code: 'KH_BK06', name: '广西东怀矿业有限责任公司' },
  { code: 'KH_BK07', name: '广西百铭新材料有限公司' },
  { code: 'KH_BK08', name: '广西百捷贸易有限公司' }, // 含预收贷方余额演示重分类
];
// 7 家总部服务供应商
const SUPPLIERS = [
  { code: 'GYS_BK01', name: '浪潮通用软件有限公司' }, // 含预付借方余额演示重分类
  { code: 'GYS_BK02', name: '百色智联信息科技公司' },
  { code: 'GYS_BK03', name: '南宁德信会计师事务所' },
  { code: 'GYS_BK04', name: '广西桂能物业服务有限公司' },
  { code: 'GYS_BK05', name: '百色骏达商旅服务公司' },
  { code: 'GYS_BK06', name: '广西鑫源办公设备公司' },
  { code: 'GYS_BK07', name: '广西华通工程咨询有限公司' },
];

const CENTS = (yuan) => Math.round(yuan * 100);
const YUAN_STR = (cents) => (normalizeCents(cents) / 100).toFixed(2);

/**
 * 保证「吉利百矿集团有限公司(本部)」(code='9438') 拥有 2026-01 至 2026-11 全套科目余额表、
 * 辅助核算余额表与 1-10 月序时账（同时 100% 完整保留 2026-11 真实序时账 2,386 行）。
 */
export async function ensureBaikuang11mSeeded({ force = false } = {}) {
  const book = realDb.prepare("SELECT * FROM books WHERE code = '9438'").get();
  if (!book) return { skipped: true, reason: 'book_9438_not_found' };

  const existingTbPeriods = realDb.prepare(
    'SELECT COUNT(DISTINCT period) AS c FROM trial_balances WHERE book_id = ?'
  ).get(book.id).c;
  if (!force && existingTbPeriods >= 11) {
    return { skipped: true, reason: 'already_11_months' };
  }

  // 读取数据库内已有的 2026-11 真实序时账汇总，绝不覆盖 2026-11 journal_entries
  const novJeAgg = realDb.prepare(`
    SELECT account_code, MAX(account_name) AS account_name,
           SUM(debit_cents) AS dr, SUM(credit_cents) AS cr
    FROM journal_entries
    WHERE book_id = ? AND period = '2026-11'
    GROUP BY account_code
    ORDER BY account_code ASC
  `).all(book.id);

  if (!novJeAgg.length) {
    return { skipped: true, reason: 'nov_real_je_missing' };
  }

  // 全部科目目录（覆盖 11 月真实序时账全部末级科目 + 集团总部标准资产/权益/成本研发科目）
  const accountNames = new Map([
    ['1002001', '农村合作银行'],
    ['1002003', '工商银行'],
    ['1002009', '交通银行'],
    ['1002010', '广西北部湾银行'],
    ['1002014', '浦发银行'],
    ['1002027', '广发银行'],
    ['1002032', '建设银行'],
    ['1121001', '银行承兑汇票'],
    ['1122001', '应收款'],
    ['1131', '应收股利'],
    ['1221001', '单位往来'],
    ['1221002', '个人往来'],
    ['1511', '长期股权投资'],
    ['1601001', '房屋建筑物'],
    ['1601004', '运输设备'],
    ['1601005', '办公设备及电子设备'],
    ['1602001', '房屋建筑物'],
    ['1602002', '机器设备'],
    ['1602004', '运输设备'],
    ['1602005', '办公设备及电子设备'],
    ['1602007', '工具、仪器'],
    ['1602008', '构筑物'],
    ['1602009', '其他'],
    ['1606', '固定资产清理'],
    ['1701001', '土地使用权'],
    ['1701003', '软件'],
    ['1702001', '土地使用权'],
    ['1702003', '软件'],
    ['1801005', '房屋改造'],
    ['1802005', '房屋改造'],
    ['1902', '其他非流动资产'],
    ['2001', '短期借款'],
    ['2202001', '应付款'],
    ['2202002', '暂估款'],
    ['220200301', '投标保证金'],
    ['220200302', '履约保证金'],
    ['22110010101', '工资'],
    ['22110010102', '补贴（含高温补贴、津贴）'],
    ['22110010103', '年终奖金'],
    ['22110010202', '房租水电费'],
    ['22110010206', '团建费'],
    ['22110010299', '其他福利费'],
    ['22110010301', '医疗保险费'],
    ['22110010302', '工伤保险费'],
    ['221100104', '住房公积金'],
    ['221100106', '职工教育经费'],
    ['22110010701', '保健费'],
    ['22110010702', '实物发放'],
    ['221100201', '基本养老保险'],
    ['221100202', '失业保险费'],
    ['2211003', '辞退福利'],
    ['22210010101', '进项税额'],
    ['22210010102', '已交税金'],
    ['2221001010401', '已开票'],
    ['2221001010402', '未开票'],
    ['22210010105', '进项税额转出'],
    ['22210010201', '一般计税'],
    ['22210010501', '确认待认证进项税'],
    ['22210010502', '暂估待认证进项税'],
    ['2221005', '城市维护建设税'],
    ['2221006', '教育费附加'],
    ['2221009', '个人所得税'],
    ['2221010', '房产税'],
    ['2221011', '土地使用税'],
    ['2221016', '地方教育费附加'],
    ['223100205', '建设银行'],
    ['223100208', '兴业银行'],
    ['223100211', '广西北部湾银行'],
    ['223100225', '桂林银行'],
    ['223100226', '农村商业银行'],
    ['2231003', '非银行类金融机构借款'],
    ['2232', '应付股利'],
    ['2241001', '单位往来'],
    ['2241004', '代扣代缴'],
    ['2401', '递延收益'],
    ['2501', '长期借款'],
    ['4001', '实收资本'],
    ['4002', '资本公积'],
    ['4101', '盈余公积'],
    ['4103', '本年利润'],
    ['4104003', '现金股利或利润'],
    ['410400502', '未分配利润'],
    ['605100104', '技术服务收入'],
    ['605100206', '标书费收入'],
    ['605100220', '食堂收入'],
    ['6062', '其他收益'],
    ['6402', '其他业务成本'],
    ['6403004', '教育费附加'],
    ['6403011', '土地使用税'],
    ['660200101', '工资'],
    ['660200102', '补贴（含高温补贴、津贴）'],
    ['660200301', '保健费'],
    ['660200302', '实物发放'],
    ['660200399', '其他福利费'],
    ['660200401', '养老保险费'],
    ['660200403', '医疗保险费'],
    ['660200404', '工伤保险费'],
    ['660200406', '住房公积金'],
    ['6602008', '职工教育经费'],
    ['6602010', '招聘费'],
    ['6602013', '办公费'],
    ['6602017', '会务费'],
    ['660201801', '差旅住宿费'],
    ['660201802', '差旅交通费'],
    ['660201803', '差旅补助费'],
    ['660201901', '招待用餐'],
    ['660201902', '招待用酒'],
    ['660201905', '招待住宿'],
    ['660201999', '其他招待费'],
    ['6602020', '通讯费'],
    ['6602021', '中介机构费'],
    ['660202201', '车辆用油/电'],
    ['660202204', '其他车辆费用'],
    ['6602023', '修理费'],
    ['660203202', '食堂后勤劳务'],
    ['660203299', '其他劳务'],
    ['6602094', '固定资产折旧费'],
    ['6602096', '无形资产摊销'],
    ['6602097', '长期待摊费用摊销'],
    ['660300401', '银行借款利息支出'],
    ['660300402', '票证费用支出'],
    ['6603005', '手续费支出（不含贴现手续费）'],
    ['6603099', '其他财务费用'],
    ['6604', '研发费用'],
  ]);
  for (const r of novJeAgg) {
    if (!accountNames.has(r.account_code)) accountNames.set(r.account_code, r.account_name);
  }

  // 2026-01-01 期初净余额（正数表示借方余额，负数表示贷方余额；单位：分）
  const openNet = new Map([
    // 货币资金合计 6.85 亿
    ['1002001', CENTS(42000000)],
    ['1002003', CENTS(128000000)],
    ['1002009', CENTS(95000000)],
    ['1002010', CENTS(115000000)],
    ['1002014', CENTS(78000000)],
    ['1002027', CENTS(62000000)],
    ['1002032', CENTS(165000000)],
    // 应收票据/应收款/应收股利/其他应收款
    ['1121001', CENTS(120000000)],
    ['1122001', CENTS(48500000)],
    ['1131', CENTS(50000000)], // 11月收回5000万后归零
    ['1221001', CENTS(3650000000)], // 子公司资金池借款 36.5 亿
    ['1221002', CENTS(138000)], // 个人借款 13.8 万（王建国12万+林志强1.8万）
    // 长期股权投资 38 亿
    ['1511', CENTS(3800000000)],
    // 固定资产及累计折旧
    ['1601001', CENTS(26000000)],
    ['1601004', CENTS(12500000)],
    ['1601005', CENTS(8300000)],
    ['1602001', -CENTS(4800000)],
    ['1602002', -CENTS(2600000)],
    ['1602004', -CENTS(2400000)],
    ['1602005', -CENTS(1450000)],
    ['1602007', -CENTS(650000)],
    ['1602008', -CENTS(380000)],
    ['1602009', -CENTS(120000)],
    ['1606', 0],
    // 无形资产、长期待摊及非流动资产
    ['1701001', CENTS(32000000)],
    ['1701003', CENTS(9800000)],
    ['1702001', -CENTS(6800000)],
    ['1702003', -CENTS(2800000)],
    ['1801005', CENTS(2400000)],
    ['1802005', -CENTS(850000)],
    ['1902', CENTS(12000000)],
    // 负债
    ['2001', -CENTS(450000000)],
    ['2202001', -CENTS(24800000)],
    ['2202002', -CENTS(4200000)],
    ['220200301', -CENTS(5600000)],
    ['220200302', -CENTS(1800000)],
    ['22110010101', -CENTS(4150000)],
    ['22110010102', -CENTS(350000)],
    ['22110010103', -CENTS(1200000)],
    ['22110010202', 0],
    ['22110010206', 0],
    ['22110010299', -CENTS(180000)],
    ['22110010301', -CENTS(260000)],
    ['22110010302', -CENTS(40000)],
    ['221100104', -CENTS(450000)],
    ['221100106', -CENTS(120000)],
    ['22110010701', 0],
    ['22110010702', 0],
    ['221100201', -CENTS(550000)],
    ['221100202', -CENTS(30000)],
    ['2211003', -CENTS(80000)],
    // 应交税费
    ['22210010101', 0],
    ['22210010102', 0],
    ['2221001010401', 0],
    ['2221001010402', 0],
    ['22210010105', 0],
    ['22210010201', -CENTS(950000)],
    ['22210010501', CENTS(120000)],
    ['22210010502', -CENTS(80000)],
    ['2221005', -CENTS(160000)],
    ['2221006', -CENTS(70000)],
    ['2221009', -CENTS(380000)],
    ['2221010', -CENTS(110000)],
    ['2221011', -CENTS(240000)],
    ['2221016', -CENTS(45000)],
    // 应付利息（兴业银行留足余额覆盖 11 月借方 112.67万）
    ['223100205', -CENTS(1350000)],
    ['223100208', -CENTS(2400000)],
    ['223100211', -CENTS(280000)],
    ['223100225', -CENTS(620000)],
    ['223100226', -CENTS(680000)],
    ['2231003', -CENTS(220000)],
    ['2232', 0],
    ['2241001', -CENTS(1180000000)],
    ['2241004', -CENTS(850000)],
    ['2401', -CENTS(2200000)],
    ['2501', -CENTS(600000000)],
    // 所有者权益
    ['4001', -CENTS(2000000000)],
    ['4002', -CENTS(850000000)],
    ['4101', -CENTS(420000000)],
    ['4103', 0],
    ['4104003', 0],
  ]);

  // 确保全部科目都出现在 openNet
  for (const code of accountNames.keys()) {
    if (!openNet.has(code)) openNet.set(code, 0);
  }
  // 410400502 未分配利润倒挤平衡，使期初总借 = 总贷
  let sumExclRetained = 0;
  for (const [k, v] of openNet.entries()) {
    if (k !== '410400502') sumExclRetained = normalizeCents(sumExclRetained + v);
  }
  openNet.set('410400502', normalizeCents(-sumExclRetained));

  // 1-10 月业务节奏（贴合百矿总部：2月春节略低，年中及下半年逐步抬升，平滑衔接11月 977.12万）
  const monthlyProfile = [
    { rev: 9120000, cost: 580000, rd: 185000, finInt: -1650000, poolIn: 180000000, poolOut: 145000000, weekendDay: null },
    { rev: 8360000, cost: 510000, rd: 162000, finInt: -1580000, poolIn: 120000000, poolOut: 110000000, weekendDay: null },
    { rev: 9540000, cost: 620000, rd: 210000, finInt: -1720000, poolIn: 240000000, poolOut: 210000000, weekendDay: null },
    { rev: 9380000, cost: 595000, rd: 198000, finInt: -1690000, poolIn: 210000000, poolOut: 195000000, weekendDay: null },
    { rev: 9850000, cost: 640000, rd: 225000, finInt: -1760000, poolIn: 260000000, poolOut: 230000000, weekendDay: null },
    { rev: 10420000, cost: 690000, rd: 248000, finInt: -1820000, poolIn: 310000000, poolOut: 275000000, weekendDay: null },
    { rev: 9920000, cost: 650000, rd: 218000, finInt: -1750000, poolIn: 255000000, poolOut: 225000000, weekendDay: '2026-07-18' }, // 周六记账演示预警
    { rev: 10180000, cost: 665000, rd: 230000, finInt: -1790000, poolIn: 280000000, poolOut: 250000000, weekendDay: null },
    { rev: 10850000, cost: 720000, rd: 258000, finInt: -1880000, poolIn: 330000000, poolOut: 290000000, weekendDay: '2026-09-19' }, // 周六记账演示预警
    { rev: 9640000, cost: 625000, rd: 212000, finInt: -1710000, poolIn: 245000000, poolOut: 220000000, weekendDay: null },
  ];

  // 辅助核算初始余额（精确与 openNet 对齐）
  const makeAuxSplit = (totalCents, weights, fixedItems = []) => {
    const fixedSum = fixedItems.reduce((s, x) => normalizeCents(s + x.cents), 0);
    const remTotal = normalizeCents(totalCents - fixedSum);
    let left = remTotal;
    const res = [];
    for (let i = 0; i < weights.length; i++) {
      const isLast = i === weights.length - 1;
      const val = isLast ? left : normalizeCents(Math.round(remTotal * weights[i].w));
      left = normalizeCents(left - val);
      res.push({ code: weights[i].code, name: weights[i].name, cents: val });
    }
    return [...res, ...fixedItems];
  };

  let curAux1122 = makeAuxSplit(openNet.get('1122001'), [
    { code: CUSTOMERS[0].code, name: CUSTOMERS[0].name, w: 0.28 },
    { code: CUSTOMERS[1].code, name: CUSTOMERS[1].name, w: 0.21 },
    { code: CUSTOMERS[2].code, name: CUSTOMERS[2].name, w: 0.17 },
    { code: CUSTOMERS[3].code, name: CUSTOMERS[3].name, w: 0.14 },
    { code: CUSTOMERS[4].code, name: CUSTOMERS[4].name, w: 0.10 },
    { code: CUSTOMERS[5].code, name: CUSTOMERS[5].name, w: 0.06 },
    { code: CUSTOMERS[6].code, name: CUSTOMERS[6].name, w: 1.00 }, // last takes remainder
  ].map((x, idx, arr) => idx === arr.length - 1 ? x : x), [{ code: CUSTOMERS[7].code, name: CUSTOMERS[7].name, cents: -CENTS(1850000) }]);
  // Fix last weight remainder properly:
  {
    const fixedSum = -CENTS(1850000);
    const remTotal = normalizeCents(openNet.get('1122001') - fixedSum);
    const ws = [0.26, 0.20, 0.16, 0.13, 0.11, 0.08, 0.06];
    let left = remTotal;
    curAux1122 = CUSTOMERS.slice(0, 7).map((c, idx) => {
      const v = idx === 6 ? left : Math.round(remTotal * ws[idx]);
      left = normalizeCents(left - v);
      return { code: c.code, name: c.name, cents: v };
    });
    curAux1122.push({ code: CUSTOMERS[7].code, name: CUSTOMERS[7].name, cents: fixedSum });
  }

  // 2202001 应付款（贷方余额为负数，其中 GYS_BK01 含 +68万 借方预付余额演示重分类）
  let curAux2202;
  {
    const fixedSum = CENTS(680000); // 借方余额
    const remTotal = normalizeCents(openNet.get('2202001') - fixedSum); // 负数
    const ws = [0.28, 0.22, 0.18, 0.14, 0.10, 0.08];
    let left = remTotal;
    curAux2202 = [{ code: SUPPLIERS[0].code, name: SUPPLIERS[0].name, cents: fixedSum }];
    SUPPLIERS.slice(1).forEach((s, idx) => {
      const v = idx === 5 ? left : Math.round(remTotal * ws[idx]);
      left = normalizeCents(left - v);
      curAux2202.push({ code: s.code, name: s.name, cents: v });
    });
  }

  // 1221001 单位往来 (6 家子公司资金池借款)
  let curAux1221 = (() => {
    const ws = [0.27, 0.22, 0.19, 0.14, 0.10, 0.08];
    const tot = openNet.get('1221001');
    let left = tot;
    return CUSTOMERS.slice(0, 6).map((c, idx) => {
      const v = idx === 5 ? left : Math.round(tot * ws[idx]);
      left = normalizeCents(left - v);
      return { code: c.code, name: c.name, cents: v };
    });
  })();

  // 1221002 个人往来
  let curAuxPerson = [
    { code: 'YG_001', name: '王建国', cents: CENTS(120000) },
    { code: 'YG_002', name: '林志强', cents: CENTS(18000) },
  ];

  // 2241001 单位往来 (5 家子公司归集存款，负数为贷余)
  let curAux2241 = (() => {
    const ws = [0.30, 0.25, 0.20, 0.15, 0.10];
    const tot = openNet.get('2241001');
    let left = tot;
    return CUSTOMERS.slice(0, 5).map((c, idx) => {
      const v = idx === 4 ? left : Math.round(tot * ws[idx]);
      left = normalizeCents(left - v);
      return { code: c.code, name: c.name, cents: v };
    });
  })();

  const tbExcelRows = [
    ['吉利百矿集团有限公司(本部) 2026年01-11月 科目余额表'],
    ['会计期间', '科目编码', '科目名称', '期初借方', '期初贷方', '本期借方', '本期贷方', '期末借方', '期末贷方'],
  ];
  const auxExcelRows = [
    ['吉利百矿集团有限公司(本部) 2026年01-11月 辅助核算余额表'],
    ['会计期间', '科目编码', '科目名称', '辅助维度', '辅助项编码', '辅助项名称', '期初借方', '期初贷方', '本期借方', '本期贷方', '期末借方', '期末贷方'],
  ];
  const jeExcelRows = [
    ['吉利百矿集团有限公司(本部) 2026年01-10月 序时账'],
    ['会计期间', '凭证日期', '凭证字号', '分录行号', '摘要', '科目编码', '科目名称', '一级科目编号', '一级科目名称', '借方金额', '贷方金额', '辅助核算-客户', '辅助核算-供应商', '辅助核算-人员', '辅助核算-部门', '制单人', '审核人'],
  ];

  let curOpen = new Map(openNet);

  // 生成 1-10 月凭证及余额表
  for (let pi = 0; pi < PERIODS_10.length; pi++) {
    const p = PERIODS_10[pi];
    const prof = monthlyProfile[pi];
    const vouchers = [];
    let vIdx = 1;

    const pushV = (date, summary, lines, opts = {}) => {
      const vno = String(10001 + pi * 100 + vIdx++);
      let sumDr = 0, sumCr = 0;
      lines.forEach((l, li) => {
        sumDr = normalizeCents(sumDr + (l.dr || 0));
        sumCr = normalizeCents(sumCr + (l.cr || 0));
        vouchers.push({
          period: p,
          date,
          vno,
          lineNo: li + 1,
          summary,
          code: l.code,
          name: accountNames.get(l.code) || l.code,
          dr: normalizeCents(l.dr || 0),
          cr: normalizeCents(l.cr || 0),
          cust: l.cust || '',
          sup: l.sup || '',
          per: l.per || '',
          dept: l.dept || '',
          maker: opts.maker || '张敏',
          checker: opts.checker || '李财务',
        });
      });
      if (sumDr !== sumCr) {
        throw new Error(`构造凭证不平 ${p} ${vno} ${summary}: dr=${sumDr}, cr=${sumCr}`);
      }
    };

    // 1. 按客户确认技术服务收入、标书费收入与食堂收入 (共 6 张凭证)
    const totalRev = CENTS(prof.rev);
    const feeTender = CENTS(2600 + pi * 180);
    const feeCanteen = CENTS(420 + pi * 15);
    const techRevTotal = normalizeCents(totalRev - feeTender - feeCanteen);
    const custWeights = [0.24, 0.19, 0.16, 0.14, 0.11, 0.09, 0.07];
    let leftRev = techRevTotal;
    const revByCust = [];
    for (let ci = 0; ci < 7; ci++) {
      const amt = ci === 6 ? leftRev : Math.round(techRevTotal * custWeights[ci]);
      leftRev = normalizeCents(leftRev - amt);
      revByCust.push({ cust: CUSTOMERS[ci], amt });
      const day = String(6 + ci * 3).padStart(2, '0');
      pushV(`${p}-${day}`, `确认${CUSTOMERS[ci].name}集团技术服务收入`, [
        { code: '1122001', dr: amt, cust: CUSTOMERS[ci].name, dept: DEPTS[ci % DEPTS.length] },
        { code: '605100104', cr: amt, cust: CUSTOMERS[ci].name, dept: DEPTS[ci % DEPTS.length] },
      ]);
    }
    pushV(`${p}-18`, '收取项目招标标书费及食堂收入', [
      { code: '1002032', dr: feeTender + feeCanteen, dept: '集团办公室' },
      { code: '605100206', cr: feeTender, dept: '供应链中心' },
      { code: '605100220', cr: feeCanteen, dept: '集团办公室' },
    ]);

    // 2. 收到客户技术服务回款（约回款 96%）
    let totalCollected = 0;
    const colByCust = new Map();
    for (let ci = 0; ci < 7; ci++) {
      const colAmt = Math.round(revByCust[ci].amt * 0.96);
      colByCust.set(CUSTOMERS[ci].code, colAmt);
      totalCollected = normalizeCents(totalCollected + colAmt);
    }
    pushV(`${p}-22`, '收到子公司及客户技术服务费回款', [
      { code: '1002003', dr: Math.round(totalCollected * 0.5) },
      { code: '1002032', dr: totalCollected - Math.round(totalCollected * 0.5) },
      ...revByCust.map((r) => ({ code: '1122001', cr: colByCust.get(r.cust.code), cust: r.cust.name })),
    ]);

    // 3. 采购集团数字化与技术咨询服务（挂供应商 & 部门）
    const costCents = CENTS(prof.cost);
    const rdCents = CENTS(prof.rd);
    pushV(`${p}-12`, '采购数字化系统运维及技术外包服务', [
      { code: '6402', dr: costCents, sup: SUPPLIERS[1].name, dept: '财务数字化部' },
      { code: '6604', dr: rdCents, sup: SUPPLIERS[0].name, dept: '财务数字化部' },
      { code: '2202001', cr: costCents, sup: SUPPLIERS[1].name, dept: '财务数字化部' },
      { code: '2202001', cr: rdCents, sup: SUPPLIERS[0].name, dept: '财务数字化部' },
    ]);

    // 4. 支付供应商服务款
    const paySup1 = Math.round(costCents * 0.92);
    const paySup0 = Math.round(rdCents * 0.90);
    const payOther = CENTS(1250000);
    pushV(prof.weekendDay || `${p}-16`, '支付集团信息化及专业咨询服务费', [
      { code: '2202001', dr: paySup1, sup: SUPPLIERS[1].name },
      { code: '2202001', dr: paySup0, sup: SUPPLIERS[0].name },
      { code: '2202001', dr: payOther, sup: SUPPLIERS[2].name },
      { code: '1002009', cr: paySup1 + paySup0 + payOther },
    ]);

    // 5. 计提并分部门列支工资、五险一金与福利费
    const wageTotal = CENTS(4050000 + (pi % 4) * 45000);
    const deptWeights = [0.16, 0.22, 0.20, 0.15, 0.14, 0.13];
    let leftWage = wageTotal;
    const wageByDept = DEPTS.map((d, idx) => {
      const w = idx === 5 ? leftWage : Math.round(wageTotal * deptWeights[idx]);
      leftWage = normalizeCents(leftWage - w);
      return { dept: d, amt: w };
    });
    const pension = Math.round(wageTotal * 0.13);
    const housing = Math.round(wageTotal * 0.10);
    const medical = Math.round(wageTotal * 0.06);
    const welfare = CENTS(245000);
    const laborOut = CENTS(1480000);
    const subsidy = CENTS(195000);
    pushV(`${p}-25`, '计提本月总部各部门薪酬及社保公积金', [
      ...wageByDept.map((x) => ({ code: '660200101', dr: x.amt, dept: x.dept })),
      { code: '660200102', dr: subsidy, dept: '人力资源部' },
      { code: '660200401', dr: pension, dept: '人力资源部' },
      { code: '660200406', dr: housing, dept: '人力资源部' },
      { code: '660200403', dr: medical, dept: '人力资源部' },
      { code: '660200399', dr: welfare, dept: '集团办公室' },
      { code: '22110010101', cr: wageTotal },
      { code: '22110010102', cr: subsidy },
      { code: '221100201', cr: pension },
      { code: '221100104', cr: housing },
      { code: '22110010301', cr: medical },
      { code: '22110010299', cr: welfare },
    ]);

    // 发放上月薪酬与缴纳社保
    pushV(`${p}-10`, '发放总部员工薪酬及代缴五险一金', [
      { code: '22110010101', dr: wageTotal },
      { code: '22110010102', dr: subsidy },
      { code: '221100201', dr: pension },
      { code: '221100104', dr: housing },
      { code: '22110010301', dr: medical },
      { code: '22110010299', dr: welfare },
      { code: '1002003', cr: wageTotal + subsidy + pension + housing + medical + welfare },
    ]);

    // 6. 计提管理费用其他明细（外包劳务、差旅、招待、中介、办公等）
    const travel = CENTS(218000 + (pi % 3) * 18000);
    const ent = CENTS(88000 + (pi % 2) * 12000);
    const agency = CENTS(52000);
    const office = CENTS(56000);
    pushV(`${p}-26`, '列支总部劳务外包、差旅及中介办公费', [
      { code: '660203299', dr: laborOut, sup: SUPPLIERS[3].name, dept: '集团办公室' },
      { code: '660201801', dr: travel, sup: SUPPLIERS[4].name, dept: '运营管理部', per: '陈明' },
      { code: '660201901', dr: ent, dept: '集团办公室', per: '黄晓燕' },
      { code: '6602021', dr: agency, sup: SUPPLIERS[2].name, dept: '财务数字化部' },
      { code: '6602013', dr: office, sup: SUPPLIERS[5].name, dept: '集团办公室' },
      { code: '2202001', cr: laborOut + travel + agency + office, sup: SUPPLIERS[3].name },
      { code: '1002010', cr: ent },
    ]);

    // 7. 计提固定资产折旧、无形资产摊销、长期待摊摊销及递延收益摊销
    const depAmt = CENTS(117733.63);
    const amortIntang = CENTS(104357.25);
    const amortLong = CENTS(1712.54);
    const defInc = CENTS(40170.06);
    pushV(`${p}-28`, '计提本月折旧、摊销及政府补助递延收益分摊', [
      { code: '6602094', dr: depAmt, dept: '集团办公室' },
      { code: '6602096', dr: amortIntang, dept: '财务数字化部' },
      { code: '6602097', dr: amortLong, dept: '集团办公室' },
      { code: '1602004', cr: CENTS(37318.57) },
      { code: '1602005', cr: CENTS(18741.49) },
      { code: '1602002', cr: CENTS(12771.99) },
      { code: '1602007', cr: CENTS(34192.96) },
      { code: '1602008', cr: CENTS(9872.19) },
      { code: '1602001', cr: CENTS(4043.04) },
      { code: '1602009', cr: CENTS(793.39) },
      { code: '1702001', cr: CENTS(83985.52) },
      { code: '1702003', cr: CENTS(20371.73) },
      { code: '1802005', cr: amortLong },
    ]);
    pushV(`${p}-28`, '摊销递延收益确认其他收益', [
      { code: '2401', dr: defInc },
      { code: '6062', cr: defInc },
    ]);

    // 8. 税金及附加 + 利息收支
    const taxLand = CENTS(36200.91);
    const taxEdu = CENTS(58500 + pi * 1200);
    pushV(`${p}-28`, '计提并缴纳本月税金及附加', [
      { code: '6403011', dr: taxLand },
      { code: '6403004', dr: taxEdu },
      { code: '2221011', cr: taxLand },
      { code: '2221006', cr: taxEdu },
    ]);
    pushV(`${p}-15`, '缴纳税金及附加', [
      { code: '2221011', dr: taxLand },
      { code: '2221006', dr: taxEdu },
      { code: '1002014', cr: taxLand + taxEdu },
    ]);

    const bankIntExp = CENTS(1312322.92);
    const ticketFee = CENTS(320000);
    const intIncome = CENTS(Math.abs(prof.finInt)); // 财务费用贷方利息收入（负借方）
    pushV(`${p}-27`, '计提银行借款利息支出、票证费及资金池存款利息收入', [
      { code: '660300401', dr: bankIntExp },
      { code: '660300402', dr: ticketFee },
      { code: '6603099', dr: -intIncome }, // 红字借方符合用友/浪潮习惯
      { code: '223100205', cr: bankIntExp },
      { code: '1002032', cr: ticketFee },
      { code: '1002010', dr: intIncome },
    ]);

    // 9. 集团资金池归集与下拨（模拟子公司资金往来）
    const pIn = CENTS(prof.poolIn);
    const pOut = CENTS(prof.poolOut);
    pushV(`${p}-14`, '集团资金池：归集下属子公司资金及拨付往来款', [
      { code: '1002032', dr: pIn },
      { code: '2241001', cr: pIn, sup: CUSTOMERS[0].name },
      { code: '1221001', dr: pOut, cust: CUSTOMERS[1].name },
      { code: '1002003', cr: pOut },
    ]);
    pushV(`${p}-24`, '集团资金池：收回子公司往来借款并退回归集资金', [
      { code: '1002003', dr: pOut - CENTS(15000000) },
      { code: '1221001', cr: pOut - CENTS(15000000), cust: CUSTOMERS[1].name },
      { code: '2241001', dr: pIn - CENTS(18000000), sup: CUSTOMERS[0].name },
      { code: '1002032', cr: pIn - CENTS(18000000) },
    ]);

    // 10. 2 张结转损益凭证
    const pnlAgg = new Map();
    for (const v of vouchers) {
      if (/^6/.test(v.code)) {
        pnlAgg.set(v.code, normalizeCents((pnlAgg.get(v.code) || 0) + v.dr - v.cr));
      }
    }
    const closeIncLines = [];
    let totInc = 0;
    const closeExpLines = [];
    let totExp = 0;
    for (const [code, netDr] of pnlAgg.entries()) {
      if (netDr < 0) {
        closeIncLines.push({ code, dr: -netDr });
        totInc = normalizeCents(totInc + (-netDr));
      } else if (netDr > 0) {
        closeExpLines.push({ code, cr: netDr });
        totExp = normalizeCents(totExp + netDr);
      }
    }
    if (closeIncLines.length) {
      pushV(`${p}-29`, '结转本期收入及收益类损益', [
        ...closeIncLines,
        { code: '4103', cr: totInc },
      ]);
    }
    if (closeExpLines.length) {
      pushV(`${p}-29`, '结转本期成本及费用类损益', [
        { code: '4103', dr: totExp },
        ...closeExpLines,
      ]);
    }

    // 写入序时账 Excel 行并聚合本月 TB 发生额
    const perDr = new Map();
    const perCr = new Map();
    for (const v of vouchers) {
      jeExcelRows.push([
        v.period, v.date, v.vno, v.lineNo, v.summary,
        v.code, v.name, v.code.slice(0, 4), accountNames.get(v.code.slice(0, 4)) || v.name,
        YUAN_STR(v.dr), YUAN_STR(v.cr), v.cust, v.sup, v.per, v.dept, v.maker, v.checker,
      ]);
      perDr.set(v.code, normalizeCents((perDr.get(v.code) || 0) + v.dr));
      perCr.set(v.code, normalizeCents((perCr.get(v.code) || 0) + v.cr));
    }

    // 生成本月 TB 行并滚算下月期初
    const nextOpen = new Map();
    for (const code of accountNames.keys()) {
      const o = curOpen.get(code) || 0;
      const d = perDr.get(code) || 0;
      const c = perCr.get(code) || 0;
      const e = normalizeCents(o + d - c);
      nextOpen.set(code, e);
      if (o === 0 && d === 0 && c === 0 && e === 0) continue;
      tbExcelRows.push([
        p, code, accountNames.get(code) || code,
        o > 0 ? YUAN_STR(o) : '0.00',
        o < 0 ? YUAN_STR(-o) : '0.00',
        YUAN_STR(d),
        YUAN_STR(c),
        e > 0 ? YUAN_STR(e) : '0.00',
        e < 0 ? YUAN_STR(-e) : '0.00',
      ]);
    }

    // 同步生成本月辅助核算余额表行（精确对齐 TB 发生与期末）
    const pushAuxGroup = (accCode, dim, auxList, deltaByIdx) => {
      const tbDr = perDr.get(accCode) || 0;
      const tbCr = perCr.get(accCode) || 0;
      let sumDr = 0, sumCr = 0;
      auxList.forEach((item, idx) => {
        const delta = deltaByIdx(idx, item);
        const o = item.cents;
        const dr = delta.dr || 0;
        const cr = delta.cr || 0;
        const e = normalizeCents(o + dr - cr);
        item.cents = e;
        sumDr = normalizeCents(sumDr + dr);
        sumCr = normalizeCents(sumCr + cr);
        auxExcelRows.push([
          p, accCode, accountNames.get(accCode), dim, item.code, item.name,
          o > 0 ? YUAN_STR(o) : '0.00',
          o < 0 ? YUAN_STR(-o) : '0.00',
          YUAN_STR(dr), YUAN_STR(cr),
          e > 0 ? YUAN_STR(e) : '0.00',
          e < 0 ? YUAN_STR(-e) : '0.00',
        ]);
      });
      if (sumDr !== tbDr || sumCr !== tbCr) {
        throw new Error(`辅助核算 ${p} ${accCode} 与总账发生额不等: aux(${sumDr}/${sumCr}) vs tb(${tbDr}/${tbCr})`);
      }
    };

    pushAuxGroup('1122001', '客户', curAux1122, (idx, item) => {
      if (idx < 7) {
        return { dr: revByCust[idx].amt, cr: colByCust.get(item.code) || 0 };
      }
      return { dr: 0, cr: 0 };
    });

    pushAuxGroup('2202001', '供应商', curAux2202, (idx) => {
      if (idx === 0) return { dr: paySup0, cr: rdCents };
      if (idx === 1) return { dr: paySup1, cr: costCents };
      if (idx === 2) return { dr: payOther, cr: 0 };
      if (idx === 3) return { dr: 0, cr: laborOut + travel + agency + office };
      return { dr: 0, cr: 0 };
    });

    pushAuxGroup('1221001', '客户', curAux1221, (idx) => {
      if (idx === 1) return { dr: pOut, cr: pOut - CENTS(15000000) };
      return { dr: 0, cr: 0 };
    });

    pushAuxGroup('1221002', '人员', curAuxPerson, () => ({ dr: 0, cr: 0 }));

    pushAuxGroup('2241001', '供应商', curAux2241, (idx) => {
      if (idx === 0) return { dr: pIn - CENTS(18000000), cr: pIn };
      return { dr: 0, cr: 0 };
    });

    // 660200101 工资按部门列支（含结转转出至第 0 个部门或按比例结转）
    wageByDept.forEach((w, idx) => {
      auxExcelRows.push([
        p, '660200101', '工资', '部门', `BM_0${idx + 1}`, w.dept,
        '0.00', '0.00', YUAN_STR(w.amt), YUAN_STR(w.amt), '0.00', '0.00',
      ]);
    });

    curOpen = nextOpen;
  }

  // 生成 2026-11 月科目余额表（以 10 月末为期初，发生额严格取 2026-11 真实序时账聚合）
  const novMap = new Map(novJeAgg.map((r) => [r.account_code, { dr: normalizeCents(r.dr), cr: normalizeCents(r.cr) }]));
  for (const code of accountNames.keys()) {
    const o = curOpen.get(code) || 0;
    const nov = novMap.get(code) || { dr: 0, cr: 0 };
    const e = normalizeCents(o + nov.dr - nov.cr);
    if (o === 0 && nov.dr === 0 && nov.cr === 0 && e === 0) continue;
    tbExcelRows.push([
      '2026-11', code, accountNames.get(code) || code,
      o > 0 ? YUAN_STR(o) : '0.00',
      o < 0 ? YUAN_STR(-o) : '0.00',
      YUAN_STR(nov.dr),
      YUAN_STR(nov.cr),
      e > 0 ? YUAN_STR(e) : '0.00',
      e < 0 ? YUAN_STR(-e) : '0.00',
    ]);
  }

  // 生成 2026-11 辅助核算余额表（期初 = 10 月末，发生额严格等于 2026-11 真实序时账对应科目发生额）
  const appendNovAux = (accCode, dim, auxList) => {
    const nov = novMap.get(accCode) || { dr: 0, cr: 0 };
    auxList.forEach((item, idx) => {
      const o = item.cents;
      const dr = idx === 0 ? nov.dr : 0;
      const cr = idx === 0 ? nov.cr : 0;
      const e = normalizeCents(o + dr - cr);
      item.cents = e;
      auxExcelRows.push([
        '2026-11', accCode, accountNames.get(accCode), dim, item.code, item.name,
        o > 0 ? YUAN_STR(o) : '0.00',
        o < 0 ? YUAN_STR(-o) : '0.00',
        YUAN_STR(dr), YUAN_STR(cr),
        e > 0 ? YUAN_STR(e) : '0.00',
        e < 0 ? YUAN_STR(-e) : '0.00',
      ]);
    });
  };
  appendNovAux('1122001', '客户', curAux1122);
  appendNovAux('2202001', '供应商', curAux2202);
  appendNovAux('1221001', '客户', curAux1221);
  appendNovAux('1221002', '人员', curAuxPerson);
  appendNovAux('2241001', '供应商', curAux2241);

  const novWageDr = novMap.get('660200101')?.dr || 0;
  const novWageWeights = [0.16, 0.22, 0.20, 0.15, 0.14, 0.13];
  let novLeft = novWageDr;
  DEPTS.forEach((d, idx) => {
    const w = idx === 5 ? novLeft : Math.round(novWageDr * novWageWeights[idx]);
    novLeft = normalizeCents(novLeft - w);
    auxExcelRows.push([
      '2026-11', '660200101', '工资', '部门', `BM_0${idx + 1}`, d,
      '0.00', '0.00', YUAN_STR(w), YUAN_STR(w), '0.00', '0.00',
    ]);
  });

  // 写出 3 份真实 Excel 文件并通过系统标准导入管线入库
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const files = [
    {
      name: '吉利百矿本部_科目余额表_2026年01-11月.xlsx',
      buf: buildXlsx([{ name: '科目余额表', rows: tbExcelRows }]),
      preset: '标准模板',
    },
    {
      name: '吉利百矿本部_辅助核算余额表_2026年01-11月.xlsx',
      buf: buildXlsx([{ name: '辅助核算余额表', rows: auxExcelRows }]),
      preset: '标准模板',
    },
    {
      name: '吉利百矿本部_序时账_2026年01-10月.xlsx',
      buf: buildXlsx([{ name: '序时账', rows: jeExcelRows }]),
      preset: '标准模板',
    },
  ];

  const importResults = [];
  for (const f of files) {
    const fPath = path.join(OUT_DIR, f.name);
    fs.writeFileSync(fPath, f.buf);
    const parsed = parseAndValidateImport(f.buf, f.name, book.id, { presetName: f.preset });
    if (!parsed.ok) {
      throw new Error(`${f.name} 硬校验未通过: ${JSON.stringify(parsed.gates)}`);
    }
    const committed = await commitImport(parsed, book.id, 'system_seed', { skipSnapshot: true });
    importResults.push({ file: f.name, path: fPath, kind: parsed.kind, stats: parsed.stats, gates: parsed.gates.length, committed });
  }

  // 更新 1-11 月为已结账，标记 real
  const states = {};
  for (const p of PERIODS_11) states[p] = 'closed';
  realDb.prepare("UPDATE books SET period_states_json = ?, data_origin = 'real' WHERE id = ?")
    .run(JSON.stringify(states), book.id);

  // 为 1-11 月逐月执行 55 条预警规则扫描，并同步物理脱敏库
  for (const p of PERIODS_11) {
    runAlertsForBookPeriod(book.id, p);
  }
  syncMaskedDb();

  return {
    skipped: false,
    bookId: book.id,
    periods: PERIODS_11,
    files: importResults,
  };
}
