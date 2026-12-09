window.ZHViews = (() => {
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const fmt = (cents, opts = {}) => {
    const unit = opts.unit || 'yuan';
    const dec = opts.decimals !== undefined ? Number(opts.decimals) : 2;
    const th = opts.thousands !== false;
    let c = Math.round(Number(cents || 0));
    if (c === 0) c = 0;
    let v = c / (unit === 'wan' ? 1000000 : 100);
    if (Math.abs(v) < 1e-9) v = 0;
    return th
      ? v.toLocaleString('zh-CN', { minimumFractionDigits: dec, maximumFractionDigits: dec })
      : v.toFixed(dec);
  };
  const clsNum = (c) => (Number(c || 0) < 0 ? 'num neg' : 'num');

  function renderHome(state) {
    const books = state.books || [];
    const curId = state.bookId;
    const realCount = books.filter((b) => b.dataOrigin === 'real').length;
    const phCount = books.length - realCount;
    const q = (state.homeFilter || '').trim().toLowerCase();
    const filtered = q ? books.filter((b) => b.name.toLowerCase().includes(q) || b.code.toLowerCase().includes(q)) : books;

    return `
      <div class="page-head">
        <div>
          <h2>集团账套首页与实务数据矩阵（共 ${books.length} 家：真实已导入 ${realCount} 家 · 演示占位 ${phCount} 家）</h2>
          <p class="page-sub">点击任意账套进入看板或报表；从「多ERP数据导入」上传真实 Excel 后，对应公司将自动转为「真实已导入」并无缝覆盖占位数据</p>
        </div>
        <div class="toolbar">
          <input class="input" style="width:190px;" placeholder="搜索公司名称/编码" value="${esc(state.homeFilter || '')}" oninput="ZHApp.setHomeFilter(this.value)" />
          <button class="btn btn-default" onclick="ZHApp.go('import')">导入分公司 Excel</button>
          ${state.user.role !== 'accountant' && state.user.role !== 'viewer' ? '<button class="btn btn-primary" onclick="ZHApp.openCreateBookModal()">+ 新建账套</button>' : ''}
        </div>
      </div>

      ${state.hideOnboard ? '' : `
        <div class="card" style="padding:10px 14px;background:#EFF6FF;border-color:#BFDBFE;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
            <div>
              <strong>快速上手 6 步（已完成 5/6）</strong>：
              <span class="muted">1.建账套 → 2.导双表 → 3.看看板/穿透 → 4.处理55条预警 → 5.双库脱敏AI → 6.导出.docx报告</span>
            </div>
            <div class="toolbar">
              <button class="btn btn-default btn-xs" onclick="ZHApp.go('settings')">去加密备份</button>
              <button class="btn btn-default btn-xs" onclick="ZHApp.hideOnboard()">不再显示</button>
            </div>
          </div>
        </div>
      `}

      <div class="card" style="padding:8px 14px;">
        <div class="toolbar" style="justify-content:space-between;font-size:11px;">
          <div class="toolbar">
            <span>月度状态图例：</span>
            <span class="badge" style="background:#1E40AF;color:#fff;">表+账全齐</span>
            <span class="badge" style="background:#93C5FD;color:#1E293B;">仅余额表</span>
            <span class="badge" style="background:#FEF3C7;color:#92400E;">仅序时账</span>
            <span class="badge" style="background:#DBEAFE;color:#1E40AF;">未结账/结账前</span>
            <span class="badge" style="background:#F1F5F9;color:#94A3B8;">缺月</span>
          </div>
          <span class="muted">局域网协同地址：<code>${esc(state.lanUrl || '')}</code></span>
        </div>
      </div>

      <div class="book-grid">
        ${filtered.map((b) => {
          const ac = b.alertCounts || { high: 0, medium: 0, low: 0 };
          return `
            <div class="card" style="${b.id === curId ? 'border-color:#1E40AF;box-shadow:0 0 0 1px #1E40AF;' : ''}">
              <div class="card-head" style="margin-bottom:6px;">
                <div style="min-width:0;">
                  <div class="card-title" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${esc(b.name)}">${esc(b.name)}</div>
                  <div class="muted" style="font-size:11px;margin-top:2px;">编码 ${esc(b.code)} · ${b.standard === 'SAS' ? '小企业准则' : '企业准则'} · 持股 ${(b.share_ratio_bps / 100).toFixed(0)}%</div>
                </div>
                <span class="badge ${b.dataOrigin === 'real' ? 'badge-green' : 'badge-amber'}">${b.dataOrigin === 'real' ? '真实已导入' : '演示占位'}</span>
              </div>

              <div style="margin:8px 0;">
                <div class="muted" style="font-size:10px;margin-bottom:3px;">${esc(b.latestYear || '2026')} 年 1–12 月数据矩阵（最新 ${esc(b.latestPeriod || '—')}）</div>
                <div class="month-matrix">
                  ${(b.monthMatrix || []).map((m) => `<div class="m-cell m-${m.status}" title="${m.period}: ${m.status}">${m.month}</div>`).join('')}
                </div>
              </div>

              <div style="display:flex;justify-content:space-between;align-items:center;margin:8px 0;font-size:11px;">
                <div class="toolbar" style="gap:4px;">
                  <span class="badge badge-red">高 ${ac.high}</span>
                  <span class="badge badge-amber">中 ${ac.medium}</span>
                  <span class="badge badge-blue">低 ${ac.low}</span>
                </div>
                <span class="muted mono">${b.jeCount}分录 / ${b.tbCount}余额</span>
              </div>

              <div class="toolbar" style="justify-content:space-between;padding-top:6px;border-top:1px solid var(--border);">
                <div class="toolbar">
                  ${state.user.role !== 'viewer' ? `<button class="btn btn-default btn-xs" onclick="ZHApp.openEditBookModal(${b.id})">编辑</button>` : ''}
                </div>
                <div class="toolbar">
                  <button class="btn btn-default btn-xs" onclick="ZHApp.switchBook(${b.id}, '${esc(b.latestPeriod)}', 'statements')">看报表</button>
                  <button class="btn btn-primary btn-xs" onclick="ZHApp.switchBook(${b.id}, '${esc(b.latestPeriod)}', 'dashboard')">进入看板</button>
                </div>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  const REVERSE_KPI_KEYS = new Set(['exp_rate', 'debt_ratio', 'ar', 'ap']);

  function renderDeltaBadge(kpiKey, val, prefix, suffix = '%', dec = 1) {
    if (val === undefined || val === null) return '';
    const isRev = REVERSE_KPI_KEYS.has(kpiKey);
    const arrow = val >= 0 ? '▲' : '▼';
    const sign = val >= 0 ? '+' : '';
    let cls = 'delta-flat';
    if (val > 0) cls = isRev ? 'delta-warn' : 'delta-good';
    else if (val < 0) cls = isRev ? 'delta-good' : 'delta-warn';
    return `<span class="${cls}">${prefix} ${arrow} ${sign}${Number(val).toFixed(dec)}${suffix}</span>`;
  }

  function renderDashboardTabBody(state, data) {
    const tab = state.dashTab || 'overview';
    const f = state.dashFmt || { unit: 'wan', decimals: 2, pctDecimals: 1, thousands: true, rangeMonths: 12 };
    const unitLabel = f.unit === 'wan' ? '万元' : '元';
    const customTabs = state.customTabs || [];

    if (tab === 'overview' || customTabs.some((t) => t.tabKey === tab)) {
      return `
        <div class="kpi-grid">
          ${data.kpis.map((k, idx) => {
            const pDec = f.pctDecimals ?? 1;
            const valStr = k.unit === '%'
              ? (k.ratio !== null ? `${k.ratio.toFixed(pDec)}%` : '未导余额表')
              : `${fmt(k.amountCents || 0, f)}`;
            const valCls = k.unit !== '%' && (k.amountCents || 0) < 0 ? 'kpi-value neg' : 'kpi-value';
            const momStr = k.momPp !== undefined && k.momPp !== null
              ? renderDeltaBadge(k.key, k.momPp, '环比', ' 个百分点', pDec)
              : renderDeltaBadge(k.key, k.momPct, '环比', '%', pDec);
            const yoyStr = k.yoyPp !== undefined && k.yoyPp !== null
              ? renderDeltaBadge(k.key, k.yoyPp, '同比', ' 个百分点', pDec)
              : renderDeltaBadge(k.key, k.yoyPct, '同比', '%', pDec);
            return `
              <div class="kpi-card" onclick='ZHApp.openDrill(${JSON.stringify(k.drill)})' title="点击穿透至明细">
                <div class="kpi-label"><span>${esc(k.label)}</span><span class="muted" style="font-size:10px;">${k.unit === '%' ? '' : unitLabel}</span></div>
                <div class="${valCls}">${valStr}</div>
                <div class="kpi-meta">${momStr}${yoyStr}</div>
                <div id="kpiSpark_${idx}" style="margin-top:6px;"></div>
              </div>
            `;
          }).join('')}
        </div>
        <div id="biOverviewGridHost"></div>
      `;
    }
    if (tab === 'profit') {
      return `
        <div class="grid-2">
          <div class="card"><div class="card-head"><div class="card-title">收入与成本趋势（${unitLabel}）</div></div><div id="profRevCostChart"></div></div>
          <div class="card"><div class="card-head"><div class="card-title">毛利率与净利率趋势</div></div><div id="profMarginChart"></div></div>
          <div class="card"><div class="card-head"><div class="card-title">期间费用构成（堆叠柱状图）</div></div><div id="profExpStackChart"></div></div>
          <div class="card"><div class="card-head"><div class="card-title">期间费用率趋势</div></div><div id="profExpRateChart"></div></div>
          <div class="card"><div class="card-head"><div class="card-title">管理费用明细（本年累计 · ${unitLabel}）</div></div><div id="profAdminBar"></div></div>
          <div class="card"><div class="card-head"><div class="card-title">销售费用明细（本年累计 · ${unitLabel}）</div></div><div id="profSellBar"></div></div>
        </div>
      `;
    }
    if (tab === 'cash') {
      return `
        <div class="kpi-grid">
          ${(data.cashKpis || []).map((k) => {
            const pDec = f.pctDecimals ?? 1;
            const momStr = k.momPct !== null && k.momPct !== undefined
              ? renderDeltaBadge(k.key, k.momPct, '环比', k.unit ? ' 点' : '%', pDec)
              : '<span class="delta-flat">—</span>';
            return `
              <div class="kpi-card">
                <div class="kpi-label"><span>${esc(k.label)}</span><span class="muted">${k.unit || unitLabel}</span></div>
                <div class="kpi-value">${k.unit ? k.ratio.toFixed(2) + ' 倍' : fmt(k.amountCents, f)}</div>
                <div class="kpi-meta">${momStr}</div>
              </div>
            `;
          }).join('')}
        </div>
        <div class="grid-2">
          <div class="card"><div class="card-head"><div class="card-title">货币资金（月末 · ${unitLabel}）</div></div><div id="cashAreaChart"></div></div>
          <div class="card"><div class="card-head"><div class="card-title">应收 / 应付 / 预付 / 其他应收（月末 · ${unitLabel}）</div></div><div id="cashFourLineChart"></div></div>
          <div class="card"><div class="card-head"><div class="card-title">应收账款前 10（客户 ${data.arAuxCount} 家 · 合计 ${fmt(data.arAuxTotalCents, f)} ${unitLabel}）</div></div><div id="cashArTop10"></div></div>
          <div class="card"><div class="card-head"><div class="card-title">应付账款前 10（供应商 ${data.apAuxCount} 家 · 合计 ${fmt(data.apAuxTotalCents, f)} ${unitLabel}）</div></div><div id="cashApTop10"></div></div>
          <div class="card"><div class="card-head"><div class="card-title">流动比率与速动比率趋势</div></div><div id="cashRatioChart"></div></div>
          <div class="card"><div class="card-head"><div class="card-title">资产负债率趋势（%）</div></div><div id="cashDebtChart"></div></div>
        </div>
      `;
    }
    if (tab === 'dept') {
      const ao = state.auxOperatingData;
      return `
        <div class="card">
          <div class="card-head">
            <div>
              <div class="card-title">按辅助核算看经营（自动剔除损益结转凭证，点一行查看逐月走势）</div>
            </div>
            <div class="toolbar">
              <select class="input" style="width:110px;padding:4px 6px;" onchange="ZHApp.setAuxDim(this.value)">
                ${['客户', '供应商', '部门', '人员'].map((d) => `<option value="${d}" ${(state.auxDim || '客户') === d ? 'selected' : ''}>维度：${d}</option>`).join('')}
              </select>
              <div class="seg-group">
                <button class="seg-btn ${state.auxScope === 'month' ? 'active' : ''}" onclick="ZHApp.setAuxScope('month')">本月</button>
                <button class="seg-btn ${(state.auxScope || 'ytd') === 'ytd' ? 'active' : ''}" onclick="ZHApp.setAuxScope('ytd')">本年累计</button>
              </div>
            </div>
          </div>
          ${ao ? `
            <div class="grid-2">
              <div class="table-wrap" style="max-height:360px;overflow:auto;">
                <table class="data-table">
                  <thead><tr><th>维度项</th><th class="num">收入</th><th class="num">成本</th><th class="num">毛利</th><th class="num">毛利率</th><th class="num">期间费用</th><th class="num">贡献利润</th></tr></thead>
                  <tbody>
                    ${ao.rows.map((r) => `
                      <tr style="cursor:pointer;${ao.selectedItem === r.name ? 'background:#EFF6FF;' : ''}" onclick="ZHApp.selectAuxItem('${esc(r.name)}')">
                        <td><strong>${esc(r.name)}</strong></td>
                        <td class="num">${fmt(r.revenueCents, f)}</td>
                        <td class="num">${fmt(r.costCents, f)}</td>
                        <td class="num">${fmt(r.grossProfitCents, f)}</td>
                        <td class="num">${r.grossMargin}%</td>
                        <td class="num">${fmt(r.expenseCents, f)}</td>
                        <td class="${clsNum(r.contribProfitCents)}"><strong>${fmt(r.contribProfitCents, f)}</strong></td>
                      </tr>
                    `).join('')}
                    <tr class="row-subtotal">
                      <td>合计（与利润表一致）</td>
                      <td class="num">${fmt(ao.totals.revenueCents, f)}</td>
                      <td class="num">${fmt(ao.totals.costCents, f)}</td>
                      <td class="num">${fmt(ao.totals.grossProfitCents, f)}</td>
                      <td class="num">${ao.totals.grossMargin}%</td>
                      <td class="num">${fmt(ao.totals.expenseCents, f)}</td>
                      <td class="${clsNum(ao.totals.contribProfitCents)}">${fmt(ao.totals.contribProfitCents, f)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div>
                <div class="card-title" style="margin-bottom:8px;">选中项逐月走势：${esc(ao.selectedItem || '—')}（${unitLabel}）</div>
                <div id="auxItemTrendChart"></div>
              </div>
            </div>
          ` : '<div class="muted">正在计算辅助维度经营数据...</div>'}
        </div>
      `;
    }
    return '';
  }

  function renderDashboard(state, data) {
    const tab = state.dashTab || 'overview';
    const f = state.dashFmt || { unit: 'wan', decimals: 2, pctDecimals: 1, thousands: true, rangeMonths: 12 };
    const customTabs = state.customTabs || [];
    const isBiTab = tab === 'overview' || customTabs.some((t) => t.tabKey === tab);

    const topTabs = `
      <div class="dash-topbar-tabs">
        <div class="toolbar">
          <div class="dash-tab-track" id="dashTabTrack">
            <div class="dash-tab-slider" id="dashTabSlider"></div>
            ${[
              ['overview', '经营总览'],
              ['profit', '利润分析'],
              ['cash', '资金与往来'],
              ['dept', '部门与项目'],
              ...customTabs.map((t) => [t.tabKey, t.name]),
            ].map(([k, lb]) => `<button class="dash-tab-btn ${tab === k ? 'active' : ''}" data-dash-tab="${esc(k)}" onclick="ZHApp.setDashTab('${esc(k)}')">${esc(lb)}</button>`).join('')}
          </div>
          <button class="btn btn-default btn-xs" onclick="ZHApp.openNewDashTabModal()">+ 新建看板</button>
        </div>
        <div class="dash-edit-actions ${isBiTab ? '' : 'is-hidden'}" id="dashEditActions">
          ${state.biEditing ? `
            <button class="btn btn-default btn-xs" onclick="ZHApp.addBiWidget()">+ 添加图表/组件</button>
            <button class="btn btn-default btn-xs" onclick="ZHApp.resetBiLayout()">恢复默认</button>
            <button class="btn btn-default btn-xs" onclick="ZHApp.cancelBiEdit()">取消</button>
            <button class="btn btn-primary btn-xs" onclick="ZHApp.saveBiLayout()">保存布局</button>
          ` : `
            <button class="btn btn-default btn-xs" onclick="ZHApp.startBiEdit()">编辑看板（自由拖拽/缩放）</button>
          `}
        </div>
      </div>
    `;

    const fmtBar = `
      <div class="dash-format-bar">
        <div class="toolbar">
          <span class="muted">时间范围:</span>
          <select class="input" style="width:110px;padding:4px 6px;" onchange="ZHApp.setDashFmt('rangeMonths', Number(this.value))">
            <option value="6" ${f.rangeMonths === 6 ? 'selected' : ''}>近 6 个月</option>
            <option value="12" ${f.rangeMonths === 12 ? 'selected' : ''}>近 12 个月</option>
            <option value="24" ${f.rangeMonths === 24 ? 'selected' : ''}>近 24 个月</option>
          </select>
          <span class="muted">金额单位:</span>
          <div class="seg-group">
            <button class="seg-btn ${f.unit === 'yuan' ? 'active' : ''}" onclick="ZHApp.setDashFmt('unit', 'yuan')">元</button>
            <button class="seg-btn ${f.unit === 'wan' ? 'active' : ''}" onclick="ZHApp.setDashFmt('unit', 'wan')">万元</button>
          </div>
          <span class="muted">小数位:</span>
          <select class="input" style="width:74px;padding:4px 6px;" onchange="ZHApp.setDashFmt('decimals', Number(this.value))">
            <option value="2" ${f.decimals === 2 ? 'selected' : ''}>2 位</option>
            <option value="1" ${f.decimals === 1 ? 'selected' : ''}>1 位</option>
            <option value="0" ${f.decimals === 0 ? 'selected' : ''}>0 位</option>
          </select>
          <span class="muted">百分比:</span>
          <select class="input" style="width:74px;padding:4px 6px;" onchange="ZHApp.setDashFmt('pctDecimals', Number(this.value))">
            <option value="1" ${f.pctDecimals === 1 ? 'selected' : ''}>1 位</option>
            <option value="2" ${f.pctDecimals === 2 ? 'selected' : ''}>2 位</option>
          </select>
          <button class="btn btn-xs ${f.thousands ? 'btn-primary' : 'btn-default'}" onclick="ZHApp.setDashFmt('thousands', ${!f.thousands})">千分位</button>
        </div>
      </div>
    `;

    const statusBanners = `
      ${state.periodState !== 'closed' ? `<div class="alert-inline warn">本月未结账（${state.periodState === 'mid' ? '月中' : '结账前'}）：指标与趋势按当前已入库数据实时计算，结账重导后自动更新。</div>` : ''}
      ${data.bs.unclosedPnLCents !== 0 ? `<div class="alert-inline info">含未结转损益 <strong>${fmt(data.bs.unclosedPnLCents)}</strong> 元（损益尚未结转至本年利润，已自动并入未分配利润保持平账）。</div>` : ''}
      ${data.bsMode === 'journal_movement_only' ? `<div class="alert-inline warn">${esc(data.bs.warning)}</div>` : ''}
    `;

    return `
      <div class="dash-shell">
        <div class="page-head">
          <div>
            <h2>经营看板 · ${esc(data.bookName)}（${esc(data.period)}）</h2>
            <p class="page-sub">所有数字和报表、穿透同一套口径，由本地确定性引擎计算，不是 AI 估算</p>
          </div>
          <div class="toolbar">
            <span class="badge ${data.dataOrigin === 'real' ? 'badge-green' : 'badge-amber'}">${data.dataOrigin === 'real' ? '真实账套' : '演示占位'}</span>
          </div>
        </div>

        ${topTabs}
        ${fmtBar}
        ${statusBanners}

        <div id="dashTabViewport" class="dash-viewport dash-panel-enter">
          ${renderDashboardTabBody(state, data)}
        </div>
      </div>
    `;
  }

  function renderStatements(state, data) {
    const stmt = state.stmtType || 'BS';
    const bs = data.bs;
    const book = data.book || state.books.find((b) => b.id === state.bookId) || {};
    const stdLabel = book.standard === 'SAS' ? '小企业会计准则' : '企业会计准则';
    const availPeriods = [...(state.books.find((b) => b.id === state.bookId)?.periods || [])].sort();
    const firstP = availPeriods[0] || data.period;
    const lastP = availPeriods[availPeriods.length - 1] || data.period;
    const fmtYmCn = (ym) => {
      if (!ym || !ym.includes('-')) return ym || '—';
      const [y, m] = ym.split('-');
      return `${y}年${Number(m)}月`;
    };

    const slots = state.stmtSlots?.length ? state.stmtSlots : [{ mode: stmt === 'PL' ? 'month' : 'ending', period: data.period }];
    const baseIdx = state.stmtBaseIdx ?? 'none';
    const hasBase = baseIdx !== 'none' && Number(baseIdx) < slots.length;
    const baseIdxNum = hasBase ? Number(baseIdx) : -1;
    const unit = state.stmtUnit || 'yuan';
    const dec = state.stmtDecimals !== undefined ? Number(state.stmtDecimals) : 2;
    const balMode = state.stmtBalMode || 'ending_only';
    const showDiff = hasBase && !!state.stmtShowDiff;
    const showPct = hasBase && !!state.stmtShowPct;
    const unitLabel = unit === 'wan' ? '万元' : '元';

    const fmtS = (cents) => fmt(cents, { unit, decimals: dec, thousands: true });
    const searchQ = (state.stmtSearch || '').trim().toLowerCase();
    const onlyNonZero = !!state.stmtOnlyNonZero;
    const expanded = !!state.stmtExpanded;

    const yearsSet = new Set(availPeriods.map((p) => p.slice(0, 4)));
    slots.forEach((s) => { if (s.period) yearsSet.add(s.period.slice(0, 4)); });
    const yearsList = [...yearsSet].filter(Boolean).sort();

    const slotTitle = (s) => {
      const [y, m] = String(s.period || data.period).split('-');
      const mNum = Number(m) || 1;
      if (stmt === 'PL') {
        if (s.mode === 'ytd') return mNum === 1 ? `${y}年1月` : `${y}年1-${mNum}月`;
        if (s.mode === 'quarter') return `${y}年Q${Math.ceil(mNum / 3)}`;
        return `${y}年${mNum}月`;
      }
      return s.mode === 'opening' ? `${y}年${mNum}月(期初)` : `${y}年${mNum}月`;
    };

    const slotResults = (data.slotResults && data.slotResults.length === slots.length)
      ? data.slotResults
      : slots.map((s) => ({
        mode: s.mode,
        period: s.period,
        bs: s.period === data.period ? (s.mode === 'opening' ? data.openingBs : data.bs) : null,
        pl: s.period === data.period ? (s.mode === 'ytd' ? data.plYtd : data.plMonth) : null,
      }));

    const pctDiff = (a, b) => {
      if (b === null || b === undefined || b === 0) return '—';
      const v = ((a - b) / Math.abs(b)) * 100;
      return `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`;
    };

    const periodCardsHtml = slots.map((s, idx) => {
      const [sYear, sMonth] = String(s.period || data.period).split('-');
      const mNum = Number(sMonth) || 1;
      const qNum = Math.ceil(mNum / 3);
      const modeOpts = stmt === 'PL'
        ? [['month', '单月'], ['ytd', '本年累计'], ['quarter', '季度']]
        : [['ending', '月末'], ['opening', '期初']];
      const subLabel = stmt === 'PL'
        ? (s.mode === 'ytd' ? '年 / 截至月份' : (s.mode === 'quarter' ? '年 / 季度' : '年月'))
        : '年月';
      const rightSelect = (stmt === 'PL' && s.mode === 'quarter')
        ? `<select class="input" style="padding:4px 6px;font-size:12px;" onchange="ZHApp.updateStmtSlot(${idx}, 'quarter', this.value)">
            ${[1, 2, 3, 4].map((q) => `<option value="${q}" ${qNum === q ? 'selected' : ''}>Q${q}</option>`).join('')}
           </select>`
        : `<select class="input" style="padding:4px 6px;font-size:12px;" onchange="ZHApp.updateStmtSlot(${idx}, 'month', this.value)">
            ${Array.from({ length: 12 }, (_, k) => k + 1).map((m) => {
              const mv = String(m).padStart(2, '0');
              const label = (stmt === 'PL' && s.mode === 'ytd') ? (m === 1 ? '1月' : `1-${m}月`) : `${m}月`;
              return `<option value="${mv}" ${sMonth === mv ? 'selected' : ''}>${label}</option>`;
            }).join('')}
           </select>`;

      return `
        <div class="stmt-period-card">
          <div class="stmt-pcard-top">
            <span><span class="stmt-pcard-grip">⋮⋮</span>期间 ${idx + 1}</span>
            ${slots.length > 1 ? `<button type="button" class="stmt-pcard-del" title="移除此期间" onclick="ZHApp.removeStmtSlot(${idx})">×</button>` : ''}
          </div>
          <select class="input" style="padding:4px 6px;font-size:12px;" onchange="ZHApp.updateStmtSlot(${idx}, 'mode', this.value)">
            ${modeOpts.map(([k, lb]) => `<option value="${k}" ${s.mode === k ? 'selected' : ''}>${lb}</option>`).join('')}
          </select>
          <div class="stmt-pcard-sub">${subLabel}</div>
          <div class="stmt-pcard-ym">
            <select class="input" style="padding:4px 6px;font-size:12px;" onchange="ZHApp.updateStmtSlot(${idx}, 'year', this.value)">
              ${yearsList.map((y) => `<option value="${y}" ${sYear === y ? 'selected' : ''}>${y}</option>`).join('')}
            </select>
            ${rightSelect}
          </div>
          <div class="stmt-pcard-arrows">
            <button type="button" class="stmt-arrow-btn" ${idx === 0 ? 'disabled' : ''} onclick="ZHApp.moveStmtSlot(${idx}, -1)" title="左移">&lt;</button>
            <button type="button" class="stmt-arrow-btn" ${idx === slots.length - 1 ? 'disabled' : ''} onclick="ZHApp.moveStmtSlot(${idx}, 1)" title="右移">&gt;</button>
          </div>
        </div>
      `;
    }).join('');

    const showOpenCol = stmt === 'BS' && balMode === 'ending_and_open';
    const colHeadCells = slotResults.map((sr, ci) => {
      const s = slots[ci];
      let h = `<th class="num">${esc(slotTitle(s))}</th>`;
      if (showOpenCol) h += `<th class="num">${esc(slotTitle(s))}(期初)</th>`;
      if (hasBase && ci !== baseIdxNum) {
        if (showDiff) h += `<th class="num">较期间${baseIdxNum + 1}差额</th>`;
        if (showPct) h += `<th class="num">变动%</th>`;
      }
      return h;
    }).join('');
    const totalColSpan = 1 + slotResults.reduce((acc, _, ci) => {
      let c = 1 + (showOpenCol ? 1 : 0);
      if (hasBase && ci !== baseIdxNum) {
        if (showDiff) c += 1;
        if (showPct) c += 1;
      }
      return acc + c;
    }, 0);

    let tableHtml = '';
    if (stmt === 'BS') {
      const renderBsSection = (title, baseList, compKey) => {
        const filtered = baseList.filter((r) => {
          const anyVal = slotResults.some((sr) => (sr.bs?.[compKey]?.find((x) => x.lineItem === r.lineItem)?.amountCents || 0) !== 0);
          if (onlyNonZero && r.amountCents === 0 && !anyVal && !r.details.length) return false;
          if (searchQ && !r.lineItem.toLowerCase().includes(searchQ) && !r.details.some((d) => (d.accountCode + d.accountName).toLowerCase().includes(searchQ))) return false;
          return true;
        });

        const rowsHtml = filtered.map((r) => {
          const baseSlotVal = hasBase
            ? (slotResults[baseIdxNum]?.bs?.[compKey]?.find((x) => x.lineItem === r.lineItem)?.amountCents ?? null)
            : null;
          const cells = slotResults.map((sr, ci) => {
            const sRow = sr.bs?.[compKey]?.find((x) => x.lineItem === r.lineItem);
            const val = sRow ? sRow.amountCents : null;
            let td = `<td class="${clsNum(val)}">${val !== null ? `<span class="drill-link" onclick="ZHApp.openDrill({statement:'BS',lineItem:'${esc(r.lineItem)}',period:'${esc(sr.period)}'})">${fmtS(val)}</span>` : '—'}</td>`;
            if (showOpenCol) {
              const oVal = sr.period === data.period ? (data.openingBs?.[compKey]?.find((x) => x.lineItem === r.lineItem)?.amountCents ?? null) : null;
              td += `<td class="${clsNum(oVal)}">${oVal !== null ? fmtS(oVal) : '—'}</td>`;
            }
            if (hasBase && ci !== baseIdxNum) {
              if (showDiff) {
                const diff = (val !== null && baseSlotVal !== null) ? val - baseSlotVal : null;
                td += `<td class="${clsNum(diff)}">${diff !== null ? fmtS(diff) : '—'}</td>`;
              }
              if (showPct) {
                td += `<td class="num">${(val !== null && baseSlotVal !== null) ? pctDiff(val, baseSlotVal) : '—'}</td>`;
              }
            }
            return td;
          }).join('');

          const treeRows = expanded && r.details?.length ? r.details.map((d) => `
            <tr style="background:#FAFBFD;font-size:12px;">
              <td style="padding-left:28px;"><span class="mono muted">${esc(d.accountCode)}</span> ${esc(d.accountName)}</td>
              ${slotResults.map((sr, ci) => {
                const sd = sr.bs?.[compKey]?.find((x) => x.lineItem === r.lineItem)?.details?.find((dd) => dd.accountCode === d.accountCode);
                let td = `<td class="${clsNum(sd?.amountCents)}">${sd ? fmtS(sd.amountCents) : '—'}</td>`;
                if (showOpenCol) td += `<td class="${clsNum(sd?.openCents)}">${sd?.openCents !== undefined ? fmtS(sd.openCents) : '—'}</td>`;
                if (hasBase && ci !== baseIdxNum) {
                  if (showDiff) td += '<td class="num muted">—</td>';
                  if (showPct) td += '<td class="num muted">—</td>';
                }
                return td;
              }).join('')}
            </tr>
          `).join('') : '';

          const erpDiffHtml = r.erpAmountCents !== null
            ? `<span class="badge ${r.erpDiffCents === 0 ? 'badge-green' : 'badge-red'}" style="margin-left:6px;">${r.erpDiffCents === 0 ? '原表一致' : `差 ${fmtS(r.erpDiffCents)}`}</span>`
            : '';

          return `
            <tr>
              <td><span class="muted" style="margin-right:5px;">${expanded ? '▾' : '›'}</span><strong>${esc(r.lineItem)}</strong>${erpDiffHtml}</td>
              ${cells}
            </tr>
            ${treeRows}
          `;
        }).join('');

        const getBsTot = (sr) => !sr.bs ? null : (compKey === 'assets' ? sr.bs.totalAssetsCents : (compKey === 'liabilities' ? sr.bs.totalLiabsCents : sr.bs.totalEquityCents));
        const baseTot = hasBase ? getBsTot(slotResults[baseIdxNum]) : null;
        const totCells = slotResults.map((sr, ci) => {
          const tv = getBsTot(sr);
          let td = `<td class="${clsNum(tv)}">${tv !== null ? fmtS(tv) : '—'}</td>`;
          if (showOpenCol) {
            const ov = sr.period === data.period && data.openingBs ? (compKey === 'assets' ? data.openingBs.totalAssetsCents : (compKey === 'liabilities' ? data.openingBs.totalLiabsCents : data.openingBs.totalEquityCents)) : null;
            td += `<td class="${clsNum(ov)}">${ov !== null ? fmtS(ov) : '—'}</td>`;
          }
          if (hasBase && ci !== baseIdxNum) {
            if (showDiff) {
              const diff = (tv !== null && baseTot !== null) ? tv - baseTot : null;
              td += `<td class="${clsNum(diff)}">${diff !== null ? fmtS(diff) : '—'}</td>`;
            }
            if (showPct) td += `<td class="num">${(tv !== null && baseTot !== null) ? pctDiff(tv, baseTot) : '—'}</td>`;
          }
          return td;
        }).join('');

        return `
          <tr class="row-subtotal"><td colspan="${totalColSpan}">${title}</td></tr>
          ${rowsHtml}
          <tr class="row-subtotal"><td>${title}合计</td>${totCells}</tr>
        `;
      };

      tableHtml = `
        <div class="alert-inline ${bs.balanced ? 'pass' : 'error'}" style="margin-bottom:10px;">
          <span>${bs.balanced ? '✓ 资产负债表试算平衡：资产 = 负债 + 所有者权益（差额 0.00 元）' : `× 差额 ${fmt(bs.diffCents)} 元`}</span>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>项目</th>${colHeadCells}</tr></thead>
            <tbody>
              ${renderBsSection('一、资产', bs.assets, 'assets')}
              ${renderBsSection('二、负债', bs.liabilities, 'liabilities')}
              ${renderBsSection('三、所有者权益', bs.equity, 'equity')}
            </tbody>
          </table>
        </div>
      `;
    } else {
      const basePlRows = (data.plMonth?.rows || []);
      const filteredPl = basePlRows.filter((r) => {
        const anyVal = slotResults.some((sr) => (sr.pl?.rows?.find((x) => x.lineItem === r.lineItem)?.amountCents || 0) !== 0);
        if (onlyNonZero && !anyVal && !r.isSubtotal) return false;
        if (searchQ && !r.lineItem.toLowerCase().includes(searchQ) && !(r.details || []).some((d) => (d.accountCode + d.accountName).toLowerCase().includes(searchQ))) return false;
        return true;
      });

      const plRowsHtml = filteredPl.map((r) => {
        const baseVal = hasBase
          ? (slotResults[baseIdxNum]?.pl?.rows?.find((x) => x.lineItem === r.lineItem)?.amountCents ?? null)
          : null;
        const cells = slotResults.map((sr, ci) => {
          const val = sr.pl?.rows?.find((x) => x.lineItem === r.lineItem)?.amountCents ?? null;
          const drillScope = sr.mode === 'ytd' ? 'ytd' : 'month';
          let td = `<td class="${clsNum(val)}">${val !== null
            ? (r.isSubtotal ? fmtS(val) : `<span class="drill-link" onclick="ZHApp.openDrill({statement:'PL',lineItem:'${esc(r.lineItem)}',period:'${esc(sr.period)}',scope:'${drillScope}'})">${fmtS(val)}</span>`)
            : '—'}</td>`;
          if (hasBase && ci !== baseIdxNum) {
            if (showDiff) {
              const diff = (val !== null && baseVal !== null) ? val - baseVal : null;
              td += `<td class="${clsNum(diff)}">${diff !== null ? fmtS(diff) : '—'}</td>`;
            }
            if (showPct) td += `<td class="num">${(val !== null && baseVal !== null) ? pctDiff(val, baseVal) : '—'}</td>`;
          }
          return td;
        }).join('');

        const treeRows = expanded && r.details?.length ? r.details.map((d) => `
          <tr style="background:#FAFBFD;font-size:12px;">
            <td style="padding-left:28px;"><span class="mono muted">${esc(d.accountCode)}</span> ${esc(d.accountName)}</td>
            ${slotResults.map((sr, ci) => {
              const sd = sr.pl?.rows?.find((x) => x.lineItem === r.lineItem)?.details?.find((dd) => dd.accountCode === d.accountCode);
              let td = `<td class="${clsNum(sd?.amountCents)}">${sd ? fmtS(sd.amountCents) : '—'}</td>`;
              if (hasBase && ci !== baseIdxNum) {
                if (showDiff) td += '<td class="num muted">—</td>';
                if (showPct) td += '<td class="num muted">—</td>';
              }
              return td;
            }).join('')}
          </tr>
        `).join('') : '';

        return `
          <tr class="${r.isSubtotal ? 'row-subtotal' : ''}">
            <td><span class="muted" style="margin-right:5px;">${r.isSubtotal ? '•' : (expanded ? '▾' : '›')}</span>${esc(r.lineItem)}</td>
            ${cells}
          </tr>
          ${treeRows}
        `;
      }).join('');

      tableHtml = `
        ${data.plMonth?.crossCheck4103 ? `<div class="alert-inline ${data.plMonth.crossCheck4103.diffCents === 0 ? 'pass' : 'warn'}" style="margin-bottom:10px;">TB-only 月结交叉核验：净利润 ${fmt(data.plMonth.summary.netProfitCents)} 元 vs 4103本年利润净发生 ${fmt(data.plMonth.crossCheck4103.net4103Cents)} 元（差额 ${fmt(data.plMonth.crossCheck4103.diffCents)} 元）</div>` : ''}
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>项目</th>${colHeadCells}</tr></thead>
            <tbody>${plRowsHtml}</tbody>
          </table>
        </div>
      `;
    }

    const compareExportStr = slots.map((s) => s.period).filter((p, i, a) => p && p !== data.period && a.indexOf(p) === i).join(',');

    return `
      <div class="stmt-shell">
        <div class="page-head">
          <div>
            <h2>报表与穿透</h2>
            <p class="page-sub">${esc(book.name || '')} · ${stdLabel}。自由组合期间和顺序，点 › 逐级展开，点金额查看明细。</p>
          </div>
          <div class="toolbar">
            <button class="btn btn-default btn-xs" onclick="ZHApp.openErpCompareModal()">财务报表原表对比</button>
            <button class="btn btn-default btn-xs" onclick="ZHApp.openManualAdjModal()">手工调整 (${data.adjustments.length})</button>
            <a class="btn btn-navy btn-xs" href="/api/statements/export?bookId=${state.bookId}&period=${encodeURIComponent(data.period)}&compare=${encodeURIComponent(compareExportStr)}" target="_blank">导出 Excel</a>
          </div>
        </div>

        <div class="stmt-type-row">
          <button type="button" class="stmt-type-card ${stmt === 'BS' ? 'active' : ''}" onclick="ZHApp.setStmtType('BS')">
            <svg class="stmt-type-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="9" x2="9" y2="20"/></svg>
            <div>
              <div class="stmt-type-title">资产负债表</div>
              <div class="stmt-type-sub">某个时点的资产、负债和所有者权益</div>
            </div>
          </button>
          <button type="button" class="stmt-type-card ${stmt === 'PL' ? 'active' : ''}" onclick="ZHApp.setStmtType('PL')">
            <svg class="stmt-type-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="9" x2="9" y2="20"/></svg>
            <div>
              <div class="stmt-type-title">利润表</div>
              <div class="stmt-type-sub">一段期间的收入、成本和利润</div>
            </div>
          </button>
        </div>

        <div class="stmt-filter-card">
          <div class="stmt-filter-head">
            <strong style="font-size:13.5px;color:#0F172A;">期间与筛选</strong>
            <span class="muted" style="font-size:12px;">已入库：${fmtYmCn(firstP)} — ${fmtYmCn(lastP)}</span>
          </div>

          <div class="stmt-period-strip">${periodCardsHtml}</div>

          <div class="stmt-quick-row">
            <button type="button" class="stmt-quick-btn" onclick="ZHApp.addStmtSlot('blank')">+ 添加期间</button>
            <button type="button" class="stmt-quick-btn" onclick="ZHApp.addStmtSlot('cur')">+ 本月</button>
            <button type="button" class="stmt-quick-btn" onclick="ZHApp.addStmtSlot('prev')">+ 上月</button>
            <button type="button" class="stmt-quick-btn" onclick="ZHApp.addStmtSlot('yoy')">+ 上年同期</button>
            <button type="button" class="stmt-quick-btn" onclick="ZHApp.addStmtSlot('curQ')">+ 本季度</button>
            <button type="button" class="stmt-quick-btn" onclick="ZHApp.addStmtSlot('prevQ')">+ 上季度</button>
            <span class="muted" style="font-size:11.5px;">最多 12 个期间 · 以最后一个期间为参考添加</span>
          </div>

          <div class="stmt-controls-grid">
            <div>
              <label class="stmt-ctrl-label">对比基准</label>
              <select class="input" style="width:100%;" onchange="ZHApp.setStmtOpt('stmtBaseIdx', this.value)">
                <option value="none" ${!hasBase ? 'selected' : ''}>不设基准</option>
                ${slots.map((s, idx) => `<option value="${idx}" ${baseIdxNum === idx ? 'selected' : ''}>期间 ${idx + 1}（${esc(slotTitle(s))}）</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="stmt-ctrl-label">金额单位</label>
              <select class="input" style="width:100%;" onchange="ZHApp.setStmtOpt('stmtUnit', this.value)">
                <option value="yuan" ${unit === 'yuan' ? 'selected' : ''}>元</option>
                <option value="wan" ${unit === 'wan' ? 'selected' : ''}>万元</option>
              </select>
            </div>
            <div>
              <label class="stmt-ctrl-label">小数位数</label>
              <select class="input" style="width:100%;" onchange="ZHApp.setStmtOpt('stmtDecimals', Number(this.value))">
                <option value="2" ${dec === 2 ? 'selected' : ''}>2</option>
                <option value="1" ${dec === 1 ? 'selected' : ''}>1</option>
                <option value="0" ${dec === 0 ? 'selected' : ''}>0</option>
              </select>
            </div>
            <div>
              <label class="stmt-ctrl-label">余额期间</label>
              <select class="input" style="width:100%;" onchange="ZHApp.setStmtOpt('stmtBalMode', this.value)">
                <option value="ending_only" ${balMode === 'ending_only' ? 'selected' : ''}>只显示期末数据</option>
                <option value="ending_and_open" ${balMode === 'ending_and_open' ? 'selected' : ''}>同时显示期初数据</option>
              </select>
            </div>
          </div>

          <div class="stmt-filter-footer">
            <div class="toolbar" style="font-size:12px;">
              <span class="muted">比较列：</span>
              <label style="display:inline-flex;align-items:center;gap:4px;"><input type="checkbox" ${showDiff ? 'checked' : ''} onchange="ZHApp.setStmtOpt('stmtShowDiff', this.checked)" /> 差额</label>
              <label style="display:inline-flex;align-items:center;gap:4px;"><input type="checkbox" ${showPct ? 'checked' : ''} onchange="ZHApp.setStmtOpt('stmtShowPct', this.checked)" /> 变动比例</label>
              ${stmt === 'BS' ? `
                <span class="muted" style="margin-left:8px;">|</span>
                <label style="display:inline-flex;align-items:center;gap:4px;"><input type="checkbox" ${bs.reclassEnabled ? 'checked' : ''} onchange="ZHApp.toggleBookOption('reclassEnabled', this.checked)" /> 往来重分类</label>
                <label style="display:inline-flex;align-items:center;gap:4px;"><input type="checkbox" ${bs.contractLiabMode ? 'checked' : ''} onchange="ZHApp.toggleBookOption('contractLiabMode', this.checked)" /> 合同负债口径</label>
              ` : ''}
            </div>
            <div class="toolbar">
              <button type="button" class="btn btn-default btn-xs" onclick="ZHApp.resetStmtOpts()">重置选项</button>
              <button type="button" class="btn btn-navy btn-xs" onclick="ZHApp.runStmtQuery()">查询</button>
            </div>
          </div>
        </div>

        ${state.periodState !== 'closed' ? `<div class="stmt-warn-bar"><span>ⓘ</span><span>${esc(data.period)} 本月未结账：${state.periodState === 'mid' ? '月中数据' : '结账前数据'}，按当前已入库数据实时计算。</span></div>` : ''}
        ${bs.unclosedPnLCents !== 0 ? `<div class="stmt-warn-bar"><span>ⓘ</span><span>含未结转损益 ${fmtS(bs.unclosedPnLCents)} ${unitLabel}，已自动并入未分配利润保持平账。</span></div>` : ''}

        <div class="stmt-sheet-card">
          <div class="stmt-sheet-header">
            <div class="stmt-sheet-title">${stmt === 'BS' ? '资产负债表' : '利润表'}</div>
            <div class="stmt-sheet-sub">编制单位：${esc(book.name || '')} · ${stdLabel} · 单位：${unitLabel}</div>
          </div>
          <div class="stmt-sheet-toolbar">
            <div class="toolbar">
              <input class="input" style="width:200px;padding:5px 10px;" placeholder="查找项目、科目或辅助项" value="${esc(state.stmtSearch || '')}" oninput="ZHApp.setStmtFilter('search', this.value)" />
              <button type="button" class="btn btn-default btn-xs" onclick="ZHApp.setStmtFilter('expanded', true)">↕ 展开全部</button>
              <button type="button" class="btn btn-default btn-xs" onclick="ZHApp.setStmtFilter('expanded', false)">⇳ 收起全部</button>
              <label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;"><input type="checkbox" ${onlyNonZero ? 'checked' : ''} onchange="ZHApp.setStmtFilter('onlyNonZero', this.checked)" /> 仅看有数行</label>
            </div>
            <div class="muted mono" style="font-size:12px;">用时 ${data.elapsedMs || 1} 毫秒</div>
          </div>
          ${tableHtml}
        </div>
      </div>
    `;
  }

  function renderJournal(state, data) {
    const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
    const jf = state.jeFilters || {};
    const availPeriods = [...(state.books.find((b) => b.id === state.bookId)?.periods || [state.period])].filter(Boolean).sort();
    const pFrom = jf.periodFrom || state.period;
    const pTo = jf.periodTo || state.period;
    const fmtYmCn = (ym) => {
      if (!ym || !ym.includes('-')) return ym || '—';
      const [y, m] = ym.split('-');
      return `${y}年${Number(m)}月`;
    };
    const pOptsFrom = [...new Set([...availPeriods, pFrom])].sort().map((p) => `<option value="${esc(p)}" ${p === pFrom ? 'selected' : ''}>${fmtYmCn(p)}</option>`).join('');
    const pOptsTo = [...new Set([...availPeriods, pTo])].sort().map((p) => `<option value="${esc(p)}" ${p === pTo ? 'selected' : ''}>${fmtYmCn(p)}</option>`).join('');

    return `
      <div class="je-shell">
        <div class="page-head">
          <div>
            <h2>序时账查询</h2>
            <p class="page-sub">查看导入的凭证分录。只能查询，不能修改。要改数据请在财务软件里改好后重新导入。</p>
          </div>
        </div>

        <div class="je-filter-card">
          <div class="je-filter-bar">
            <div class="je-field">
              <span class="je-field-label">期间</span>
              <div class="je-inline-pair">
                <select id="jfPeriodFrom" class="input" style="width:112px;padding:6px 8px;">${pOptsFrom}</select>
                <span class="muted" style="font-size:12px;">至</span>
                <select id="jfPeriodTo" class="input" style="width:112px;padding:6px 8px;">${pOptsTo}</select>
              </div>
            </div>
            <div class="je-field">
              <span class="je-field-label">科目</span>
              <input id="jfAcc" class="input" style="width:142px;padding:6px 10px;" placeholder="编码或名称，如 6602" value="${esc(jf.accountCode || '')}" />
            </div>
            <div class="je-field">
              <span class="je-field-label">摘要包含</span>
              <input id="jfSum" class="input" style="width:136px;padding:6px 10px;" placeholder="如 报销、咨询费" value="${esc(jf.summary || '')}" />
            </div>
            <div class="je-field">
              <span class="je-field-label">核算项目</span>
              <input id="jfAux" class="input" style="width:146px;padding:6px 10px;" placeholder="客户、供应商、部门、人员" value="${esc(jf.aux || '')}" />
            </div>
            <div class="je-field">
              <span class="je-field-label">凭证号</span>
              <input id="jfVno" class="input" style="width:94px;padding:6px 10px;" placeholder="如 记-12" value="${esc(jf.voucherNo || '')}" />
            </div>
            <div class="je-field">
              <span class="je-field-label">金额（元）</span>
              <div class="je-inline-pair">
                <input id="jfMin" class="input" style="width:78px;padding:6px 8px;" type="number" placeholder="最小" value="${esc(jf.minAmount || '')}" />
                <span class="muted">—</span>
                <input id="jfMax" class="input" style="width:78px;padding:6px 8px;" type="number" placeholder="最大" value="${esc(jf.maxAmount || '')}" />
              </div>
            </div>
            <div class="je-field">
              <span class="je-field-label">方向</span>
              <select id="jfDir" class="input" style="width:96px;padding:6px 8px;">
                <option value="">借贷都看</option>
                <option value="dr" ${jf.direction === 'dr' ? 'selected' : ''}>仅借方</option>
                <option value="cr" ${jf.direction === 'cr' ? 'selected' : ''}>仅贷方</option>
              </select>
            </div>
            <label style="display:inline-flex;align-items:center;gap:5px;font-size:12.5px;color:#334155;padding-bottom:6px;cursor:pointer;">
              <input type="checkbox" id="jfExclClosing" ${jf.excludeClosing !== false ? 'checked' : ''} /> 不看损益结转凭证
            </label>
            <div class="toolbar" style="padding-bottom:1px;">
              <button type="button" class="btn btn-navy btn-xs" style="padding:7px 14px;" onclick="ZHApp.searchJournal()">查询</button>
              <button type="button" class="btn btn-default btn-xs" style="padding:7px 12px;" onclick="ZHApp.clearJournalFilters()">清空条件</button>
            </div>
          </div>
        </div>

        <div class="je-table-card">
          <div class="je-summary-strip">
            <div>共 <strong class="mono">${data.total}</strong> 条分录、 <strong class="mono">${data.voucherCount}</strong> 张凭证 · 借方合计 <strong class="mono">${fmt(data.totalDebitCents)}</strong> · 贷方合计 <strong class="mono">${fmt(data.totalCreditCents)}</strong></div>
            <div class="muted" style="font-size:12px;">点击右侧「整张凭证」查看完整借贷分录</div>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>日期</th><th>凭证号</th><th>行</th><th>科目编码</th><th>科目名称</th><th>摘要</th><th class="num">借方金额</th><th class="num">贷方金额</th><th>辅助/制单</th><th>操作</th></tr></thead>
              <tbody>
                ${data.rows.length ? data.rows.map((r) => `
                  <tr>
                    <td class="mono">${esc(r.voucher_date)}</td>
                    <td class="mono">${esc(r.voucher_no)} ${r.is_closing ? '<span class="badge badge-amber">结转</span>' : ''}</td>
                    <td class="mono">${r.line_no}</td>
                    <td class="mono">${esc(r.account_code)}</td>
                    <td>${esc(r.account_name)}</td>
                    <td class="muted">${esc(r.summary || '—')}</td>
                    <td class="${clsNum(r.debit_cents)}">${fmt(r.debit_cents)}</td>
                    <td class="${clsNum(r.credit_cents)}">${fmt(r.credit_cents)}</td>
                    <td style="font-size:11.5px;">${esc([r.aux_customer, r.aux_supplier, r.aux_dept, r.aux_person, r.maker].filter(Boolean).join(' / ') || '—')}</td>
                    <td><button type="button" class="btn btn-default btn-xs" onclick="ZHApp.openWholeVoucher('${esc(r.period)}','${esc(r.voucher_no)}')">整张凭证</button></td>
                  </tr>
                `).join('') : '<tr><td colspan="10" class="muted" style="text-align:center;padding:28px;">当前筛选条件下无凭证分录</td></tr>'}
              </tbody>
            </table>
          </div>
          <div class="toolbar" style="justify-content:space-between;padding:12px 16px;border-top:1px solid #F1F5F9;">
            <span class="muted" style="font-size:12px;">第 ${data.page} / ${pages} 页（每页 ${data.pageSize} 条）</span>
            <div class="toolbar">
              <button type="button" class="btn btn-default btn-xs" ${data.page <= 1 ? 'disabled' : ''} onclick="ZHApp.pageJournal(${data.page - 1})">上一页</button>
              <button type="button" class="btn btn-default btn-xs" ${data.page >= pages ? 'disabled' : ''} onclick="ZHApp.pageJournal(${data.page + 1})">下一页</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderConsol(state, data) {
    const tab = state.consolTab || 'overview';
    const mode = state.consolMode || 'cumulative';
    const cs = data.consolSummary;
    const raw = data.rawSummary;

    let body = '';
    if (tab === 'overview') {
      body = `
        <div class="alert-inline ${cs.balanced ? 'pass' : 'error'}">
          <span>${cs.balanced ? '✓ 集团合并资产负债表已平衡' : `× 差额 ${fmt(cs.diffCents)} 元`}</span> · 口径：<strong>${mode === 'cumulative' ? '累计抵销' : '差额抵销'}</strong> · 当期纳入合并主体 ${data.entityCount} 家
        </div>
        ${data.healthHints.length ? `
          <div class="card">
            <div class="card-head"><div class="card-title">集团合并 6 类智能体检提醒 (${data.healthHints.length})</div></div>
            ${data.healthHints.map((h) => `<div class="alert-inline ${h.severity === 'high' ? 'error' : (h.severity === 'medium' ? 'warn' : 'info')}" style="margin-bottom:6px;"><strong>[${esc(h.code)}] ${esc(h.title)}</strong>：${esc(h.detail)}</div>`).join('')}
          </div>
        ` : ''}
        <div class="card">
          <div class="card-head">
            <div class="card-title">主体概览（明确分列“未抵销合计”与“集团合并”两行）</div>
            <a class="btn btn-default btn-xs" href="/api/consol/export?period=${encodeURIComponent(data.period)}" target="_blank">导出合并底稿 .xlsx</a>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>主体名称</th><th>属性/持股</th><th class="num">资产总计</th><th class="num">负债合计</th><th class="num">所有者权益</th><th class="num">当月收入</th><th class="num">当月净利润</th></tr></thead>
              <tbody>
                ${data.entities.map((e) => `
                  <tr>
                    <td>${esc(e.bookName)}</td>
                    <td><span class="badge ${e.entityType === 'parent' ? 'badge-blue' : 'badge-gray'}">${e.entityType === 'parent' ? '母公司' : '子公司'} ${(e.shareRatioBps / 100).toFixed(0)}%</span></td>
                    <td class="${clsNum(e.totalAssetsCents)}">${e.totalAssetsCents !== null ? fmt(e.totalAssetsCents) : '未导余额表'}</td>
                    <td class="${clsNum(e.totalLiabsCents)}">${e.totalLiabsCents !== null ? fmt(e.totalLiabsCents) : '—'}</td>
                    <td class="${clsNum(e.totalEquityCents)}">${e.totalEquityCents !== null ? fmt(e.totalEquityCents) : '—'}</td>
                    <td class="${clsNum(e.revenueCents)}">${fmt(e.revenueCents)}</td>
                    <td class="${clsNum(e.netProfitCents)}">${fmt(e.netProfitCents)}</td>
                  </tr>
                `).join('')}
                <tr class="row-subtotal">
                  <td>合计（未抵销）</td><td>简单加总</td>
                  <td class="num">${fmt(raw.totalAssetsCents)}</td><td class="num">${fmt(raw.totalLiabsCents)}</td><td class="num">${fmt(raw.totalEquityCents)}</td>
                  <td class="num">${fmt(raw.revenueCents)}</td><td class="num">${fmt(raw.netProfitCents)}</td>
                </tr>
                <tr class="row-subtotal" style="background:#EFF6FF;">
                  <td><strong>集团合并</strong></td><td>归母权益 ${fmt(cs.parentEquityCents)} / 少数股权 ${fmt(cs.minorityEquityCents)}</td>
                  <td class="num"><strong>${fmt(cs.totalAssetsCents)}</strong></td><td class="num"><strong>${fmt(cs.totalLiabsCents)}</strong></td><td class="num"><strong>${fmt(cs.totalEquityCents)}</strong></td>
                  <td class="num"><strong>${fmt(cs.revenueCents)}</strong></td><td class="num"><strong>${fmt(cs.netProfitCents)}</strong></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (tab === 'parallel') {
      const pData = state.consolParallelData;
      const stmt = state.consolParallelStmt || 'BS';
      body = `
        <div class="card">
          <div class="card-head">
            <div class="card-title">多主体报表横向并列（共 ${pData?.entities?.length || 0} 家）</div>
            <div class="toolbar">
              <button class="btn btn-xs ${stmt === 'BS' ? 'btn-primary' : 'btn-default'}" onclick="ZHApp.setConsolParallelStmt('BS')">资产负债表</button>
              <button class="btn btn-xs ${stmt === 'PL' ? 'btn-primary' : 'btn-default'}" onclick="ZHApp.setConsolParallelStmt('PL')">利润表</button>
            </div>
          </div>
          ${pData ? `
            <div class="table-wrap" style="max-height:520px;overflow:auto;">
              <table class="data-table">
                <thead>
                  <tr>
                    <th style="min-width:130px;position:sticky;left:0;z-index:3;">报表项目</th>
                    <th class="num" style="background:#EFF6FF;">合计（未抵销）</th>
                    ${pData.entities.map((e) => `<th class="num" title="${esc(e.bookName)}">${esc(e.bookName.slice(0, 10))}</th>`).join('')}
                  </tr>
                </thead>
                <tbody>
                  ${pData.rows.map((r) => `
                    <tr>
                      <td style="position:sticky;left:0;background:#fff;font-weight:600;">${esc(r.lineItem)}</td>
                      <td class="${clsNum(r.sumCents)}" style="background:#EFF6FF;"><strong>${fmt(r.sumCents)}</strong></td>
                      ${r.values.map((v) => `<td class="${clsNum(v)}">${fmt(v)}</td>`).join('')}
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          ` : '<div class="muted">加载中...</div>'}
        </div>
      `;
    } else if (tab === 'unified') {
      const uRows = state.consolUnifiedCoa || [];
      body = `
        <div class="card">
          <div class="card-head"><div class="card-title">集团统一科目表（${esc(data.period)} 跨主体汇总，共 ${uRows.length} 个科目）</div></div>
          <div class="table-wrap" style="max-height:480px;overflow:auto;">
            <table class="data-table">
              <thead><tr><th>科目编码</th><th>科目名称</th><th>归属报表</th><th>报表项目</th><th class="num">涉及主体数</th><th class="num">净余额合计</th></tr></thead>
              <tbody>
                ${uRows.map((u) => `
                  <tr><td class="mono">${esc(u.accountCode)}</td><td>${esc(u.accountName)}</td><td>${esc(u.statement)}</td><td>${esc(u.lineItem)}</td><td class="num">${u.bookCount}</td><td class="${clsNum(u.netCents)}">${fmt(u.netCents)}</td></tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (tab === 'entities') {
      body = `
        <div class="grid-2">
          <div class="card">
            <div class="card-head">
              <div class="card-title">集团主体管理与持股比例（${state.books.length} 家）</div>
              <button class="btn btn-primary btn-xs" onclick="ZHApp.openBatchRosterModal()">批量粘贴新建公司</button>
            </div>
            <div class="table-wrap" style="max-height:400px;overflow:auto;">
              <table class="data-table">
                <thead><tr><th>公司名称</th><th>来源</th><th>持股%</th><th>纳入合并</th></tr></thead>
                <tbody>
                  ${state.books.map((b) => `
                    <tr>
                      <td>${esc(b.name)}</td>
                      <td><span class="badge ${b.dataOrigin === 'real' ? 'badge-green' : 'badge-amber'}">${b.dataOrigin === 'real' ? '真实' : '占位'}</span></td>
                      <td><input class="input" style="width:68px;padding:2px 6px;" type="number" value="${(b.share_ratio_bps / 100).toFixed(0)}" onchange="ZHApp.updateConsolEntity(${b.id}, { shareRatioBps: Number(this.value)*100 })" /></td>
                      <td><input type="checkbox" checked onchange="ZHApp.updateConsolEntity(${b.id}, { included: this.checked })" /></td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          </div>
          <div class="card">
            <div class="card-head">
              <div class="card-title">内部单位对照与往来对账表</div>
              <button class="btn btn-primary btn-xs" onclick="ZHApp.openIcMapModal()">配置内部对照</button>
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>挂账主体</th><th>往来对方</th><th>科目</th><th>客商</th><th class="num">借方</th><th class="num">贷方</th></tr></thead>
                <tbody>
                  ${data.icReconcile.length ? data.icReconcile.map((x) => `
                    <tr><td>${esc(x.entityName)}</td><td>${esc(x.counterpartyName)}</td><td class="mono">${esc(x.accountCode)}</td><td>${esc(x.auxName)}</td><td class="num">${fmt(x.endDrCents)}</td><td class="num">${fmt(x.endCrCents)}</td></tr>
                  `).join('') : '<tr><td colspan="6" class="muted" style="text-align:center;padding:18px;">尚未配置内部单位对照</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;
    } else if (tab === 'worksheet') {
      body = `
        <div class="card">
          <div class="card-head">
            <div class="card-title">合并工作底稿与抵销分录 (${data.elims.length} 条)</div>
            <button class="btn btn-primary btn-xs" onclick="ZHApp.openAddElimModal()">录入抵销分录</button>
          </div>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>板块</th><th>报表项目</th><th class="num">未抵销合计</th><th class="num">抵销调整</th><th class="num">集团合并数</th></tr></thead>
              <tbody>
                ${data.bsRows.filter((r) => r.rawSumCents !== 0 || r.elimCents !== 0 || r.consolCents !== 0).map((r) => `
                  <tr><td>${esc(r.section)}</td><td>${esc(r.lineItem)}</td><td class="${clsNum(r.rawSumCents)}">${fmt(r.rawSumCents)}</td><td class="${clsNum(r.elimCents)}">${fmt(r.elimCents)}</td><td class="${clsNum(r.consolCents)}"><strong>${fmt(r.consolCents)}</strong></td></tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else {
      body = `
        <div class="card">
          <div class="card-head">
            <div class="card-title">科目跨主体穿透对比</div>
            <div class="toolbar">
              <input id="crossPrefixInput" class="input" style="width:140px;" value="1002" placeholder="科目前缀如 1002" />
              <button class="btn btn-primary btn-xs" onclick="ZHApp.loadCrossAccount()">查询跨主体余额</button>
            </div>
          </div>
          <div id="crossAccountBody" class="muted">输入一级科目编码（如 1002、1122、2202）点击查询</div>
        </div>
      `;
    }

    return `
      <div class="page-head">
        <div>
          <h2>集团通查与合并报表（6 页签完整版 · 会计期间：${esc(data.period)}）</h2>
          <p class="page-sub">支持全部 37+ 公司并列对账、统一科目表、累计/差额抵销与 6 类体检提醒</p>
        </div>
        <div class="toolbar">
          <input id="consolPeriodInput" class="input" style="width:110px;" value="${esc(state.consolPeriod || '2026-11')}" />
          <button class="btn btn-xs ${mode === 'cumulative' ? 'btn-primary' : 'btn-default'}" onclick="ZHApp.setConsolMode('cumulative')">累计抵销</button>
          <button class="btn btn-xs ${mode === 'delta' ? 'btn-primary' : 'btn-default'}" onclick="ZHApp.setConsolMode('delta')">差额抵销</button>
        </div>
      </div>

      <div class="tabs">
        ${[
          ['overview', '主体概览与体检'],
          ['parallel', '报表并列'],
          ['cross', '科目跨主体'],
          ['unified', '统一科目表'],
          ['entities', '主体管理与内部对账'],
          ['worksheet', '合并报表与抵销'],
        ].map(([k, lb]) => `<button class="tab-btn ${tab === k ? 'active' : ''}" onclick="ZHApp.setConsolTab('${k}')">${lb}</button>`).join('')}
      </div>
      ${body}
    `;
  }

  function renderAlerts(state, data) {
    const tab = state.alertTab || 'list';
    const rules = state.alertRules || [];
    const af = state.alertFilters || { perspective: '全部', status: 'pending', category: '全部', severity: 'all', showResolved: false };
    const statusMap = {
      open: { text: '未处理', cls: 'badge-blue' },
      review: { text: '待复核', cls: 'badge-amber' },
      done: { text: '已处理', cls: 'badge-green' },
      ignored: { text: '已忽略', cls: 'badge-gray' },
    };
    const sevLabel = { high: '高', medium: '中', low: '低' };
    const curBook = state.books.find((b) => b.id === state.bookId) || {};
    const availPeriods = [...(curBook.periods || [state.period])].filter(Boolean).sort().reverse();
    const stateLabels = { mid: '月中', preclose: '结账前', closed: '已结账' };
    const stateDesc = {
      mid: '这个月只做数据质量、报表勾稽和明显大额的检查。月结检查（计提、结转）、波动分析、税负和财务指标这些，等业务录完、结账前再看才有意义，现在不提示。',
      preclose: '结账前模式：已激活 11 项月结检查清单（M01–M11），用于关账前逐项核实折旧、摊销、薪酬及损益结转。',
      closed: '已结账模式：全量执行 55 条规则（核算、分析、税务、内控），若后续重导数据发生变动，已处理条目将自动置为「待复核」。',
    };
    const resolvedCount = (data.counts.done || 0) + (data.counts.ignored || 0);

    const filteredAlerts = (data.alerts || []).filter((a) => {
      if (af.perspective !== '全部' && a.perspective !== af.perspective) return false;
      if (af.severity && af.severity !== 'all' && a.severity !== af.severity) return false;
      if (af.category !== '全部' && a.category !== af.category) return false;
      if (!af.showResolved) {
        if (af.status === 'pending' && !['open', 'review'].includes(a.status)) return false;
        if (af.status === 'done' && a.status !== 'done') return false;
        if (af.status === 'ignored' && a.status !== 'ignored') return false;
      } else {
        if (af.status === 'done' && a.status !== 'done') return false;
        if (af.status === 'ignored' && a.status !== 'ignored') return false;
      }
      return true;
    });

    let body = '';
    if (tab === 'list') {
      body = `
        <div class="alert-stat-row">
          <div class="alert-stat-card ${af.severity === 'high' ? 'active-sev' : ''}" onclick="ZHApp.toggleAlertSeverity('high')">
            <div class="alert-stat-num" style="color:#DC2626;">${data.counts.high ?? 0}</div>
            <div class="alert-stat-lbl">高风险 · 待处理</div>
          </div>
          <div class="alert-stat-card ${af.severity === 'medium' ? 'active-sev' : ''}" onclick="ZHApp.toggleAlertSeverity('medium')">
            <div class="alert-stat-num" style="color:#D97706;">${data.counts.medium ?? 0}</div>
            <div class="alert-stat-lbl">中风险 · 待处理</div>
          </div>
          <div class="alert-stat-card ${af.severity === 'low' ? 'active-sev' : ''}" onclick="ZHApp.toggleAlertSeverity('low')">
            <div class="alert-stat-num" style="color:#2563EB;">${data.counts.low ?? 0}</div>
            <div class="alert-stat-lbl">低风险 · 待处理</div>
          </div>
          <div class="alert-stat-meta">
            <div style="font-size:13px;color:#334155;">已处理 <strong class="mono">${data.counts.done ?? 0}</strong> · 已忽略 <strong class="mono">${data.counts.ignored ?? 0}</strong> · 待复核 <strong class="mono">${data.counts.review ?? 0}</strong></div>
            <div class="muted" style="font-size:11.5px;">上次运行 ${esc(data.period)} · <span class="mono">${data.elapsedMs || 1} 毫秒</span></div>
          </div>
          <button type="button" class="btn btn-default" style="padding:0 16px;border-radius:10px;background:#FFFFFF;" onclick="ZHApp.renderPage()">↻ 重新运行</button>
        </div>

        <div class="alert-filter-row">
          <div class="toolbar">
            <div class="alert-pill-group">
              ${[['全部', '全部视角'], ['核算', '核算'], ['分析', '分析'], ['税务', '税务'], ['内控', '内控']].map(([val, lb]) =>
                `<button type="button" class="alert-pill-btn ${af.perspective === val ? 'active' : ''}" onclick="ZHApp.setAlertFilter('perspective', '${val}')">${lb}</button>`
              ).join('')}
            </div>
            <select class="input" style="width:170px;padding:5px 8px;border-radius:8px;" onchange="ZHApp.setAlertPeriod(this.value)">
              ${availPeriods.map((p, idx) => `<option value="${esc(p)}" ${p === data.period ? 'selected' : ''}>${esc(p)}（${stateLabels[data.periodState] || '已结账'}）${idx === 0 ? ' (最新)' : ''}</option>`).join('')}
            </select>
            <div class="alert-pill-group">
              ${[['pending', '待处理'], ['done', '已处理'], ['ignored', '已忽略'], ['all', '全部']].map(([val, lb]) =>
                `<button type="button" class="alert-pill-btn ${(af.status || 'pending') === val ? 'active' : ''}" onclick="ZHApp.setAlertFilter('status', '${val}')">${lb}</button>`
              ).join('')}
            </div>
            <select class="input" style="width:118px;padding:5px 8px;border-radius:8px;" onchange="ZHApp.setAlertFilter('category', this.value)">
              ${['全部', '数据质量', '报表勾稽', '月结检查', '波动异常', '业务风险', '税务', '自定义'].map((c) => `<option value="${c}" ${af.category === c ? 'selected' : ''}>${c === '全部' ? '全部类别' : c}</option>`).join('')}
            </select>
          </div>
          <label class="alert-toggle-wrap">
            <input type="checkbox" style="display:none;" ${af.showResolved ? 'checked' : ''} onchange="ZHApp.setAlertFilter('showResolved', this.checked)" />
            <span class="alert-switch"></span>
            <span>显示已消除 <span class="muted mono">${resolvedCount} 条</span></span>
          </label>
        </div>

        <div class="alert-state-card">
          <div style="flex:1;min-width:260px;">
            <div style="font-size:13px;font-weight:600;color:#0F172A;">
              <span>ⓘ ${esc(data.period)}（${stateLabels[data.periodState] || '已结账'}）</span>
              <a href="javascript:void(0)" style="font-size:12px;font-weight:500;color:#2563EB;margin-left:8px;text-decoration:none;" onclick="ZHApp.openAlertHelpModal()">ⓘ 月中、结账前是什么</a>
            </div>
            <div class="muted" style="font-size:12px;margin-top:4px;line-height:1.5;">${stateDesc[data.periodState] || stateDesc.closed}</div>
          </div>
          <div class="alert-pill-group">
            ${[['mid', '月中'], ['preclose', '结账前'], ['closed', '已结账']].map(([st, lb]) =>
              `<button type="button" class="alert-pill-btn ${data.periodState === st ? 'active' : ''}" onclick="ZHApp.setAlertPeriodState('${st}')">${lb}</button>`
            ).join('')}
          </div>
        </div>

        <div class="alert-list-stack">
          ${filteredAlerts.length ? filteredAlerts.map((a) => {
            const stInfo = statusMap[a.status] || { text: a.status, cls: 'badge-gray' };
            let detail = {};
            try { detail = JSON.parse(a.detail_json || '{}'); } catch {}
            const chips = [];
            if (a.amount_cents) chips.push(`涉及金额 <strong>${fmt(a.amount_cents)} 元</strong>`);
            if (detail.voucherNo) chips.push(`关联凭证 <strong>${esc(detail.voucherNo)}</strong>`);
            if (detail.lineItem) chips.push(`报表项目 <strong>${esc(detail.lineItem)}</strong>`);
            if (!chips.length) chips.push(`规则阈值触发 · 视角 ${esc(a.perspective)}`);
            const detailAttr = esc(JSON.stringify(detail));

            return `
              <div class="alert-item-card sev-${esc(a.severity)}">
                <div class="alert-item-head">
                  <div class="toolbar" style="gap:8px;">
                    <span class="alert-sev-tag ${esc(a.severity)}">${sevLabel[a.severity] || '低'}</span>
                    <span class="mono" style="font-size:12px;font-weight:600;color:#334155;">${esc(a.rule_code)} ${esc(a.rule_name)}</span>
                    <span class="muted" style="font-size:12px;">${esc(a.category)} · ${esc(a.period)}</span>
                  </div>
                  <span class="badge ${stInfo.cls}">${stInfo.text}</span>
                </div>
                <div class="alert-item-title">${esc(a.summary)}</div>
                <div class="alert-item-desc">规则视角：${esc(a.perspective)} · 如确认业务真实合规，可填写自查备注后标记已处理或加入白名单</div>
                <div class="alert-chip-row">
                  ${chips.map((c) => `<span class="alert-chip">${c}</span>`).join('')}
                  ${a.self_note ? `<span class="alert-chip" style="background:#EFF6FF;border-color:#BFDBFE;color:#1E40AF;">自查备注：${esc(a.self_note)}</span>` : ''}
                </div>
                <div class="alert-item-foot">
                  <div class="toolbar" style="gap:6px;">
                    <button type="button" class="btn btn-default btn-xs" onclick="ZHApp.drillAlert('${detailAttr}', '${esc(a.rule_code)}')">穿透查看</button>
                    <button type="button" class="alert-foot-link" onclick="ZHApp.openAlertNoteModal(${a.id}, '${esc(a.self_note || '')}')">✎ 自查备注</button>
                  </div>
                  <div class="toolbar" style="gap:4px;">
                    ${a.status !== 'done' ? `<button type="button" class="alert-foot-link" onclick="ZHApp.setAlertStatus(${a.id}, 'done', false)">✓ 已处理</button>` : ''}
                    ${a.status !== 'ignored' ? `<button type="button" class="alert-foot-link" onclick="ZHApp.setAlertStatus(${a.id}, 'ignored', false)">忽略</button>` : ''}
                    <button type="button" class="alert-foot-link" onclick="ZHApp.setAlertStatus(${a.id}, 'ignored', true)">加白名单</button>
                    <button type="button" class="alert-foot-link" style="color:#2563EB;" onclick="ZHApp.askAiWithContext('请针对预警 [${esc(a.rule_code)}] ${esc(a.summary)} 分析可能原因与排查建议')">✦ 问 AI</button>
                  </div>
                </div>
              </div>
            `;
          }).join('') : '<div class="card muted" style="text-align:center;padding:30px;">当前筛选条件下暂无预警记录</div>'}
        </div>
      `;
    } else if (tab === 'checklist') {
      body = `
        <div class="card" style="border-radius:12px;">
          <div class="card-head"><div class="card-title">结账前 11 项月结检查清单（M01 ~ M11）</div></div>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>代码</th><th>检查事项</th><th>当前结论</th><th>详细说明</th></tr></thead>
              <tbody>
                ${data.checklist.map((c) => `
                  <tr><td class="mono">${esc(c.ruleCode)}</td><td><strong>${esc(c.name)}</strong></td><td><span class="badge ${c.status === 'passed' ? 'badge-green' : 'badge-amber'}">${c.status === 'passed' ? '通过' : '待核对'}</span></td><td>${esc(c.summary)}</td></tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    } else if (tab === 'whitelist') {
      const wl = state.alertWhitelist || [];
      body = `
        <div class="card" style="border-radius:12px;">
          <div class="card-head"><div class="card-title">预警白名单列表 (${wl.length} 条)</div></div>
          <table class="data-table">
            <thead><tr><th>规则</th><th>目标项 Key</th><th>加白原因</th><th>操作</th></tr></thead>
            <tbody>
              ${wl.length ? wl.map((w) => `<tr><td class="mono">${esc(w.rule_code)}</td><td class="mono">${esc(w.item_key)}</td><td>${esc(w.reason)}</td><td><button class="btn btn-danger btn-xs" onclick="ZHApp.removeWhitelist(${w.id})">移出白名单</button></td></tr>`).join('') : '<tr><td colspan="4" class="muted">暂无白名单项</td></tr>'}
            </tbody>
          </table>
        </div>
      `;
    } else {
      body = `
        <div class="card" style="border-radius:12px;">
          <div class="card-head">
            <div class="card-title">55 条可改阈值规则库 + AI 一句话配规则</div>
            <div class="toolbar">
              <input id="aiRuleInput" class="input" style="width:280px;" placeholder="例：当其他应收款余额超过10万元时提示" />
              <button class="btn btn-primary btn-xs" onclick="ZHApp.createAiRule()">一句话生成规则</button>
              <button class="btn btn-default btn-xs" onclick="ZHApp.copyRulesToAll()">复制到全部账套</button>
            </div>
          </div>
          <div class="table-wrap" style="max-height:480px;overflow-y:auto;">
            <table class="data-table">
              <thead><tr><th>编码</th><th>分类</th><th>视角</th><th>规则名称</th><th>门槛阈值</th><th>启用</th></tr></thead>
              <tbody>
                ${rules.map((r) => `
                  <tr>
                    <td class="mono">${esc(r.code)}</td><td>${esc(r.category)}</td><td>${esc(r.perspective)}</td>
                    <td><strong>${esc(r.name)}</strong><div class="muted" style="font-size:11px;">${esc(r.description)}</div></td>
                    <td><input class="input" style="width:90px;padding:3px 6px;" type="number" value="${r.threshold_num}" onchange="ZHApp.updateRule('${esc(r.code)}', this.value, ${r.enabled})" /> ${esc(r.threshold_unit)}</td>
                    <td><input type="checkbox" ${r.enabled ? 'checked' : ''} onchange="ZHApp.updateRule('${esc(r.code)}', ${r.threshold_num}, this.checked)" /></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    return `
      <div class="alert-shell">
        <div class="page-head">
          <div>
            <h2>预警中心</h2>
            <p class="page-sub">每次导入后自动运行。逐条处理：穿透核实、填写自查备注，确认没问题的标记已处理或忽略。</p>
          </div>
          <div class="alert-top-tabs">
            <button type="button" class="alert-top-tab ${tab === 'list' ? 'active' : ''}" onclick="ZHApp.setAlertTab('list')">预警</button>
            <button type="button" class="alert-top-tab ${tab === 'rules' ? 'active' : ''}" onclick="ZHApp.setAlertTab('rules')">规则设置 (${rules.length})</button>
            <button type="button" class="alert-top-tab ${tab === 'whitelist' ? 'active' : ''}" onclick="ZHApp.setAlertTab('whitelist')">白名单</button>
            <button type="button" class="alert-top-tab ${tab === 'checklist' ? 'active' : ''}" onclick="ZHApp.setAlertTab('checklist')">结账清单</button>
          </div>
        </div>
        ${body}
      </div>
    `;
  }

  function renderAI(state, aiInfo) {
    const rawTab = state.aiTab || 'ask';
    const tab = rawTab === 'dual' ? 'ask' : rawTab;
    const cfg = aiInfo.config || {};
    const profile = aiInfo.profile || { nature: '', business: '', focus: '', corrections: [] };
    const hasProfile = !!(profile.nature || profile.business || profile.focus || profile.corrections?.length);
    const sessions = state.aiSessions || [];
    const activeSid = state.aiActiveSessionId || 0;
    const messages = state.aiMessages || [];
    const previewBundle = state.aiPreviewBundle;
    const trustDirect = !!state.aiTrustDirect;
    const modeText = cfg.mode === 'mask_only' ? '只替名称' : `名称替换 + 金额缩放(${cfg.scaleFactor || 0.514})`;

    const quickPrompts = [
      '最近一个月利润为什么变化？主要是哪些项目影响的？',
      '应收账款前五大客户是谁？集中度高不高？',
      '管理费用里哪些明细涨得最多？',
      '还没处理的高风险预警有哪些？建议先处理哪几条？',
    ];

    let bodyHtml = '';
    if (tab === 'ask') {
      const msgHtml = messages.length
        ? messages.map((m) => `
            <div class="ai-wb-msg ${m.role === 'user' ? 'user' : 'assistant'}">
              <div>${esc(m.real_text)}</div>
              ${m.role === 'assistant' && m.masked_text ? `
                <div class="ai-wb-raw-pop">
                  <div style="font-weight:600;color:#92400E;margin-bottom:4px;">脱敏 AI 原文对照（系统已自动还原）</div>
                  <div>${esc(m.masked_text)}</div>
                </div>
              ` : ''}
            </div>
          `).join('')
        : `
          <div class="ai-wb-empty">
            <div style="font-size:22px;color:#F59E0B;margin-bottom:6px;">✦</div>
            <div style="font-size:16px;font-weight:600;color:#0F172A;">问问这个账套</div>
            <div class="muted" style="font-size:12.5px;margin-top:6px;line-height:1.6;">
              AI 会自动查询脱敏副本库：报表对比、科目余额、核算项目排名、凭证分录、预警与自查备注。也可以在报表、穿透或预警卡片点「问 AI」。
            </div>
            <div class="ai-wb-chips">
              ${quickPrompts.map((qp) => `<button type="button" class="ai-wb-chip" onclick="ZHApp.pickAiQuickPrompt('${esc(qp)}')">${esc(qp)}</button>`).join('')}
            </div>
          </div>
        `;

      const rightContent = previewBundle ? `
        <div class="ai-wb-masked-box">
          <div style="font-weight:600;color:#92400E;margin-bottom:4px;">1. 打码后的问题（将发给 AI）</div>
          <div style="white-space:pre-wrap;color:#0F172A;">${esc(previewBundle.maskedPrompt)}</div>
        </div>
        <div class="ai-wb-masked-box">
          <div style="font-weight:600;color:#92400E;margin-bottom:4px;">2. 脱敏后的公司背景与纠偏记忆</div>
          <div class="muted" style="font-size:11.5px;line-height:1.5;">
            性质：${esc(previewBundle.maskedProfile?.nature || '未填写')}<br/>
            业务：${esc(previewBundle.maskedProfile?.business || '未填写')}<br/>
            纠偏：${esc((previewBundle.maskedProfile?.corrections || []).join('；') || '无')}
          </div>
        </div>
        <div class="ai-wb-masked-box">
          <div style="font-weight:600;color:#92400E;margin-bottom:4px;">3. 5 只读工具脱敏数据包（<code>workbench-masked.sqlite</code>）</div>
          <pre style="max-height:160px;overflow:auto;font-size:11px;margin:0;white-space:pre-wrap;color:#334155;">${esc(JSON.stringify(previewBundle.maskedPayload?.tools?.tool_account_balances?.slice(0, 6) || [], null, 2))}</pre>
        </div>
        <div class="ai-wb-masked-box" style="background:#FFFBEB;">
          <div class="toolbar" style="justify-content:space-between;margin-bottom:8px;">
            ${cfg.hasApiKey
              ? `<button type="button" class="btn btn-navy btn-xs" onclick="ZHApp.confirmAiSend()">确认调用 ${esc(cfg.model || 'AI 接口')} 发送</button>`
              : `<span class="badge badge-amber">未配 API Key，可免费走外部网页版闭环</span>`}
            <button type="button" class="btn btn-default btn-xs" onclick="ZHApp.copyAiMaskedBundle()">一键复制脱敏提问包</button>
          </div>
          <textarea id="aiPasteReplyInput" class="input" rows="3" placeholder="如用豆包/DeepSeek 网页版提问，把 AI 回复粘到这里，点下方「还原并写入对话」即可在左侧查看还原结果 + 悬停对照原文..." style="width:100%;font-size:12px;"></textarea>
          <div class="toolbar" style="justify-content:flex-end;margin-top:6px;">
            <button type="button" class="btn btn-primary btn-xs" onclick="ZHApp.pasteAiReply()">还原回复并写入左侧对话</button>
          </div>
        </div>
      ` : `
        <div style="margin:auto;text-align:center;max-width:300px;padding:30px 10px;color:#64748B;">
          <div style="font-size:20px;margin-bottom:8px;">🛡</div>
          <div style="font-size:12.5px;line-height:1.7;">
            点「预览后发送」，这里会先显示要发出去的全部内容：打码后的问题、预先查好的脱敏数据、公司背景与口径记忆，<strong>你确认后才发送</strong>（或一键复制给豆包/DeepSeek 网页版）。
          </div>
        </div>
      `;

      bodyHtml = `
        <div class="ai-wb-grid">
          <div class="ai-wb-sidebar">
            <button type="button" class="btn btn-navy btn-full" onclick="ZHApp.createAiSession()">+ 新对话</button>
            <div class="muted" style="font-size:11.5px;line-height:1.4;padding:0 2px;">提问后对话会保存在这里（存在本地 SQLite 数据库）。</div>
            <div class="ai-wb-sess-list">
              ${sessions.map((s) => `
                <div class="ai-wb-sess-item ${s.id === activeSid ? 'active' : ''}" onclick="ZHApp.selectAiSession(${s.id})">
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(s.title || '新对话')}</span>
                  <button type="button" class="ai-wb-sess-del" title="删除会话" onclick="event.stopPropagation();ZHApp.deleteAiSession(${s.id})">×</button>
                </div>
              `).join('') || '<div class="muted" style="font-size:11.5px;padding:6px 2px;">暂无历史对话</div>'}
            </div>
          </div>

          <div class="ai-wb-real-pane">
            <div class="ai-wb-pane-head">
              <div><strong style="font-size:13px;">👁 真实视图</strong> <span class="muted" style="font-size:11.5px;">名称、金额已还原，悬停可看 AI 原文</span></div>
            </div>
            <div class="ai-wb-chat-body" id="aiChatBody">${msgHtml}</div>
            <div class="ai-wb-composer">
              <textarea id="aiPromptInput" placeholder="用真实名称提问就行。例如：广西百矿铝业有限公司的应收账款有哪些变化？发送前会自动换成代号、金额按系数换算" oninput="ZHApp.setAiDraft(this.value)" onkeydown="if((event.ctrlKey||event.metaKey)&&event.key==='Enter'){event.preventDefault();ZHApp.submitAiAsk();}">${esc(state.aiPromptDraft || '')}</textarea>
              <div class="ai-wb-composer-foot">
                <label class="alert-toggle-wrap">
                  <input type="checkbox" style="display:none;" ${trustDirect ? 'checked' : ''} onchange="ZHApp.toggleAiTrustDirect(this.checked)" />
                  <span class="alert-switch"></span>
                  <span>信任当前规则，直接发送</span>
                </label>
                <div class="toolbar">
                  <span class="muted" style="font-size:11.5px;">Ctrl + Enter 发送</span>
                  <button type="button" class="btn btn-navy btn-xs" style="padding:7px 14px;" onclick="ZHApp.submitAiAsk()">${trustDirect && cfg.hasApiKey ? '直接发送' : '预览后发送'}</button>
                </div>
              </div>
            </div>
          </div>

          <div class="ai-wb-masked-pane">
            <div class="ai-wb-pane-head">
              <div><strong style="font-size:13px;">🛡 脱敏视图</strong> <span class="muted" style="font-size:11.5px;">实际发给 AI ...</span></div>
              <div class="toolbar" style="gap:4px;">
                <span class="ai-wb-status-pill ${hasProfile ? 'ok' : ''}" onclick="ZHApp.setAiTab('profile')">${hasProfile ? '已填公司背景' : '未填公司背景'}</span>
                <span class="ai-wb-status-pill" onclick="ZHApp.setAiTab('rules')">${esc(modeText)}</span>
                <span class="ai-wb-status-pill ${cfg.hasApiKey ? 'ok' : 'warn'}" onclick="ZHApp.setAiTab('api')">${cfg.hasApiKey ? `已配 ${esc(cfg.model)}` : '未配置 AI 接口'}</span>
              </div>
            </div>
            <div class="ai-wb-masked-body">${rightContent}</div>
          </div>
        </div>
      `;
    } else if (tab === 'profile') {
      const curBook = state.books.find((b) => b.id === state.bookId) || {};
      const corrs = profile.corrections || [];
      const totalChars = (profile.business?.length || 0) + (profile.preference?.length || 0);
      bodyHtml = `
        <div class="card" style="border-radius:12px;">
          <div class="card-head">
            <div class="toolbar">
              <div class="card-title">公司背景与分析偏好</div>
              <label class="alert-toggle-wrap">
                <input id="profEnabled" type="checkbox" style="display:none;" ${profile.enabled !== false ? 'checked' : ''} />
                <span class="alert-switch"></span>
              </label>
            </div>
            <button type="button" class="btn btn-navy btn-xs" style="padding:6px 14px;" onclick="ZHApp.saveAiProfile()">保存</button>
          </div>
          <p class="muted" style="font-size:12px;line-height:1.6;margin:0 0 8px;">
            告诉 AI 这家公司是做什么的、你最关心什么，回答会更贴近业务。可以不填。只对当前账套“${esc(curBook.name || '')}”生效；发给 AI 前和提问一样脱敏（公司、客户、产品名称换成代号）。这里只是背景参考：金额仍以系统数据为准，AI 不会因为这里写的内容去编造数字。
          </p>
          <div class="ai-tpl-chips">
            <span class="muted" style="font-size:12px;">从模板开始：</span>
            ${[['general', '通用'], ['baikuang', '百矿集团总部'], ['trade', '商贸 / 批发零售'], ['mfg', '制造业 / 能源'], ['service', '服务 / 咨询 / 软件'], ['agency', '代账 / 集团财务共享']].map(([k, lb]) =>
              `<button type="button" class="ai-tpl-chip" onclick="ZHApp.applyProfileTemplate('${k}')">${lb}</button>`
            ).join('')}
          </div>
          <div class="grid-2" style="margin-bottom:10px;">
            <label class="field"><span>企业性质与所属板块</span><input id="profNature" class="input" value="${esc(profile.nature || '')}" placeholder="如：民营企业（吉利控股旗下三级子公司）" /></label>
            <label class="field"><span>重点关注指标</span><input id="profFocus" class="input" value="${esc(profile.focus || '')}" placeholder="如：毛利率、现金流安全、管理费用率" /></label>
          </div>
          <label class="field"><span>公司背景</span>
            <textarea id="profBusiness" rows="4" class="input" placeholder="例如：华东地区的建材贸易公司，主要卖瓷砖和卫浴；3-5 月、9-11 月是旺季；运费记在销售费用-运输费；股东借款挂其他应付款。">${esc(profile.business || '')}</textarea>
          </label>
          <label class="field" style="margin-top:10px;"><span>分析偏好</span>
            <textarea id="profPreference" rows="4" class="input" placeholder="例如：读者是老板，用通俗的话；最关心毛利率和回款；先结论后原因，控制在 500 字以内。">${esc(profile.preference || '')}</textarea>
          </label>
          <div class="toolbar" style="justify-content:flex-end;margin-top:8px;">
            <span class="muted mono" style="font-size:12px;">${totalChars} 字</span>
            <button type="button" class="btn btn-navy btn-xs" style="padding:6px 14px;" onclick="ZHApp.saveAiProfile()">保存</button>
          </div>

          <div style="margin-top:16px;padding-top:14px;border-top:1px solid #F1F5F9;">
            <div class="card-title" style="font-size:13px;margin-bottom:8px;">特殊会计口径与人工纠偏记忆（${corrs.length} 条 · 发给 AI 前自动脱敏）</div>
            <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:10px;">
              ${corrs.map((c, idx) => `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;background:#F8FAFC;border:1px solid #E2E8F0;padding:7px 10px;border-radius:8px;font-size:12.5px;">
                  <span>${idx + 1}. ${esc(c)}</span>
                  <button type="button" class="btn btn-default btn-xs" onclick="ZHApp.removeAiCorrection(${idx})">删除</button>
                </div>
              `).join('') || '<div class="muted" style="font-size:12px;">暂无特殊口径纠偏记录</div>'}
            </div>
            <div class="toolbar">
              <input id="newCorrectionInput" class="input" style="flex:1;" placeholder="例：本部 6051 为技术服务收入，无对应 6401 成本属正常结构" />
              <button type="button" class="btn btn-default btn-xs" onclick="ZHApp.addAiCorrection()">+ 添加纠偏规则</button>
            </div>
          </div>
        </div>
      `;
    } else if (tab === 'rules') {
      const baseF = Number(cfg.baseFactor ?? cfg.scaleFactor ?? 0.514);
      const mag = Number(cfg.magnitude ?? 1);
      const finalScale = cfg.mode === 'mask_only' ? 1 : Number((baseF * mag).toFixed(6));
      const exAmt = Math.round(1000000 * finalScale);
      const dimModes = cfg.dimModes || {};
      const dimStats = aiInfo.dimStats || {};
      const kws = cfg.customKeywords || [];
      const dictList = (aiInfo.dict || []).filter((d) => {
        if ((state.aiDictFilterCat || '全部') !== '全部' && d.category !== state.aiDictFilterCat) return false;
        const q = (state.aiDictSearch || '').trim().toLowerCase();
        if (q && !(d.real_name + d.masked_name + d.aliases + d.category).toLowerCase().includes(q)) return false;
        return true;
      });
      const dictCats = ['全部', ...new Set((aiInfo.dict || []).map((d) => d.category))];
      const ms = aiInfo.maskedStatus || { counts: {}, meta: {} };
      const leak = state.aiLeakResult;
      const testRes = state.aiTestMaskResult;

      bodyHtml = `
        <div class="ai-rules-grid">
          <div>
            <div class="card" style="border-radius:12px;">
              <div class="card-head"><div class="card-title">脱敏方式</div></div>
              <div class="ai-cfg-row">
                <div class="ai-cfg-label">模式</div>
                <div>
                  <div class="seg-group">
                    <button type="button" class="seg-btn ${cfg.mode === 'mask_only' ? 'active' : ''}" onclick="ZHApp.setAiRuleOption({ mode: 'mask_only' })">只替换名称</button>
                    <button type="button" class="seg-btn ${cfg.mode !== 'mask_only' ? 'active' : ''}" onclick="ZHApp.setAiRuleOption({ mode: 'mask_and_scale' })">名称替换 + 金额缩放</button>
                  </div>
                  <div class="muted" style="font-size:11.5px;margin-top:5px;">所有金额乘以同一个系数，比例、结构、勾稽关系不变，AI 看不出真实规模。</div>
                </div>
              </div>
              <div class="ai-cfg-row">
                <div class="ai-cfg-label">金额系数</div>
                <div>
                  <div class="ai-factor-row">
                    <div>
                      <div class="muted" style="font-size:11px;margin-bottom:3px;">脱敏系数 (0~1)</div>
                      <input id="aiBaseFactorInput" type="number" step="0.0001" min="0.01" max="1" class="input mono" style="width:110px;padding:5px 8px;" value="${baseF}" onchange="ZHApp.saveAiConfig()" />
                    </div>
                    <span class="muted" style="padding-top:14px;">×</span>
                    <div>
                      <div class="muted" style="font-size:11px;margin-bottom:3px;">量级（放大或缩小）</div>
                      <select id="aiMagSelect" class="input" style="width:140px;padding:5px 8px;" onchange="ZHApp.saveAiConfig()">
                        ${[[0.01, '缩小 · 百分之一'], [0.1, '缩小 · 十分之一'], [1, '原量级 (×1)'], [10, '放大 · 十倍'], [100, '放大 · 百倍']].map(([v, lb]) =>
                          `<option value="${v}" ${mag === v ? 'selected' : ''}>${lb}</option>`
                        ).join('')}
                      </select>
                    </div>
                    <span class="muted" style="padding-top:14px;">=</span>
                    <div>
                      <div class="muted" style="font-size:11px;margin-bottom:3px;">最终系数</div>
                      <div class="mono" style="font-size:16px;font-weight:700;color:#0F172A;padding:4px 6px;">${finalScale}</div>
                    </div>
                    <button type="button" class="btn btn-default btn-xs" style="margin-top:14px;" onclick="ZHApp.randomizeAiFactor()">↻ 随机系数</button>
                  </div>
                  <div class="muted" style="font-size:11.5px;margin-top:6px;">
                    例：真实 <strong class="mono">1,000,000</strong> 元，AI 那边看到的是 <strong class="mono">${exAmt.toLocaleString('zh-CN')}</strong>（${(exAmt / 10000).toFixed(1)} 万）元。同一账套建议固定系数，改了后新旧对话金额口径不同。
                  </div>
                </div>
              </div>
              <div class="ai-cfg-row">
                <div class="ai-cfg-label">凭证摘要</div>
                <div>
                  <label class="alert-toggle-wrap">
                    <input type="checkbox" style="display:none;" ${cfg.allowSummary ? 'checked' : ''} onchange="ZHApp.setAiRuleOption({ allowSummary: this.checked })" />
                    <span class="alert-switch"></span>
                    <span>允许发送摘要</span>
                  </label>
                  <div class="muted" style="font-size:11.5px;margin-top:4px;">默认完全不发送，AI 只能看到凭证的科目、金额、日期和核算项目代号。</div>
                </div>
              </div>
              <div class="ai-cfg-row">
                <div class="ai-cfg-label">税号、银行账号</div>
                <div>
                  <div style="color:#16A34A;font-size:12px;font-weight:600;">✓ 始终删除</div>
                  <div class="muted" style="font-size:11.5px;margin-top:3px;">直接删除，不进副本库；提问和摘要里出现的手机号、身份证号、银行卡号、税号、邮箱自动换成 [手机号] 这类占位符。</div>
                </div>
              </div>
            </div>

            <div class="card" style="border-radius:12px;">
              <div class="card-head"><div class="card-title">核算维度</div></div>
              <p class="muted" style="font-size:12px;margin:0 0 10px;">客户、供应商、人员这类具体对象默认换成代号（如“客户_001”）。部门、业务线这类分类不涉及具体对象，也可按需保留原名让 AI 更好理解。</p>
              <table class="data-table">
                <thead><tr><th>维度</th><th class="num">项目数</th><th>发给 AI 时</th></tr></thead>
                <tbody>
                  ${['客户', '人员', '供应商', '部门'].map((d) => {
                    const dm = dimModes[d] || 'mask';
                    const sample = d === '客户' ? '客户_001' : (d === '人员' ? '员工_001' : (d === '供应商' ? '供应商_001' : '部门_001'));
                    return `
                      <tr>
                        <td><strong>${d}</strong></td>
                        <td class="num mono">${dimStats[d] ?? 0}</td>
                        <td>
                          <div class="seg-group">
                            <button type="button" class="seg-btn ${dm !== 'keep' ? 'active' : ''}" onclick="ZHApp.setAiDimMode('${d}', 'mask')">换成代号 (${sample})</button>
                            <button type="button" class="seg-btn ${dm === 'keep' ? 'active' : ''}" onclick="ZHApp.setAiDimMode('${d}', 'keep')">保留原名</button>
                          </div>
                        </td>
                      </tr>
                    `;
                  }).join('')}
                </tbody>
              </table>
            </div>

            <div class="card" style="border-radius:12px;">
              <div class="card-head">
                <div class="card-title">自定义关键词</div>
                <button type="button" class="btn btn-default btn-xs" onclick="ZHApp.openAddKeywordModal()">+ 添加</button>
              </div>
              <p class="muted" style="font-size:12px;margin:0 0 8px;">品牌名、产品名、老板的名字、项目代号等。提问、摘要、备注里出现时一律替换；替换留空时自动编号“关键词_001”。</p>
              ${kws.length ? `
                <div style="display:flex;flex-wrap:wrap;gap:6px;">
                  ${kws.map((kw, idx) => `
                    <span class="alert-chip" style="display:inline-flex;align-items:center;gap:6px;">
                      <strong>${esc(kw.word)}</strong> → <span class="mono">${esc(kw.replacement || `关键词_${String(idx + 1).padStart(3, '0')}`)}</span>
                      <button type="button" style="border:0;background:transparent;cursor:pointer;color:#94A3B8;" onclick="ZHApp.removeAiKeyword(${idx})">×</button>
                    </span>
                  `).join('')}
                </div>
              ` : '<div class="muted" style="font-size:12px;">还没有自定义关键词。</div>'}
            </div>

            <div class="card" style="border-radius:12px;">
              <div class="card-head">
                <div>
                  <div class="card-title">脱敏字典</div>
                  <p class="muted" style="font-size:11.5px;margin:2px 0 0;">真实名称和代号的对照，只存在主库里；新增对象按顺序追加，已有代号不变</p>
                </div>
              </div>
              <div class="toolbar" style="margin-bottom:10px;">
                <select class="input" style="width:130px;padding:5px 8px;" onchange="ZHApp.setAiDictFilter('aiDictFilterCat', this.value)">
                  ${dictCats.map((c) => `<option value="${esc(c)}" ${(state.aiDictFilterCat || '全部') === c ? 'selected' : ''}>${c === '全部' ? '全部类型' : esc(c)}</option>`).join('')}
                </select>
                <input class="input" style="width:200px;padding:5px 8px;" placeholder="搜索名称、代号、别名" value="${esc(state.aiDictSearch || '')}" oninput="ZHApp.setAiDictFilter('aiDictSearch', this.value)" />
                <span class="muted mono" style="font-size:12px;">${dictList.length} 条</span>
              </div>
              <div class="table-wrap" style="max-height:320px;overflow:auto;">
                <table class="data-table">
                  <thead><tr><th>类型</th><th>真实名称</th><th>发给 AI 的</th><th class="num">操作</th></tr></thead>
                  <tbody>
                    ${dictList.slice(0, 80).map((d) => {
                      const effMask = dimModes[d.category] === 'keep' ? '(保留原名)' : d.masked_name;
                      return `
                        <tr>
                          <td><span class="badge badge-gray">${esc(d.category)}</span></td>
                          <td>${esc(d.real_name)}${d.aliases ? `<div class="muted" style="font-size:11px;">别名：${esc(d.aliases)}</div>` : ''}</td>
                          <td class="mono">${esc(effMask)}</td>
                          <td class="num"><a href="javascript:void(0)" style="color:#2563EB;font-size:12px;text-decoration:none;" onclick="ZHApp.openEditDictModal(${d.id})">调整</a></td>
                        </tr>
                      `;
                    }).join('')}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div>
            <div class="card" style="border-radius:12px;">
              <div class="card-head"><div class="card-title">🛡 脱敏副本库</div></div>
              <p class="muted" style="font-size:12px;line-height:1.6;margin:0 0 8px;">
                和主库物理隔离的另一个数据库文件（<code>workbench-masked.sqlite</code>），只有代号和处理后的金额。AI 查询工具代码层面打不开主库。
              </p>
              <div class="muted" style="font-size:11.5px;margin-bottom:10px;">
                当前规模：${ms.counts.tb || 0} 条余额 · ${ms.counts.je || 0} 条分录 · ${ms.sizeKb || 0} KB
              </div>
              <div class="toolbar">
                <button type="button" class="btn btn-default btn-xs" onclick="ZHApp.resyncMaskedDb()">↻ 重新生成</button>
                <button type="button" class="btn btn-default btn-xs" onclick="ZHApp.runAiLeakCheck()">🔍 泄露自查</button>
              </div>
              ${leak ? `
                <div class="alert-inline ${leak.ok ? 'pass' : 'error'}" style="margin-top:10px;margin-bottom:0;">
                  ${leak.ok
                    ? `✓ 自查通过：已扫描 ${leak.scannedRows} 行脱敏库记录，未发现公司/客商明文与手机号/银行卡/税号泄露（${esc(leak.checkedAt)}）`
                    : `× 发现 ${leak.leakCount} 处疑似明文残留：${leak.leaks.slice(0, 3).map((l) => `${l.table}:${l.type}`).join('、')}`}
                </div>
              ` : ''}
            </div>

            <div class="card" style="border-radius:12px;">
              <div class="card-head"><div class="card-title">试一试</div></div>
              <p class="muted" style="font-size:12px;margin:0 0 8px;">输入一段文字（如摘要或问题），看发给 AI 时会变成什么样。</p>
              <textarea id="aiTestMaskInput" rows="4" class="input" placeholder="例：付张伟报销差旅费 3,200.00 元，电话 13812345678">${esc(testRes?.original || '')}</textarea>
              <div class="toolbar" style="justify-content:flex-end;margin-top:8px;">
                <button type="button" class="btn btn-default btn-xs" onclick="ZHApp.runAiTestMask()">看打码效果</button>
              </div>
              ${testRes ? `
                <div style="margin-top:10px;background:#FFFDF5;border:1px solid #FDE68A;border-radius:8px;padding:10px;font-size:12px;">
                  <div style="font-weight:600;color:#92400E;margin-bottom:4px;">脱敏结果：</div>
                  <div style="white-space:pre-wrap;color:#0F172A;">${esc(testRes.masked)}</div>
                  ${(testRes.piiHits?.length || testRes.entityHits?.length) ? `
                    <div class="muted" style="font-size:11px;margin-top:6px;">
                      命中：${[...(testRes.piiHits || []), ...(testRes.entityHits || [])].join(' · ')}
                    </div>
                  ` : ''}
                </div>
              ` : ''}
            </div>
          </div>
        </div>
      `;
    } else if (tab === 'api') {
      const vendor = cfg.provider || 'deepseek';
      const vendors = [
        { k: 'deepseek', name: 'DeepSeek', url: 'https://api.deepseek.com/v1', consoleUrl: 'https://platform.deepseek.com', steps: ['打开 DeepSeek 开放平台 (platform.deepseek.com)，用手机号注册登录', '左侧点「API Keys」→「创建 API Key」，复制以 sk- 开头的密钥（只显示一次）', '在「充值」里充一点余额，回到这里粘贴密钥，点「从接口拉取」选模型'] },
        { k: 'qwen', name: '通义千问 (阿里云百炼)', url: 'https://dashscope.aliyuncs.com/compatible-mode/v1', consoleUrl: 'https://bailian.console.aliyun.com', steps: ['登录阿里云百炼控制台 (bailian.console.aliyun.com)', '右上角头像 → API-KEY 管理 → 创建新的 API-KEY', '复制密钥粘贴到左侧，推荐模型 qwen-plus 或 qwen-max'] },
        { k: 'doubao', name: '豆包 (火山方舟)', url: 'https://ark.cn-beijing.volces.com/api/v3', consoleUrl: 'https://console.volcengine.com/ark', steps: ['登录火山引擎方舟控制台，开通推理接入点', '在「API Key 管理」中创建并复制密钥', '左侧「模型」填你的推理接入点 ID (ep-...) 或模型名'] },
        { k: 'kimi', name: 'Kimi (月之暗面)', url: 'https://api.moonshot.cn/v1', consoleUrl: 'https://platform.moonshot.cn', steps: ['打开 Moonshot AI 开放平台 (platform.moonshot.cn)', '进入「API Key 管理」新建密钥', '粘贴密钥，推荐模型 moonshot-v1-8k 或 moonshot-v1-32k'] },
        { k: 'custom', name: '其他兼容 OpenAI 的接口', url: '自己填接口地址', consoleUrl: '', steps: ['填写兼容 OpenAI /v1/chat/completions 协议的根地址（含 /v1）', '如内网部署 Ollama，可填 http://127.0.0.1:11434/v1', '填写模型名称后点击「测试连通性」验证'] },
      ];
      const curV = vendors.find((v) => v.k === vendor) || vendors[0];
      const fetched = state.aiFetchedModels || [];

      bodyHtml = `
        <div class="ai-rules-grid">
          <div class="card" style="border-radius:12px;">
            <div class="card-head"><div class="card-title">选择服务商</div></div>
            <div class="ai-vendor-grid">
              ${vendors.map((v) => `
                <button type="button" class="ai-vendor-card ${vendor === v.k ? 'active' : ''}" onclick="ZHApp.fillAiPreset('${v.k}')">
                  <div class="ai-vendor-name">${esc(v.name)}</div>
                  <div class="ai-vendor-url">${esc(v.url)}</div>
                </button>
              `).join('')}
            </div>

            <div class="login-form">
              <label class="field"><span>接口地址 *</span>
                <input id="aiBaseUrlInput" class="input" value="${esc(cfg.baseUrl || 'https://api.deepseek.com/v1')}" />
                <span class="muted" style="font-size:11.5px;">填写 OpenAI 兼容的根地址。软件会自动拼接 /chat/completions。</span>
              </label>
              <label class="field"><span>API Key *</span>
                <input id="aiKeyInput" type="password" class="input" placeholder="${cfg.hasApiKey ? `已配置 (${cfg.apiKeyMasked})，留空保持不变` : '填写 API Key'}" />
                <span class="muted" style="font-size:11.5px;">密钥单独加密保存在本机，不在账套数据库里，也不会发给除服务商以外的任何地方。</span>
              </label>
              <label class="field"><span>模型 *</span>
                <div class="toolbar">
                  <input id="aiModelInput" class="input" style="flex:1;" value="${esc(cfg.model || 'deepseek-chat')}" />
                  <button type="button" class="btn btn-default btn-xs" style="padding:7px 12px;" onclick="ZHApp.fetchAiModels()">从接口拉取</button>
                </div>
                ${fetched.length ? `
                  <div class="ai-tpl-chips" style="margin-top:6px;">
                    ${fetched.slice(0, 12).map((m) => `<button type="button" class="ai-tpl-chip" onclick="document.getElementById('aiModelInput').value='${esc(m)}'">${esc(m)}</button>`).join('')}
                  </div>
                ` : ''}
                <span class="muted" style="font-size:11.5px;">请以账号已开通的模型 ID 为准。</span>
              </label>
              <div class="toolbar" style="justify-content:flex-end;margin-top:8px;">
                <button type="button" class="btn btn-default" onclick="ZHApp.testAiConn()">↻ 测试连通性</button>
                <button type="button" class="btn btn-navy" onclick="ZHApp.saveAiConfig()">保存</button>
              </div>
            </div>
          </div>

          <div>
            <div class="card" style="border-radius:12px;">
              <div class="card-head"><div class="card-title">🔑 三步获取 ${esc(curV.name)} 的 Key</div></div>
              <div class="ai-step-list">
                ${curV.steps.map((st, idx) => `<div class="ai-step-item"><span class="ai-step-num">${idx + 1}</span><span>${esc(st)}</span></div>`).join('')}
              </div>
              ${curV.consoleUrl ? `<a href="${curV.consoleUrl}" target="_blank" style="font-size:12px;color:#2563EB;text-decoration:none;">打开 ${esc(curV.name)} 控制台 ↗</a>` : ''}
            </div>
            <div class="card" style="border-radius:12px;">
              <div class="card-head"><div class="card-title">不配置也能用</div></div>
              <p class="muted" style="font-size:12px;line-height:1.6;margin:0;">
                不配置 AI 接口时，导入、报表、穿透、预警、导出 Excel 都完整可用；在「提问」页点「预览后发送」也可一键复制脱敏提问包给网页版豆包/DeepSeek，再把回复粘回来自动还原。
              </p>
            </div>
          </div>
        </div>
      `;
    } else if (tab === 'offline') {
      const rest = state.offlineRestoreResult;
      bodyHtml = `
        <div class="grid-2">
          <div class="card" style="border-radius:12px;">
            <div class="card-head">
              <div class="card-title">1. 导出物理脱敏数据包（.xlsx）</div>
              <a class="btn btn-navy btn-xs" href="/api/ai/offline/export?bookId=${state.bookId}&period=${encodeURIComponent(state.period)}" target="_blank">下载脱敏 .xlsx 数据包</a>
            </div>
            <p class="muted" style="font-size:12.5px;line-height:1.6;">包含脱敏说明、脱敏科目余额表、辅助明细与脱敏序时账样本，可直接上传给豆包 / DeepSeek / Kimi 网页版分析。</p>
          </div>
          <div class="card" style="border-radius:12px;">
            <div class="card-head"><div class="card-title">2. 智能还原 AI 返回表格（.xlsx / .csv）</div></div>
            <input type="file" id="offlineTableFile" accept=".xlsx,.csv" class="input" />
            <button type="button" class="btn btn-primary btn-xs" style="margin-top:8px;" onclick="ZHApp.restoreOfflineTable()">上传并下载还原结果 .xlsx</button>
          </div>
        </div>
        <div class="card" style="border-radius:12px;">
          <div class="card-head"><div class="card-title">3. 智能还原 AI 分析文字（防误伤日期与百分比）</div></div>
          <textarea id="offlineTextInput" rows="4" class="input" placeholder="粘贴脱敏 AI 回复文本..."></textarea>
          <div class="toolbar" style="margin-top:8px;">
            <select id="offlineDecimals" class="input" style="width:130px;"><option value="2">2 位小数</option><option value="0">整数</option></select>
            <button type="button" class="btn btn-navy btn-xs" onclick="ZHApp.runOfflineTextRestore()">智能识别并还原</button>
          </div>
          ${rest ? `<pre style="margin-top:10px;white-space:pre-wrap;background:#F8FAFC;padding:12px;border:1px solid var(--border);border-radius:8px;">${esc(rest.restoredText)}</pre>` : ''}
        </div>
      `;
    }

    return `
      <div class="ai-wb-shell">
        <div class="page-head">
          <div>
            <h2>AI 工作台</h2>
            <p class="page-sub">AI 只能查询脱敏副本库。左边是真实视图，右边是实际发给 AI 的内容；回答回来后自动还原成真实名称和金额。</p>
          </div>
          <div class="alert-top-tabs">
            ${[['ask', '提问'], ['profile', '公司背景'], ['rules', '脱敏规则'], ['api', 'AI 接口'], ['offline', '离线还原']].map(([k, lb]) =>
              `<button type="button" class="alert-top-tab ${tab === k ? 'active' : ''}" onclick="ZHApp.setAiTab('${k}')">${lb}</button>`
            ).join('')}
          </div>
        </div>
        ${bodyHtml}
      </div>
    `;
  }

  return { esc, fmt, clsNum, renderHome, renderDashboard, renderDashboardTabBody, renderStatements, renderJournal, renderConsol, renderAlerts, renderAI };
})();
