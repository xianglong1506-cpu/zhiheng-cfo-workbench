window.ZHApp = (() => {
  const { esc, fmt, clsNum } = window.ZHViews;

  const DEFAULT_BI_LAYOUT = [
    { id: 'w_rev_combo', title: '收入与利润趋势', x: 0, y: 0, w: 8, h: 2, visible: true },
    { id: 'w_exp_donut', title: '期间费用结构（本年累计）', x: 8, y: 0, w: 4, h: 2, visible: true },
    { id: 'w_prof_lines', title: '盈利能力（毛利率/净利率/期间费用率）', x: 0, y: 2, w: 6, h: 2, visible: true },
    { id: 'w_wc_lines', title: '营运资金（月末）', x: 6, y: 2, w: 6, h: 2, visible: true },
    { id: 'w_maj_assets', title: '主要资产（月末）', x: 0, y: 4, w: 4, h: 2, visible: true },
    { id: 'w_maj_liab', title: '主要负债与权益（月末）', x: 4, y: 4, w: 4, h: 2, visible: true },
    { id: 'w_alert_brief', title: '风险预警摘要', x: 8, y: 4, w: 4, h: 2, visible: true },
    { id: 'w_ar_top10', title: '应收账款前 10（月末）', x: 0, y: 6, w: 6, h: 2, visible: true },
    { id: 'w_ap_top10', title: '应付账款前 10（月末）', x: 6, y: 6, w: 6, h: 2, visible: true },
  ];

  const state = {
    user: null,
    demoConfig: null,
    lanUrl: '',
    books: [],
    bookId: null,
    period: '',
    periodState: 'closed',
    page: 'home',
    homeFilter: '',
    hideOnboard: false,
    dashTab: 'overview',
    dashCache: null,
    dashFmt: { unit: 'wan', decimals: 2, pctDecimals: 1, thousands: true, rangeMonths: 12 },
    biEditing: false,
    biLayout: JSON.parse(JSON.stringify(DEFAULT_BI_LAYOUT)),
    biLayoutBackup: null,
    customTabs: [],
    auxDim: '客户',
    auxScope: 'ytd',
    auxSelectedItem: '',
    auxOperatingData: null,
    stmtType: 'BS',
    stmtSearch: '',
    stmtOnlyNonZero: false,
    stmtExpanded: false,
    stmtBookKey: '',
    stmtSlots: [],
    stmtBaseIdx: 'none',
    stmtUnit: 'yuan',
    stmtDecimals: 2,
    stmtBalMode: 'ending_only',
    stmtShowDiff: false,
    stmtShowPct: false,
    comparePeriods: [],
    jePage: 1,
    jeFilters: { excludeClosing: true },
    consolPeriod: '2026-11',
    consolTab: 'overview',
    consolMode: 'cumulative',
    consolParallelStmt: 'BS',
    consolParallelData: null,
    consolUnifiedCoa: null,
    alertTab: 'list',
    alertRules: [],
    alertWhitelist: [],
    alertFilters: { perspective: '全部', status: 'pending', category: '全部', severity: 'all', showResolved: false },
    aiTab: 'ask',
    aiPromptDraft: '',
    aiToolsPreview: null,
    aiChatResult: null,
    aiInfo: null,
    aiSessions: [],
    aiActiveSessionId: 0,
    aiMessages: [],
    aiTrustDirect: false,
    aiPreviewBundle: null,
    aiDictFilterCat: '全部',
    aiDictSearch: '',
    aiLeakResult: null,
    aiTestMaskResult: null,
    aiFetchedModels: [],
    offlineRestoreResult: null,
    candidateOverrides: {},
    reportDraft: '截至 {{会计期间}}，{{主体名称}} 实现本月营业收入 {{本月营业收入}}（本年累计 {{本年累计营业收入}}），本月净利润 {{本月净利润}}（本年累计 {{本年累计净利润}}），综合毛利率 {{综合毛利率}}，期间费用率 {{期间费用率}}。期末资产总计 {{资产总计}}，负债合计 {{负债合计}}，所有者权益合计 {{所有者权益合计}}，资产负债率 {{资产负债率}}。',
    drillStack: [],
    lastDrillData: null,
    importPreviewData: null,
    importFileBase64: '',
    importFileName: '',
  };

  function toast(msg, isErr = false) {
    const box = document.getElementById('toastBox');
    const el = document.createElement('div');
    el.className = `toast ${isErr ? 'err' : ''}`;
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
    });
    if (res.status === 401) {
      showLogin();
      throw new Error('未登录或会话过期');
    }
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `请求失败 (${res.status})`);
      return json;
    }
    if (!res.ok) throw new Error(`请求失败 (${res.status})`);
    return res;
  }

  function showLogin() {
    document.getElementById('loginWall').classList.remove('hidden');
    document.getElementById('appShell').classList.add('hidden');
  }
  function showApp() {
    document.getElementById('loginWall').classList.add('hidden');
    document.getElementById('appShell').classList.remove('hidden');
  }

  async function init() {
    bindEvents();
    const authCfg = await fetch('/api/auth/config').then((r) => r.json());
    state.demoConfig = authCfg;
    state.lanUrl = authCfg.lanUrl;
    document.getElementById('lanUrlHint').textContent = `局域网: ${authCfg.lanUrl}`;
    if (authCfg.demoMode && authCfg.demoAccounts?.length) {
      document.getElementById('demoQuickBox').classList.remove('hidden');
      document.getElementById('demoQuickBtns').innerHTML = authCfg.demoAccounts.map((a) =>
        `<button type="button" class="btn btn-default btn-xs" onclick="ZHApp.quickLogin('${a.empId}')">${esc(a.label)}</button>`
      ).join('');
    }
    try {
      const me = await api('/api/auth/me');
      state.user = me.user;
      await afterLogin();
    } catch {
      showLogin();
    }
  }

  async function afterLogin() {
    showApp();
    document.getElementById('userNameText').textContent = `${state.user.name} (${state.user.empId})`;
    const roleLabels = { owner: '负责人', analyst: '分析员', accountant: '分公司会计', viewer: '只读' };
    document.getElementById('userRoleText').textContent = roleLabels[state.user.role] || state.user.role;
    const { books } = await api('/api/books');
    state.books = books;
    if (books.length && (!state.bookId || !books.some((b) => b.id === state.bookId))) {
      state.bookId = books[0].id;
      state.period = books[0].latestPeriod || '';
    }
    syncTopSelectors();
    await loadSavedLayouts();
    await renderPage();
  }

  async function loadSavedLayouts() {
    try {
      const { layouts } = await api(`/api/dashboard/layouts?bookId=${state.bookId || 0}`);
      const ov = layouts.find((l) => l.tab_key === 'overview');
      if (ov) state.biLayout = JSON.parse(ov.config_json);
      else state.biLayout = JSON.parse(JSON.stringify(DEFAULT_BI_LAYOUT));
      state.customTabs = layouts
        .filter((l) => l.tab_key.startsWith('custom_'))
        .map((l) => ({ id: l.id, tabKey: l.tab_key, name: l.name, layout: JSON.parse(l.config_json) }));
    } catch {}
  }

  function syncTopSelectors() {
    const bkSel = document.getElementById('globalBookSelect');
    bkSel.innerHTML = state.books.map((b) => `<option value="${b.id}" ${b.id === state.bookId ? 'selected' : ''}>${esc(b.name)}</option>`).join('');
    const curBook = state.books.find((b) => b.id === state.bookId);
    const pSel = document.getElementById('globalPeriodSelect');
    const periods = curBook?.periods || [];
    if (periods.length && !periods.includes(state.period)) state.period = periods[periods.length - 1];
    pSel.innerHTML = periods.map((p) => `<option value="${p}" ${p === state.period ? 'selected' : ''}>${p}</option>`).join('');
    let pStates = {};
    try { pStates = JSON.parse(curBook?.period_states_json || '{}'); } catch {}
    state.periodState = pStates[state.period] || 'closed';
    document.getElementById('globalStateSelect').value = state.periodState;

    const badge = document.getElementById('navAlertBadge');
    if (badge) {
      const n = curBook?.openAlerts || 0;
      badge.textContent = String(n);
      badge.classList.toggle('hidden', n <= 0);
    }
  }

  function renderBiCardContent(card, bodyEl, data) {
    const f = state.dashFmt;
    const tr = data.trend || [];
    const labels = tr.map((t) => t.period);
    if (card.id.startsWith('w_rev_combo')) {
      window.ZHCharts.renderComboBarLine(bodyEl, {
        labels,
        barSeries: [{ name: '营业收入', values: tr.map((t) => t.revenueCents), color: '#2563EB' }],
        lineSeries: [
          { name: '毛利', values: tr.map((t) => t.grossProfitCents), color: '#F97316' },
          { name: '净利润', values: tr.map((t) => t.netProfitCents), color: '#00B578' },
        ],
        fmtOpts: f,
      });
    } else if (card.id.startsWith('w_exp_donut')) {
      window.ZHCharts.renderDonutCenter(bodyEl, { items: data.expenseDonutYtd || [], fmtOpts: f });
    } else if (card.id.startsWith('w_prof_lines')) {
      window.ZHCharts.renderMultiLine(bodyEl, {
        labels, isPct: true, fmtOpts: f,
        series: [
          { name: '毛利率', values: tr.map((t) => t.grossMargin), color: '#2563EB' },
          { name: '净利率', values: tr.map((t) => t.netMargin), color: '#F97316' },
          { name: '期间费用率', values: tr.map((t) => t.expRate), color: '#00B578' },
        ],
      });
    } else if (card.id.startsWith('w_wc_lines')) {
      window.ZHCharts.renderMultiLine(bodyEl, {
        labels, fmtOpts: f,
        series: [
          { name: '货币资金', values: tr.map((t) => t.cashCents), color: '#2563EB' },
          { name: '应收账款', values: tr.map((t) => t.arCents), color: '#00B578' },
          { name: '存货', values: tr.map((t) => t.invCents), color: '#F97316' },
          { name: '应付账款', values: tr.map((t) => t.apCents), color: '#8B5CF6' },
        ],
      });
    } else if (card.id.startsWith('w_maj_assets')) {
      window.ZHCharts.renderHorizontalBars(bodyEl, { items: data.majorAssetsBar || [], barColor: '#2563EB', fmtOpts: f });
    } else if (card.id.startsWith('w_maj_liab')) {
      window.ZHCharts.renderHorizontalBars(bodyEl, { items: data.majorLiabEqBar || [], barColor: '#2563EB', fmtOpts: f });
    } else if (card.id.startsWith('w_alert_brief')) {
      const ab = data.alertBrief || { high: 0, medium: 0, low: 0, perspectives: {}, topItems: [] };
      bodyEl.innerHTML = `
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:8px;">
          <div style="background:#FEF2F2;padding:6px 8px;border-radius:6px;"><div class="neg mono" style="font-size:18px;font-weight:700;">${ab.high}</div><div style="font-size:11px;">高风险</div></div>
          <div style="background:#FFFBEB;padding:6px 8px;border-radius:6px;"><div class="mono" style="font-size:18px;font-weight:700;color:#B45309;">${ab.medium}</div><div style="font-size:11px;">中风险</div></div>
          <div style="background:#EFF6FF;padding:6px 8px;border-radius:6px;"><div class="mono" style="font-size:18px;font-weight:700;color:#1E40AF;">${ab.low}</div><div style="font-size:11px;">低风险</div></div>
        </div>
        <div class="muted" style="font-size:11px;margin-bottom:6px;">核算 ${ab.perspectives['核算'] || 0} · 分析 ${ab.perspectives['分析'] || 0} · 税务 ${ab.perspectives['税务'] || 0} · 内控 ${ab.perspectives['内控'] || 0}</div>
        ${(ab.topItems || []).map((t) => `<div style="font-size:11px;padding:3px 0;border-top:1px solid var(--border);"><span class="badge ${t.severity === 'high' ? 'badge-red' : 'badge-amber'}">${esc(t.rule_code)}</span> ${esc(t.summary)}</div>`).join('') || '<div class="muted" style="font-size:12px;">当前无未处理预警</div>'}
        <button class="btn btn-default btn-xs" style="margin-top:8px;" onclick="ZHApp.go('alerts')">去预警中心</button>
      `;
    } else if (card.id.startsWith('w_ar_top10')) {
      window.ZHCharts.renderHorizontalBars(bodyEl, { items: data.arTop10 || [], showPct: true, totalCents: data.arAuxTotalCents, barColor: '#2563EB', fmtOpts: f });
    } else if (card.id.startsWith('w_ap_top10')) {
      window.ZHCharts.renderHorizontalBars(bodyEl, { items: data.apTop10 || [], showPct: true, totalCents: data.apAuxTotalCents, barColor: '#D97706', fmtOpts: f });
    }
  }

  function ensureStmtSlots() {
    const key = `${state.bookId}::${state.period}::${state.stmtType}`;
    if (state.stmtBookKey === key && state.stmtSlots?.length) return;
    state.stmtBookKey = key;
    const periods = state.books.find((b) => b.id === state.bookId)?.periods || [];
    const idx = periods.indexOf(state.period);
    const prevP = idx > 0 ? periods[idx - 1] : state.period;
    if (state.stmtType === 'PL') {
      state.stmtSlots = [
        { mode: 'month', period: state.period },
        { mode: 'ytd', period: state.period },
      ];
    } else {
      state.stmtSlots = prevP && prevP !== state.period
        ? [{ mode: 'ending', period: state.period }, { mode: 'ending', period: prevP }]
        : [{ mode: 'ending', period: state.period }, { mode: 'opening', period: state.period }];
    }
  }

  async function renderPage() {
    const canvas = document.getElementById('mainCanvas');
    document.querySelectorAll('.nav-item').forEach((el) => el.classList.toggle('active', el.dataset.page === state.page));
    if (!state.books.length && !['import', 'settings', 'feedback'].includes(state.page)) {
      canvas.innerHTML = '<div class="card">当前账号下尚未授权任何账套。</div>';
      return;
    }
    try {
      if (state.page === 'home') {
        canvas.innerHTML = window.ZHViews.renderHome(state);
      } else if (state.page === 'dashboard') {
        const cacheKey = `${state.bookId}::${state.period}::${state.dashFmt.rangeMonths}`;
        const data = await api(`/api/dashboard?bookId=${state.bookId}&period=${encodeURIComponent(state.period)}&rangeMonths=${state.dashFmt.rangeMonths}`);
        state.dashCache = { key: cacheKey, data };
        if (state.dashTab === 'dept') {
          state.auxOperatingData = await api(`/api/dashboard/aux-operating?bookId=${state.bookId}&period=${encodeURIComponent(state.period)}&dim=${encodeURIComponent(state.auxDim)}&scope=${state.auxScope}&selectedItem=${encodeURIComponent(state.auxSelectedItem)}`);
        }
        canvas.innerHTML = window.ZHViews.renderDashboard(state, data);
        mountDashboardCharts(data);
        requestAnimationFrame(() => positionDashTabSlider(false));
      } else if (state.page === 'statements') {
        ensureStmtSlots();
        const qs = `bookId=${state.bookId}&period=${encodeURIComponent(state.period)}&slots=${encodeURIComponent(JSON.stringify(state.stmtSlots))}`;
        const data = await api(`/api/statements?${qs}`);
        canvas.innerHTML = window.ZHViews.renderStatements(state, data);
      } else if (state.page === 'journal') {
        const jf = state.jeFilters || {};
        const qs = new URLSearchParams({
          bookId: String(state.bookId),
          period: state.period,
          periodFrom: jf.periodFrom || '',
          periodTo: jf.periodTo || '',
          accountCode: jf.accountCode || '',
          summary: jf.summary || '',
          aux: jf.aux || '',
          voucherNo: jf.voucherNo || '',
          minAmount: jf.minAmount || '',
          maxAmount: jf.maxAmount || '',
          direction: jf.direction || '',
          excludeClosing: jf.excludeClosing !== false ? '1' : '0',
          page: String(state.jePage),
          pageSize: '50',
        });
        const data = await api(`/api/journal?${qs.toString()}`);
        canvas.innerHTML = window.ZHViews.renderJournal(state, data);
      } else if (state.page === 'consol') {
        if (state.consolTab === 'parallel') {
          state.consolParallelData = await api(`/api/consol/parallel?period=${encodeURIComponent(state.consolPeriod)}&statement=${state.consolParallelStmt}`);
        } else if (state.consolTab === 'unified') {
          const u = await api(`/api/consol/unified-coa?period=${encodeURIComponent(state.consolPeriod)}`);
          state.consolUnifiedCoa = u.rows;
        }
        const data = await api(`/api/consol?period=${encodeURIComponent(state.consolPeriod)}&mode=${state.consolMode}`);
        canvas.innerHTML = window.ZHViews.renderConsol(state, data);
      } else if (state.page === 'alerts') {
        const [data, rulesResp, wlResp] = await Promise.all([
          api(`/api/alerts?bookId=${state.bookId}&period=${encodeURIComponent(state.period)}`),
          api('/api/alerts/rules'),
          api(`/api/alerts/whitelist?bookId=${state.bookId}`),
        ]);
        state.alertRules = rulesResp.rules || [];
        state.alertWhitelist = wlResp.rows || [];
        canvas.innerHTML = window.ZHViews.renderAlerts(state, data);
      } else if (state.page === 'ai') {
        const [aiInfo, sessResp] = await Promise.all([
          api(`/api/ai/config?bookId=${state.bookId}`),
          api(`/api/ai/sessions?bookId=${state.bookId}&sessionId=${state.aiActiveSessionId || 0}`),
        ]);
        state.aiInfo = aiInfo;
        state.aiSessions = sessResp.sessions || [];
        state.aiActiveSessionId = sessResp.activeSessionId || 0;
        state.aiMessages = sessResp.messages || [];
        canvas.innerHTML = window.ZHViews.renderAI(state, aiInfo);
      } else if (state.page === 'report') {
        await renderReportPage(canvas);
      } else if (state.page === 'import') {
        await renderImportPage(canvas);
      } else if (state.page === 'team') {
        await renderTeamPage(canvas);
      } else if (state.page === 'openapi') {
        renderOpenApiPage(canvas);
      } else if (state.page === 'settings') {
        await renderSettingsPage(canvas);
      } else if (state.page === 'feedback') {
        await renderFeedbackPage(canvas);
      }
    } catch (err) {
      canvas.innerHTML = `<div class="alert-inline error">${esc(err.message)}</div>`;
    }
  }

  function positionDashTabSlider(animate = true) {
    const track = document.getElementById('dashTabTrack');
    const slider = document.getElementById('dashTabSlider');
    const active = track?.querySelector('.dash-tab-btn.active');
    if (!track || !slider || !active) return;
    if (!animate) slider.style.transition = 'none';
    slider.style.width = `${active.offsetWidth}px`;
    slider.style.transform = `translateX(${active.offsetLeft}px)`;
    if (!animate) {
      slider.getBoundingClientRect();
      slider.style.transition = '';
    }
  }

  function mountDashboardCharts(data) {
    const f = state.dashFmt;
    const tr = data.trend || [];
    const labels = tr.map((t) => t.period);
    const tab = state.dashTab || 'overview';
    if (tab === 'overview' || state.customTabs.some((t) => t.tabKey === tab)) {
      data.kpis.forEach((k, i) => {
        const col = k.key.includes('margin') || k.key.includes('rate') || k.key.includes('debt') ? '#00B578' : '#2563EB';
        window.ZHCharts.renderSparkline(document.getElementById(`kpiSpark_${i}`), k.sparkline || [], col);
      });
      const activeLayout = tab === 'overview'
        ? state.biLayout
        : (state.customTabs.find((t) => t.tabKey === tab)?.layout || []);
      window.ZHBiGrid.mount(document.getElementById('biOverviewGridHost'), activeLayout, {
        editing: state.biEditing,
        renderBody: (card, bodyEl) => renderBiCardContent(card, bodyEl, data),
        onDuplicate: (id) => {
          const idx = activeLayout.findIndex((c) => c.id === id);
          if (idx >= 0) {
            const copy = { ...activeLayout[idx], id: `${id}_${Date.now().toString().slice(-4)}`, y: activeLayout[idx].y + 2 };
            activeLayout.push(copy);
            renderPage();
          }
        },
        onRemove: (id) => {
          const card = activeLayout.find((c) => c.id === id);
          if (card) card.visible = false;
          renderPage();
        },
      });
    } else if (tab === 'profit') {
      window.ZHCharts.renderComboBarLine(document.getElementById('profRevCostChart'), {
        labels, fmtOpts: f,
        barSeries: [{ name: '营业收入', values: tr.map((t) => t.revenueCents), color: '#2563EB' }],
        lineSeries: [{ name: '营业成本', values: tr.map((t) => t.costCents), color: '#F97316' }],
      });
      window.ZHCharts.renderMultiLine(document.getElementById('profMarginChart'), {
        labels, isPct: true, fmtOpts: f,
        series: [
          { name: '毛利率', values: tr.map((t) => t.grossMargin), color: '#2563EB' },
          { name: '净利率', values: tr.map((t) => t.netMargin), color: '#00B578' },
        ],
      });
      window.ZHCharts.renderStackedBar(document.getElementById('profExpStackChart'), {
        labels, fmtOpts: f,
        series: [
          { name: '销售费用', values: tr.map((t) => t.sellExpCents), color: '#2563EB' },
          { name: '管理费用', values: tr.map((t) => t.adminExpCents), color: '#F97316' },
          { name: '研发费用', values: tr.map((t) => t.rdExpCents), color: '#00B578' },
          { name: '财务费用', values: tr.map((t) => t.finExpCents), color: '#F59E0B' },
        ],
      });
      window.ZHCharts.renderMultiLine(document.getElementById('profExpRateChart'), {
        labels, isPct: true, area: true, fmtOpts: f,
        series: [{ name: '期间费用率', values: tr.map((t) => t.expRate), color: '#F97316' }],
      });
      window.ZHCharts.renderHorizontalBars(document.getElementById('profAdminBar'), { items: data.adminExpDetailsYtd || [], barColor: '#2563EB', fmtOpts: f });
      window.ZHCharts.renderHorizontalBars(document.getElementById('profSellBar'), { items: data.sellExpDetailsYtd || [], barColor: '#F97316', fmtOpts: f });
    } else if (tab === 'cash') {
      window.ZHCharts.renderMultiLine(document.getElementById('cashAreaChart'), {
        labels, area: true, fmtOpts: f,
        series: [{ name: '货币资金', values: tr.map((t) => t.cashCents), color: '#2563EB' }],
      });
      window.ZHCharts.renderMultiLine(document.getElementById('cashFourLineChart'), {
        labels, fmtOpts: f,
        series: [
          { name: '应收账款', values: tr.map((t) => t.arCents), color: '#2563EB' },
          { name: '应付账款', values: tr.map((t) => t.apCents), color: '#F97316' },
          { name: '预付款项', values: tr.map((t) => t.prepayCents), color: '#00B578' },
          { name: '其他应收款', values: tr.map((t) => t.otherArCents), color: '#8B5CF6' },
        ],
      });
      window.ZHCharts.renderHorizontalBars(document.getElementById('cashArTop10'), { items: data.arTop10 || [], showPct: true, totalCents: data.arAuxTotalCents, barColor: '#2563EB', fmtOpts: f });
      window.ZHCharts.renderHorizontalBars(document.getElementById('cashApTop10'), { items: data.apTop10 || [], showPct: true, totalCents: data.apAuxTotalCents, barColor: '#F59E0B', fmtOpts: f });
      window.ZHCharts.renderMultiLine(document.getElementById('cashRatioChart'), {
        labels, isRatio: true, fmtOpts: f,
        series: [
          { name: '流动比率', values: tr.map((t) => t.currentRatio), color: '#2563EB' },
          { name: '速动比率', values: tr.map((t) => t.quickRatio), color: '#00B578' },
        ],
      });
      window.ZHCharts.renderMultiLine(document.getElementById('cashDebtChart'), {
        labels, isPct: true, area: true, fmtOpts: f,
        series: [{ name: '资产负债率', values: tr.map((t) => t.debtRatio), color: '#DC2626' }],
      });
    } else if (tab === 'dept' && state.auxOperatingData) {
      const itTr = state.auxOperatingData.itemTrend || [];
      window.ZHCharts.renderMultiLine(document.getElementById('auxItemTrendChart'), {
        labels: itTr.map((x) => x.period), fmtOpts: f,
        series: [
          { name: '收入', values: itTr.map((x) => x.revenueCents), color: '#2563EB' },
          { name: '贡献利润', values: itTr.map((x) => x.contribProfitCents), color: '#00B578' },
        ],
      });
    }
  }

  async function renderReportPage(canvas) {
    const prev = await api('/api/report/preview', {
      method: 'POST',
      body: JSON.stringify({ bookId: state.bookId, period: state.period, customText: state.reportDraft }),
    });
    canvas.innerHTML = `
      <div class="page-head">
        <div><h2>积木式报告导出（含 {{动态取数标签}} 与可编辑 .docx）</h2><p class="page-sub">未配置 AI Key 时也能一键生成完整数表 Word 报告</p></div>
        <div class="toolbar">
          <select id="reportTplSelect" class="input" style="width:180px;"><option value="monthly_analysis">月度财务经营分析报告</option><option value="board_brief">董事局财务简报</option></select>
          <button class="btn btn-primary" onclick="ZHApp.downloadDocx()">导出可编辑 Word (.docx)</button>
        </div>
      </div>
      <div class="card">
        <div class="toolbar" style="margin-bottom:10px;">
          ${prev.availableTags.map((t) => `<button class="btn btn-default btn-xs" onclick="ZHApp.insertReportTag('${esc(t)}')">{{${esc(t)}}}</button>`).join('')}
        </div>
        <div class="grid-2">
          <div>
            <div class="card-title" style="margin-bottom:6px;">手写分析段落</div>
            <textarea id="reportDraftInput" rows="7" class="input" oninput="ZHApp.updateReportDraft(this.value)">${esc(state.reportDraft)}</textarea>
            <button class="btn btn-default btn-xs" style="margin-top:8px;" onclick="ZHApp.renderPage()">刷新动态取数预览</button>
          </div>
          <div>
            <div class="card-title" style="margin-bottom:6px;">实时渲染正文预览</div>
            <div style="background:#F8FAFC;border:1px solid var(--border);border-radius:6px;padding:12px;min-height:150px;white-space:pre-wrap;line-height:1.7;">${esc(prev.rendered)}</div>
          </div>
        </div>
      </div>
    `;
  }

  async function renderImportPage(canvas) {
    const { presets } = await api('/api/import/presets');
    const p = state.importPreviewData;
    canvas.innerHTML = `
      <div class="page-head"><div><h2>多 ERP 数据导入与 6 项硬校验门禁</h2><p class="page-sub">导入任意公司真实表格后自动将该账套升级为「真实已导入」</p></div></div>
      <div class="card">
        <div class="grid-3">
          <label class="field"><span>1. 选择目标账套</span><select id="impBookSelect" class="input">${state.books.map((b) => `<option value="${b.id}" ${b.id === state.bookId ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>
          <label class="field"><span>2. ERP 适配预设</span><select id="impPresetSelect" class="input">${presets.map((pr) => `<option value="${esc(pr.name)}">${esc(pr.name)}</option>`).join('')}</select></label>
          <label class="field"><span>3. 上传 .xlsx / .csv</span><input type="file" id="impFileInput" accept=".xlsx,.csv" class="input" onchange="ZHApp.handleImportFile(this)" /></label>
        </div>
      </div>
      ${p ? `
        <div class="card">
          <div class="card-head">
            <div class="card-title">4. 识别结果与门禁报告（${esc(state.importFileName)}）</div>
            <button class="btn btn-primary" ${p.ok ? '' : 'disabled'} onclick="ZHApp.commitUploadedImport()">${p.ok ? '全部门禁通过，确认入库' : '存在错误，已阻断'}</button>
          </div>
          ${(p.gates || []).map((g) => `<div class="alert-inline ${g.passed ? (g.warning ? 'warn' : 'pass') : 'error'}"><strong>[${esc(g.code)}] ${esc(g.name)}</strong>：${esc(g.message)}</div>`).join('')}
        </div>
      ` : ''}
    `;
  }

  async function renderTeamPage(canvas) {
    const data = await api('/api/team/users');
    canvas.innerHTML = `
      <div class="page-head">
        <div><h2>团队权限矩阵（共 ${data.users.length} 名成员）与审计日志</h2></div>
        ${state.user.role === 'owner' ? '<button class="btn btn-primary btn-xs" onclick="ZHApp.openCreateUserModal()">新增员工</button>' : ''}
      </div>
      <div class="grid-2">
        <div class="card">
          <div class="card-head"><div class="card-title">成员与行级权限</div></div>
          <div class="table-wrap" style="max-height:420px;overflow:auto;">
            <table class="data-table"><thead><tr><th>工号</th><th>姓名</th><th>角色</th><th>授权账套</th></tr></thead>
            <tbody>${data.users.map((u) => `<tr><td class="mono">${esc(u.emp_id)}</td><td>${esc(u.name)}</td><td><span class="badge badge-blue">${esc(u.role)}</span></td><td>${u.role === 'owner' || u.role === 'analyst' ? '全部' : u.bookIds.length + ' 套'}</td></tr>`).join('')}</tbody></table>
          </div>
        </div>
        <div class="card">
          <div class="card-head"><div class="card-title">操作审计日志</div></div>
          <div class="table-wrap" style="max-height:420px;overflow:auto;">
            <table class="data-table"><thead><tr><th>时间</th><th>工号</th><th>动作</th><th>对象</th></tr></thead>
            <tbody>${data.audits.map((a) => `<tr><td class="mono" style="font-size:11px;">${esc(a.created_at)}</td><td class="mono">${esc(a.emp_id)}</td><td>${esc(a.action)}</td><td class="mono">${esc(a.target)}</td></tr>`).join('')}</tbody></table>
          </div>
        </div>
      </div>
    `;
  }

  function renderOpenApiPage(canvas) {
    canvas.innerHTML = `
      <div class="page-head"><div><h2>标准 OpenAPI v1 实测联调器</h2></div><a class="btn btn-default btn-xs" href="/api/v1/openapi.json" target="_blank">openapi.json</a></div>
      <div class="card">
        <div class="toolbar" style="margin-bottom:10px;">
          <button class="btn btn-default btn-xs" onclick="ZHApp.testOpenApi('GET', '/api/v1/books')">GET /api/v1/books</button>
          <button class="btn btn-default btn-xs" onclick="ZHApp.testOpenApi('GET', '/api/v1/alerts?bookId=' + ZHApp.getState().bookId + '&period=' + encodeURIComponent(ZHApp.getState().period))">GET /api/v1/alerts</button>
          <button class="btn btn-default btn-xs" onclick="ZHApp.testOpenApi('POST', '/api/v1/import', {bookId: ZHApp.getState().bookId})">POST /api/v1/import (422)</button>
        </div>
        <pre id="openApiOut" style="background:#0F172A;color:#E2E8F0;padding:12px;border-radius:6px;min-height:200px;overflow:auto;">点击上方按钮发起测试...</pre>
      </div>
    `;
  }

  async function renderSettingsPage(canvas) {
    const [snaps, coa] = await Promise.all([api('/api/settings/snapshots'), api('/api/settings/coa')]);
    const st = snaps.stress;
    canvas.innerHTML = `
      <div class="page-head"><div><h2>系统设置、数据快照、加密备份与压测沙箱</h2><p class="page-sub">当前共 ${st.totalBooks} 套账套 · ${st.totalUsers} 名成员 · ${st.totalJe} 条序时账</p></div></div>
      <div class="grid-2">
        <div class="card">
          <div class="card-head"><div class="card-title">22 家分公司 + 77 人压测沙箱</div><span class="badge ${st.active ? 'badge-amber' : 'badge-green'}">${st.active ? '已开启' : '初始态'}</span></div>
          <div class="toolbar"><button class="btn btn-primary btn-xs" onclick="ZHApp.toggleStress(true)">一键生成压测</button><button class="btn btn-danger btn-xs" onclick="ZHApp.toggleStress(false)">一键清除</button></div>
        </div>
        <div class="card">
          <div class="card-head"><div class="card-title">AES-256-GCM 加密备份 (.zhwb)</div></div>
          <div class="toolbar" style="margin-bottom:8px;"><input id="backupPwdInput" type="password" class="input" style="width:180px;" placeholder="备份密码(至少4位)" /><button class="btn btn-primary btn-xs" onclick="ZHApp.exportBackup()">导出加密备份</button></div>
          <div class="toolbar"><input id="restoreBackupFile" type="file" accept=".zhwb" class="input" style="width:220px;" /><button class="btn btn-default btn-xs" onclick="ZHApp.importBackup()">解密恢复</button></div>
        </div>
      </div>
      <div class="grid-2">
        <div class="card">
          <div class="card-head"><div class="card-title">自动在线快照（保留 10 份）</div><button class="btn btn-default btn-xs" onclick="ZHApp.createManualSnap()">手动快照</button></div>
          <table class="data-table"><thead><tr><th>快照</th><th class="num">大小</th><th>操作</th></tr></thead><tbody>${snaps.snapshots.map((s) => `<tr><td class="mono" style="font-size:11px;">${esc(s.name)}</td><td class="num">${(s.size / 1024).toFixed(1)}KB</td><td><button class="btn btn-default btn-xs" onclick="ZHApp.restoreSnap('${esc(s.name)}')">回退</button></td></tr>`).join('')}</tbody></table>
        </div>
        <div class="card">
          <div class="card-head"><div class="card-title">自定义科目映射覆盖</div><button class="btn btn-default btn-xs" onclick="ZHApp.openAddCoaModal()">新增映射</button></div>
          <table class="data-table"><thead><tr><th>编码</th><th>名称</th><th>报表项目</th></tr></thead><tbody>${coa.mappings.map((m) => `<tr><td class="mono">${esc(m.account_code)}</td><td>${esc(m.account_name)}</td><td>${esc(m.line_item)}</td></tr>`).join('') || '<tr><td colspan="3" class="muted">使用内置三层映射</td></tr>'}</tbody></table>
        </div>
      </div>
    `;
  }

  async function renderFeedbackPage(canvas) {
    const data = await api('/api/notes?kind=feedback&bookId=0');
    canvas.innerHTML = `
      <div class="page-head"><div><h2>情况记录与需求反馈</h2></div><button class="btn btn-primary btn-xs" onclick="ZHApp.openAddNoteModal('feedback')">提交反馈</button></div>
      <div class="card">${data.rows.map((r) => `<div style="padding:8px 0;border-bottom:1px solid var(--border);"><strong>${esc(r.title)}</strong> · ${esc(r.content)}</div>`).join('') || '<div class="muted">暂无反馈</div>'}</div>
    `;
  }

  async function openDrill(spec, pushStack = true) {
    const level = spec.level || 2;
    if (pushStack) {
      if (level === 2) state.drillStack = [spec];
      else state.drillStack.push(spec);
    }
    const qs = new URLSearchParams({
      bookId: state.bookId,
      period: spec.period || state.period,
      statement: spec.statement || 'BS',
      lineItem: spec.lineItem || '',
      level: String(level),
      accountCode: spec.accountCode || '',
      auxName: spec.auxName || '',
      auxCode: spec.auxCode || '',
      voucherNo: spec.voucherNo || '',
      scope: spec.scope || 'month',
      page: String(spec.page || 1),
      pageSize: '50',
    });
    const data = await api(`/api/drill?${qs.toString()}`);
    state.lastDrillData = data;
    renderDrillDrawer(spec, data);
  }

  function renderDrillDrawer(spec, data) {
    document.getElementById('drillOverlay').classList.remove('hidden');
    document.getElementById('drillTitle').textContent = `穿透：${spec.lineItem || spec.accountCode || spec.voucherNo}`;
    document.getElementById('drillBreadcrumb').innerHTML = state.drillStack.map((s, idx) =>
      `<span class="crumb" onclick="ZHApp.jumpDrill(${idx})">L${s.level || 2} ${esc(s.auxName || s.accountCode || s.lineItem || s.voucherNo)}</span>`
    ).join(' → ');

    const bar = document.getElementById('drillCheckBar');
    if (data.mode === 'whole_voucher') {
      bar.className = `reconcile-bar ${data.balanced ? 'pass' : 'fail'}`;
      bar.innerHTML = `<span>${data.balanced ? '✓ 整张凭证借贷平衡' : '× 不平'}</span><span>借 ${fmt(data.debitSumCents)} · 贷 ${fmt(data.creditSumCents)}</span>`;
    } else if (data.level === 4) {
      bar.className = 'reconcile-bar pass';
      bar.innerHTML = `<span>L4 凭证分录：共 ${data.total} 条</span><span>净额 ${fmt(data.detailSumCents)} 元</span>`;
    } else {
      bar.className = `reconcile-bar ${data.balanced ? 'pass' : 'fail'}`;
      bar.innerHTML = `<span>${data.balanced ? '✓ 明细合计 = 上层金额（差额 0.00）' : `× 差额 ${fmt(data.diffCents)} 元`}</span><span>明细 ${fmt(data.detailSumCents)} / 上层 ${fmt(data.parentCents)} 元</span>`;
    }

    const body = document.getElementById('drillBody');
    if (data.level === 2) {
      body.innerHTML = `
        <table class="data-table">
          <thead><tr><th>编码</th><th>科目 / 来源</th><th class="num">期初</th><th class="num">借方</th><th class="num">贷方</th><th class="num">计入上层</th><th>操作</th></tr></thead>
          <tbody>
            ${data.items.map((it) => `
              <tr>
                <td class="mono">${esc(it.accountCode)}</td><td>${esc(it.accountName)}</td>
                <td class="num">${it.openCents !== undefined ? fmt(it.openCents) : '—'}</td>
                <td class="num">${it.periodDrCents !== undefined ? fmt(it.periodDrCents) : '—'}</td>
                <td class="num">${it.periodCrCents !== undefined ? fmt(it.periodCrCents) : '—'}</td>
                <td class="${clsNum(it.amountCents)}"><strong>${fmt(it.amountCents)}</strong></td>
                <td>${it.drillable ? `<button class="btn btn-default btn-xs" onclick="ZHApp.openDrill({level:3,statement:'${esc(data.statement)}',lineItem:'${esc(data.lineItem)}',accountCode:'${esc(it.accountCode)}',scope:'${esc(data.scope || 'month')}'})">L3</button>` : ''}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
        <div style="margin-top:12px;"><button class="btn btn-primary btn-xs" onclick="ZHApp.askAiWithContext('请分析 ${esc(data.lineItem)} 明细构成及异常波动原因')">一键问 AI</button></div>
      `;
    } else if (data.level === 3) {
      body.innerHTML = `
        ${data.noAuxNote ? `<div class="alert-inline info">${esc(data.noAuxNote)}</div>` : ''}
        <table class="data-table">
          <thead><tr><th>维度/凭证</th><th>名称/摘要</th><th class="num">金额（元）</th><th>穿透</th></tr></thead>
          <tbody>
            ${data.items.map((it) => `
              <tr><td><span class="badge badge-gray">${esc(it.auxDim)}</span> <span class="mono">${esc(it.auxCode)}</span></td><td>${esc(it.auxName)}</td><td class="${clsNum(it.amountCents)}">${fmt(it.amountCents)}</td><td><button class="btn btn-default btn-xs" onclick="ZHApp.openDrill({level:4,statement:'${esc(data.statement)}',lineItem:'${esc(data.lineItem)}',accountCode:'${esc(data.accountCode)}',${it.isVoucherFallback ? `voucherNo:'${esc(it.auxCode)}'` : `auxName:'${esc(it.auxName)}'`},scope:'${esc(spec.scope || 'month')}'})">${it.isVoucherFallback ? '整张凭证' : 'L4 分录'}</button></td></tr>
            `).join('')}
          </tbody>
        </table>
      `;
    } else if (data.mode === 'whole_voucher') {
      body.innerHTML = `<table class="data-table"><thead><tr><th>行</th><th>科目</th><th>摘要</th><th class="num">借方</th><th class="num">贷方</th></tr></thead><tbody>${data.lines.map((l) => `<tr><td class="mono">${l.line_no}</td><td><span class="mono">${esc(l.account_code)}</span> ${esc(l.account_name)}</td><td>${esc(l.summary || '—')}</td><td class="${clsNum(l.debit_cents)}">${fmt(l.debit_cents)}</td><td class="${clsNum(l.credit_cents)}">${fmt(l.credit_cents)}</td></tr>`).join('')}</tbody></table>`;
    } else {
      body.innerHTML = `
        <table class="data-table">
          <thead><tr><th>日期</th><th>凭证号</th><th>摘要</th><th class="num">借方</th><th class="num">贷方</th><th class="num">累计余额</th><th>操作</th></tr></thead>
          <tbody>
            ${data.rows.map((r) => `
              <tr>
                <td class="mono">${esc(r.voucher_date)}</td><td class="mono">${esc(r.voucher_no)}</td><td>${esc(r.summary || r.account_name)}</td>
                <td class="${clsNum(r.debit_cents)}">${fmt(r.debit_cents)}</td><td class="${clsNum(r.credit_cents)}">${fmt(r.credit_cents)}</td>
                <td class="${clsNum(r.runningBalanceCents)}">${fmt(r.runningBalanceCents)}</td>
                <td><button class="btn btn-default btn-xs" onclick="ZHApp.openWholeVoucher('${esc(r.period)}','${esc(r.voucher_no)}')">整张</button></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
        <div style="margin-top:12px;"><button class="btn btn-primary btn-xs" onclick="ZHApp.askAiWithContext('请结合 ${esc(data.accountCode)} ${esc(data.auxName || '')} 的明细凭证分析异常风险')">一键问 AI</button></div>
      `;
    }
  }

  function openModal(title, html) {
    document.getElementById('modalTitle').textContent = title;
    document.getElementById('modalBody').innerHTML = html;
    document.getElementById('modalOverlay').classList.remove('hidden');
  }
  function closeModal() { document.getElementById('modalOverlay').classList.add('hidden'); }

  function bindEvents() {
    document.getElementById('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errBox = document.getElementById('loginError');
      errBox.classList.add('hidden');
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ empId: document.getElementById('loginEmpId').value.trim(), password: document.getElementById('loginPassword').value }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || '登录失败');
        state.user = json.user;
        document.getElementById('loginPassword').value = '';
        await afterLogin();
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove('hidden');
      }
    });
    document.getElementById('btnLogout').addEventListener('click', async () => { await fetch('/api/auth/logout', { method: 'POST' }); state.user = null; showLogin(); });
    document.querySelectorAll('.nav-item').forEach((btn) => btn.addEventListener('click', () => { state.page = btn.dataset.page; renderPage(); }));
    document.getElementById('globalBookSelect').addEventListener('change', async (e) => {
      state.bookId = Number(e.target.value);
      state.comparePeriods = []; state.jePage = 1; state.jeFilters = { excludeClosing: true };
      syncTopSelectors(); await loadSavedLayouts(); renderPage();
    });
    document.getElementById('globalPeriodSelect').addEventListener('change', (e) => { state.period = e.target.value; state.jePage = 1; syncTopSelectors(); renderPage(); });
    document.getElementById('globalStateSelect').addEventListener('change', async (e) => {
      state.periodState = e.target.value;
      await api(`/api/books/${state.bookId}/settings`, { method: 'PUT', body: JSON.stringify({ period: state.period, periodState: state.periodState }) });
      await afterLogin(); toast('三态降噪模式已更新');
    });
    document.getElementById('btnPresentation').addEventListener('click', () => document.body.classList.toggle('presentation-mode'));
    document.getElementById('btnCloseDrill').addEventListener('click', () => document.getElementById('drillOverlay').classList.add('hidden'));
    document.getElementById('btnCloseModal').addEventListener('click', closeModal);
    document.getElementById('btnDrillCsv').addEventListener('click', () => {
      const d = state.lastDrillData;
      const rows = d?.items || d?.lines || d?.rows || [];
      if (!rows.length) return;
      const keys = Object.keys(rows[0]);
      const csv = [keys.join(','), ...rows.map((r) => keys.map((k) => `"${String(r[k] ?? '').replace(/"/g, '""')}"`).join(','))].join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' }));
      a.download = `穿透明细_L${d.level}.csv`; a.click();
    });
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
      fr.onerror = reject;
      fr.readAsDataURL(file);
    });
  }

  const publicApi = {
    init, getState: () => state, renderPage,
    go: (page) => { state.page = page; renderPage(); },
    setHomeFilter: (v) => { state.homeFilter = v; renderPage(); },
    hideOnboard: () => { state.hideOnboard = true; renderPage(); },
    quickLogin: async (empId) => {
      const res = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ empId, demoQuick: true }) });
      const json = await res.json();
      if (!res.ok) return toast(json.error, true);
      state.user = json.user; await afterLogin();
    },
    switchBook: async (id, period, page) => {
      state.bookId = id; if (period) state.period = period; state.page = page;
      syncTopSelectors(); await loadSavedLayouts(); renderPage();
    },
    setDashTab: async (t) => {
      const prevTab = state.dashTab || 'overview';
      if (prevTab === t && !state.biEditing) return;
      state.dashTab = t;
      state.biEditing = false;

      const viewport = document.getElementById('dashTabViewport');
      const track = document.getElementById('dashTabTrack');
      const cacheKey = `${state.bookId}::${state.period}::${state.dashFmt.rangeMonths}`;
      if (state.page === 'dashboard' && viewport && track && state.dashCache?.key === cacheKey) {
        const order = ['overview', 'profit', 'cash', 'dept', ...(state.customTabs || []).map((x) => x.tabKey)];
        const dirCls = order.indexOf(t) >= order.indexOf(prevTab) ? 'from-right' : 'from-left';

        track.querySelectorAll('.dash-tab-btn').forEach((btn) => {
          btn.classList.toggle('active', btn.dataset.dashTab === t);
        });
        positionDashTabSlider(true);

        const editBox = document.getElementById('dashEditActions');
        if (editBox) {
          const isBiTab = t === 'overview' || (state.customTabs || []).some((x) => x.tabKey === t);
          editBox.classList.toggle('is-hidden', !isBiTab);
        }

        if (t === 'dept') {
          state.auxOperatingData = await api(`/api/dashboard/aux-operating?bookId=${state.bookId}&period=${encodeURIComponent(state.period)}&dim=${encodeURIComponent(state.auxDim)}&scope=${state.auxScope}&selectedItem=${encodeURIComponent(state.auxSelectedItem)}`);
        }

        viewport.classList.remove('dash-panel-enter', 'from-right', 'from-left');
        viewport.innerHTML = window.ZHViews.renderDashboardTabBody(state, state.dashCache.data);
        void viewport.offsetWidth;
        viewport.classList.add('dash-panel-enter', dirCls);
        mountDashboardCharts(state.dashCache.data);
      } else {
        renderPage();
      }
    },
    setDashFmt: (k, v) => { state.dashFmt[k] = v; renderPage(); },
    startBiEdit: () => { state.biLayoutBackup = JSON.stringify(state.biLayout); state.biEditing = true; renderPage(); },
    cancelBiEdit: () => { if (state.biLayoutBackup) state.biLayout = JSON.parse(state.biLayoutBackup); state.biEditing = false; renderPage(); },
    saveBiLayout: async () => {
      const tab = state.dashTab || 'overview';
      const layout = tab === 'overview' ? state.biLayout : (state.customTabs.find((t) => t.tabKey === tab)?.layout || []);
      await api('/api/dashboard/layouts', { method: 'POST', body: JSON.stringify({ bookId: state.bookId, tabKey: tab, name: tab === 'overview' ? '经营总览' : tab, layout }) });
      state.biEditing = false; toast('看板自由拖拽布局已保存'); renderPage();
    },
    resetBiLayout: () => { state.biLayout = JSON.parse(JSON.stringify(DEFAULT_BI_LAYOUT)); renderPage(); },
    addBiWidget: () => {
      state.biLayout.push({ id: `w_rev_combo_${Date.now().toString().slice(-3)}`, title: '新增趋势分析卡', x: 0, y: 8, w: 6, h: 2, visible: true });
      renderPage();
    },
    openNewDashTabModal: () => openModal('新建自定义看板页签', `
      <div class="login-form"><label class="field"><span>看板名称</span><input id="newDashName" placeholder="如 经营专项监控" /></label><button class="btn btn-primary" onclick="ZHApp.submitNewDashTab()">创建并进入编辑</button></div>
    `),
    submitNewDashTab: async () => {
      const name = document.getElementById('newDashName').value.trim() || '自定义看板';
      const tabKey = `custom_${Date.now().toString().slice(-5)}`;
      const layout = JSON.parse(JSON.stringify(DEFAULT_BI_LAYOUT.slice(0, 4)));
      await api('/api/dashboard/layouts', { method: 'POST', body: JSON.stringify({ bookId: state.bookId, tabKey, name, layout }) });
      await loadSavedLayouts();
      closeModal();
      state.dashTab = tabKey; state.biEditing = true; renderPage();
    },
    setAuxDim: (d) => { state.auxDim = d; state.auxSelectedItem = ''; renderPage(); },
    setAuxScope: (s) => { state.auxScope = s; renderPage(); },
    selectAuxItem: (name) => { state.auxSelectedItem = name; renderPage(); },
    setStmtType: (s) => {
      state.stmtType = s;
      state.stmtBookKey = '';
      ensureStmtSlots();
      renderPage();
    },
    updateStmtSlot: (idx, field, val) => {
      const s = state.stmtSlots[idx];
      if (!s) return;
      const [y, m] = String(s.period || state.period).split('-');
      if (field === 'mode') {
        s.mode = val;
      } else if (field === 'year') {
        s.period = `${val}-${m || '01'}`;
      } else if (field === 'month') {
        s.period = `${y || '2026'}-${val}`;
      } else if (field === 'quarter') {
        const qEndMonth = String(Number(val) * 3).padStart(2, '0');
        s.period = `${y || '2026'}-${qEndMonth}`;
      }
      renderPage();
    },
    removeStmtSlot: (idx) => {
      if (state.stmtSlots.length <= 1) return;
      state.stmtSlots.splice(idx, 1);
      if (state.stmtBaseIdx !== 'none' && Number(state.stmtBaseIdx) >= state.stmtSlots.length) {
        state.stmtBaseIdx = '0';
      }
      renderPage();
    },
    moveStmtSlot: (idx, dir) => {
      const target = idx + dir;
      if (target < 0 || target >= state.stmtSlots.length) return;
      const tmp = state.stmtSlots[idx];
      state.stmtSlots[idx] = state.stmtSlots[target];
      state.stmtSlots[target] = tmp;
      renderPage();
    },
    addStmtSlot: (kind) => {
      if (state.stmtSlots.length >= 12) return toast('最多支持 12 个期间列', true);
      const last = state.stmtSlots[state.stmtSlots.length - 1] || { mode: state.stmtType === 'PL' ? 'month' : 'ending', period: state.period };
      const refP = last.period || state.period;
      const [ry, rm] = refP.split('-').map(Number);
      const shiftMonth = (year, mon, delta) => {
        const d = new Date(year, mon - 1 + delta, 1);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      };
      let nextSlot = { mode: last.mode, period: refP };
      if (kind === 'cur') {
        nextSlot = { mode: state.stmtType === 'PL' ? 'month' : 'ending', period: state.period };
      } else if (kind === 'prev') {
        nextSlot = { mode: state.stmtType === 'PL' ? 'month' : 'ending', period: shiftMonth(ry, rm, -1) };
      } else if (kind === 'yoy') {
        nextSlot = { mode: last.mode, period: `${ry - 1}-${String(rm).padStart(2, '0')}` };
      } else if (kind === 'curQ') {
        const qEnd = Math.ceil(rm / 3) * 3;
        nextSlot = { mode: state.stmtType === 'PL' ? 'quarter' : 'ending', period: `${ry}-${String(qEnd).padStart(2, '0')}` };
      } else if (kind === 'prevQ') {
        const prevQEnd = shiftMonth(ry, Math.ceil(rm / 3) * 3, -3);
        nextSlot = { mode: state.stmtType === 'PL' ? 'quarter' : 'ending', period: prevQEnd };
      } else {
        nextSlot = { mode: last.mode, period: shiftMonth(ry, rm, -1) };
      }
      state.stmtSlots.push(nextSlot);
      renderPage();
    },
    setStmtOpt: (key, val) => {
      state[key] = val;
      if ((key === 'stmtShowDiff' || key === 'stmtShowPct') && val && state.stmtBaseIdx === 'none') {
        state.stmtBaseIdx = '0';
      }
      renderPage();
    },
    resetStmtOpts: () => {
      state.stmtBaseIdx = 'none';
      state.stmtUnit = 'yuan';
      state.stmtDecimals = 2;
      state.stmtBalMode = 'ending_only';
      state.stmtShowDiff = false;
      state.stmtShowPct = false;
      state.stmtBookKey = '';
      ensureStmtSlots();
      renderPage();
    },
    runStmtQuery: () => renderPage(),
    setStmtFilter: (k, v) => {
      if (k === 'search') state.stmtSearch = v;
      if (k === 'expanded') state.stmtExpanded = v;
      if (k === 'onlyNonZero') state.stmtOnlyNonZero = v;
      renderPage();
    },
    quickCompare: (type) => {
      const ps = state.books.find((b) => b.id === state.bookId)?.periods || [];
      if (type === 'clear') { state.comparePeriods = []; return renderPage(); }
      const idx = ps.indexOf(state.period);
      if (type === 'prev' && idx > 0 && !state.comparePeriods.includes(ps[idx - 1])) state.comparePeriods.push(ps[idx - 1]);
      if (type === 'yoy') {
        const [y, m] = state.period.split('-');
        const yp = `${Number(y) - 1}-${m}`;
        if (ps.includes(yp) && !state.comparePeriods.includes(yp)) state.comparePeriods.push(yp);
      }
      renderPage();
    },
    toggleComparePeriod: (p, checked) => {
      if (checked && !state.comparePeriods.includes(p)) state.comparePeriods.push(p);
      else state.comparePeriods = state.comparePeriods.filter((x) => x !== p);
      renderPage();
    },
    toggleBookOption: async (key, val) => {
      await api(`/api/books/${state.bookId}/settings`, { method: 'PUT', body: JSON.stringify({ [key]: val }) });
      const { books } = await api('/api/books'); state.books = books; renderPage();
    },
    openDrill,
    jumpDrill: (idx) => { state.drillStack = state.drillStack.slice(0, idx + 1); openDrill(state.drillStack[idx], false); },
    openWholeVoucher: (period, voucherNo) => openDrill({ level: 4, period, voucherNo }),
    searchJournal: () => {
      state.jeFilters = {
        periodFrom: document.getElementById('jfPeriodFrom')?.value.trim() || '',
        periodTo: document.getElementById('jfPeriodTo')?.value.trim() || '',
        accountCode: document.getElementById('jfAcc')?.value.trim() || '',
        summary: document.getElementById('jfSum')?.value.trim() || '',
        aux: document.getElementById('jfAux')?.value.trim() || '',
        voucherNo: document.getElementById('jfVno')?.value.trim() || '',
        minAmount: document.getElementById('jfMin')?.value || '',
        maxAmount: document.getElementById('jfMax')?.value || '',
        direction: document.getElementById('jfDir')?.value || '',
        excludeClosing: document.getElementById('jfExclClosing')?.checked !== false,
      };
      state.jePage = 1; renderPage();
    },
    clearJournalFilters: () => { state.jeFilters = { excludeClosing: true }; state.jePage = 1; renderPage(); },
    pageJournal: (p) => { state.jePage = p; renderPage(); },
    setConsolTab: (t) => { state.consolTab = t; renderPage(); },
    setConsolParallelStmt: (s) => { state.consolParallelStmt = s; renderPage(); },
    setConsolMode: (m) => { state.consolPeriod = document.getElementById('consolPeriodInput')?.value || state.consolPeriod; state.consolMode = m; renderPage(); },
    updateConsolEntity: async (bookId, body) => { await api(`/api/consol/entities/${bookId}`, { method: 'PUT', body: JSON.stringify(body) }); toast('合并主体设置已更新'); },
    openBatchRosterModal: () => openModal('批量粘贴新建集团公司', `<div class="login-form"><label class="field"><span>每行一家公司名称</span><textarea id="batchRosterText" rows="6"></textarea></label><button class="btn btn-primary" onclick="ZHApp.submitBatchRoster()">批量建账</button></div>`),
    submitBatchRoster: async () => {
      const out = await api('/api/books/batch-roster', { method: 'POST', body: JSON.stringify({ text: document.getElementById('batchRosterText').value }) });
      closeModal(); toast(`新增 ${out.created} 家公司`); await afterLogin();
    },
    loadCrossAccount: async () => {
      const prefix = document.getElementById('crossPrefixInput').value;
      const res = await api(`/api/consol/cross-account?period=${encodeURIComponent(state.consolPeriod)}&prefix=${encodeURIComponent(prefix)}`);
      document.getElementById('crossAccountBody').innerHTML = `<table class="data-table"><thead><tr><th>主体</th><th>科目</th><th class="num">期初净</th><th class="num">期末净</th></tr></thead><tbody>${res.rows.map((r) => `<tr><td>${esc(r.book_name)}</td><td>${esc(r.account_code)} ${esc(r.account_name)}</td><td class="num">${fmt(r.open_dr - r.open_cr)}</td><td class="num">${fmt(r.end_dr - r.end_cr)}</td></tr>`).join('')}</tbody></table>`;
    },
    setAlertTab: (t) => { state.alertTab = t; renderPage(); },
    setAlertFilter: (k, v) => { state.alertFilters[k] = v; renderPage(); },
    toggleAlertSeverity: (sev) => {
      state.alertFilters.severity = state.alertFilters.severity === sev ? 'all' : sev;
      renderPage();
    },
    setAlertPeriod: (p) => {
      state.period = p;
      syncTopSelectors();
      renderPage();
    },
    setAlertPeriodState: async (st) => {
      state.periodState = st;
      await api(`/api/books/${state.bookId}/settings`, { method: 'PUT', body: JSON.stringify({ period: state.period, periodState: st }) });
      await afterLogin();
      toast('三态降噪模式已更新');
    },
    openAlertHelpModal: () => openModal('三态降噪说明（月中 / 结账前 / 已结账）', `
      <div style="font-size:13px;line-height:1.7;color:#334155;">
        <p><strong>1. 月中模式：</strong>仅检查数据质量、报表平衡及明显大额异常（如周末记账、个人大额借款）；月结类规则（折旧计提、损益结转等）自动降噪不提示。</p>
        <p><strong>2. 结账前模式：</strong>开启全部 11 项月结检查清单（M01–M11），用于关账前逐项核对，避免漏计提或漏结转。</p>
        <p><strong>3. 已结账模式：</strong>全量执行 55 条规则（核算、分析、税务、内控），并对历史已处理项在重导数据变动后自动置为「待复核」。</p>
      </div>
    `),
    drillAlert: (detailStr, fallbackCode) => {
      let d = {};
      try { d = JSON.parse(detailStr || '{}'); } catch {}
      if (d.voucherNo) return openDrill({ level: 4, period: state.period, voucherNo: d.voucherNo });
      if (d.statement && d.lineItem) return openDrill({ level: 2, statement: d.statement, lineItem: d.lineItem, period: state.period });
      state.jeFilters = { periodFrom: state.period, periodTo: state.period, accountCode: d.accountCode || fallbackCode || '', excludeClosing: true };
      state.jePage = 1;
      state.page = 'journal';
      renderPage();
    },
    setAlertStatus: async (id, status, addToWhitelist) => {
      await api(`/api/alerts/${id}/status`, { method: 'PUT', body: JSON.stringify({ status, addToWhitelist }) });
      toast(addToWhitelist ? '已忽略并加入白名单' : '状态已更新'); renderPage();
    },
    openAlertNoteModal: (id, oldNote) => openModal('填写预警自查备注（脱敏同步至 AI 库）', `
      <div class="login-form"><label class="field"><span>自查备注</span><textarea id="mAlertNote" rows="4">${esc(oldNote)}</textarea></label><button class="btn btn-primary" onclick="ZHApp.submitAlertNote(${id})">保存备注</button></div>
    `),
    submitAlertNote: async (id) => {
      await api(`/api/alerts/${id}/note`, { method: 'PUT', body: JSON.stringify({ selfNote: document.getElementById('mAlertNote').value }) });
      closeModal(); toast('自查备注已保存并同步脱敏库'); renderPage();
    },
    removeWhitelist: async (id) => { await api(`/api/alerts/whitelist/${id}`, { method: 'DELETE' }); toast('已移出白名单'); renderPage(); },
    copyRulesToAll: async () => { const res = await api('/api/alerts/rules/copy', { method: 'POST', body: '{}' }); toast(res.message); },
    askAiWithContext: (prompt) => {
      document.getElementById('drillOverlay').classList.add('hidden');
      state.aiPromptDraft = prompt; state.aiTab = 'dual'; state.page = 'ai'; renderPage();
    },
    updateRule: async (code, thr, enabled) => { await api(`/api/alerts/rules/${code}`, { method: 'PUT', body: JSON.stringify({ threshold_num: Number(thr), enabled: !!enabled }) }); toast(`规则 ${code} 已保存`); },
    createAiRule: async () => { await api('/api/alerts/rules', { method: 'POST', body: JSON.stringify({ naturalLanguage: document.getElementById('aiRuleInput').value }) }); toast('已生成自定义规则'); renderPage(); },
    setAiTab: (t) => { state.aiTab = t; renderPage(); },
    setAiDraft: (v) => { state.aiPromptDraft = v; },
    pickAiQuickPrompt: (q) => {
      state.aiPromptDraft = q;
      const el = document.getElementById('aiPromptInput');
      if (el) el.value = q;
      publicApi.submitAiAsk();
    },
    toggleAiTrustDirect: (v) => { state.aiTrustDirect = !!v; renderPage(); },
    createAiSession: async () => {
      const r = await api('/api/ai/sessions', { method: 'POST', body: JSON.stringify({ bookId: state.bookId, title: '新对话' }) });
      state.aiActiveSessionId = r.id;
      state.aiMessages = [];
      state.aiPreviewBundle = null;
      renderPage();
    },
    selectAiSession: (sid) => {
      state.aiActiveSessionId = sid;
      state.aiPreviewBundle = null;
      renderPage();
    },
    deleteAiSession: async (sid) => {
      await api(`/api/ai/sessions/${sid}`, { method: 'DELETE' });
      if (state.aiActiveSessionId === sid) state.aiActiveSessionId = 0;
      state.aiPreviewBundle = null;
      renderPage();
    },
    submitAiAsk: async () => {
      const prompt = (document.getElementById('aiPromptInput')?.value || state.aiPromptDraft || '').trim();
      if (!prompt) return toast('请输入问题', true);
      state.aiPromptDraft = prompt;
      if (state.aiTrustDirect && state.aiInfo?.config?.hasApiKey) {
        return publicApi.confirmAiSend();
      }
      state.aiPreviewBundle = await api('/api/ai/preview-send', {
        method: 'POST',
        body: JSON.stringify({ bookId: state.bookId, period: state.period, prompt }),
      });
      renderPage();
    },
    confirmAiSend: async () => {
      const prompt = (state.aiPreviewBundle?.realPrompt || state.aiPromptDraft || '').trim();
      if (!prompt) return;
      const res = await api('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({ bookId: state.bookId, period: state.period, sessionId: state.aiActiveSessionId, prompt }),
      });
      if (res.error) return toast(res.error, true);
      state.aiActiveSessionId = res.sessionId || state.aiActiveSessionId;
      state.aiPromptDraft = '';
      state.aiPreviewBundle = null;
      renderPage();
    },
    copyAiMaskedBundle: async () => {
      const txt = state.aiPreviewBundle?.copyablePackage || '';
      if (!txt) return;
      try {
        await navigator.clipboard.writeText(txt);
        toast('已复制完整脱敏提问包，可直接粘贴到豆包 / DeepSeek 网页版');
      } catch {
        toast('浏览器未授权剪贴板，请手动全选复制', true);
      }
    },
    pasteAiReply: async () => {
      const rawMaskedAnswer = document.getElementById('aiPasteReplyInput')?.value.trim() || '';
      if (!rawMaskedAnswer) return toast('请先粘贴外部 AI 的回复内容', true);
      const res = await api('/api/ai/paste-reply', {
        method: 'POST',
        body: JSON.stringify({
          bookId: state.bookId,
          sessionId: state.aiActiveSessionId,
          realPrompt: state.aiPreviewBundle?.realPrompt || state.aiPromptDraft || '',
          maskedPrompt: state.aiPreviewBundle?.maskedPrompt || '',
          rawMaskedAnswer,
        }),
      });
      state.aiActiveSessionId = res.sessionId;
      state.aiPromptDraft = '';
      state.aiPreviewBundle = null;
      toast('已自动还原真实名称与金额并写入左侧对话');
      renderPage();
    },
    saveAiProfile: async () => {
      const prof = state.aiInfo?.profile || { corrections: [] };
      const body = {
        bookId: state.bookId,
        enabled: document.getElementById('profEnabled')?.checked !== false,
        nature: document.getElementById('profNature')?.value || '',
        focus: document.getElementById('profFocus')?.value || '',
        business: document.getElementById('profBusiness')?.value || '',
        preference: document.getElementById('profPreference')?.value || '',
        corrections: prof.corrections || [],
      };
      await api('/api/ai/profile', { method: 'PUT', body: JSON.stringify(body) });
      toast('公司背景与分析偏好已保存');
      renderPage();
    },
    applyProfileTemplate: (tplKey) => {
      const tpls = {
        general: {
          nature: '一般企业（通用财务分析）',
          business: '常规生产经营与贸易企业，按权责发生制核算收入、成本与期间费用。',
          focus: '营业收入增长、毛利率波动、期间费用率、应收账款回款与货币资金安全',
          preference: '面向管理层，先结论后原因，关键异常金额精确列示。',
        },
        baikuang: {
          nature: '民营企业（吉利控股集团旗下三级子公司·吉利百矿集团总部）',
          business: '集团总部管理协调、下属矿山/发电/铝业子公司技术服务及集团资金池统借统还',
          focus: '现金流安全、资金池利差、管理费用率、应收内部单位回款与税负合规',
          preference: '面向财务总监汇报，先给核心结论再拆解科目明细与原因；金额均以万元或元精准说明。',
        },
        trade: {
          nature: '商贸 / 批发零售企业',
          business: '大宗商品或消费品采购分销，关注上下游账期与库存周转。',
          focus: '毛利率、存货周转、应收账款前五大客户集中度、预付款项占用',
          preference: '读者是老板，用通俗的话；最关心毛利率和回款；先结论后原因，控制在 500 字以内。',
        },
        mfg: {
          nature: '制造业 / 能源化工企业',
          business: '原材料采购、生产制造、折旧摊销占比高，关注单位制造费用与产能利用率。',
          focus: '综合毛利率、原材料成本占比、固定资产折旧、应付账款账期',
          preference: '重点拆解成本构成和制造费用变动原因，给出降本增效建议。',
        },
        service: {
          nature: '服务 / 咨询 / 软件企业',
          business: '人力成本占主导，主要支出为工资社保、差旅与外包劳务。',
          focus: '人效与薪酬费用率、项目回款、研发费用归集与税负率',
          preference: '重点关注管理费用与研发费用明细变化，语言简洁精炼。',
        },
        agency: {
          nature: '代账 / 集团财务共享中心',
          business: '多主体集中核算与报表编制，重点核查账务规范与税务风险。',
          focus: '试算平衡、往来重分类、个人借款、周末记账与税负异常预警',
          preference: '按专业财务审核视角输出排查清单，指出具体凭证与科目。',
        },
      };
      const t = tpls[tplKey];
      if (!t) return;
      if (document.getElementById('profNature')) document.getElementById('profNature').value = t.nature;
      if (document.getElementById('profFocus')) document.getElementById('profFocus').value = t.focus;
      if (document.getElementById('profBusiness')) document.getElementById('profBusiness').value = t.business;
      if (document.getElementById('profPreference')) document.getElementById('profPreference').value = t.preference;
      toast('已填入模板内容，可按实际修改后点「保存」');
    },
    addAiCorrection: async () => {
      const val = document.getElementById('newCorrectionInput')?.value.trim();
      if (!val) return;
      const prof = state.aiInfo?.profile || { enabled: true, nature: '', business: '', focus: '', preference: '', corrections: [] };
      prof.corrections = [...(prof.corrections || []), val];
      await api('/api/ai/profile', { method: 'PUT', body: JSON.stringify({ bookId: state.bookId, ...prof }) });
      toast('已新增纠偏记忆');
      renderPage();
    },
    removeAiCorrection: async (idx) => {
      const prof = state.aiInfo?.profile || { enabled: true, nature: '', business: '', focus: '', preference: '', corrections: [] };
      prof.corrections = (prof.corrections || []).filter((_, i) => i !== idx);
      await api('/api/ai/profile', { method: 'PUT', body: JSON.stringify({ bookId: state.bookId, ...prof }) });
      toast('已移除纠偏条目');
      renderPage();
    },
    setAiRuleOption: async (patch) => {
      await api('/api/ai/config', { method: 'PUT', body: JSON.stringify(patch) });
      toast('脱敏规则已更新并重刷副本库');
      renderPage();
    },
    randomizeAiFactor: async () => {
      const baseFactor = Number((0.18 + Math.random() * 0.72).toFixed(4));
      await api('/api/ai/config', { method: 'PUT', body: JSON.stringify({ baseFactor }) });
      toast(`已生成新脱敏系数 ${baseFactor} 并重刷副本库`);
      renderPage();
    },
    setAiDimMode: async (dim, mode) => {
      const cur = state.aiInfo?.config?.dimModes || {};
      await api('/api/ai/config', { method: 'PUT', body: JSON.stringify({ dimModes: { ...cur, [dim]: mode } }) });
      toast(`${dim} 维度脱敏方式已切换并重刷副本库`);
      renderPage();
    },
    openAddKeywordModal: () => openModal('添加自定义敏感关键词', `
      <div class="login-form">
        <label class="field"><span>敏感原文（品牌名 / 人名 / 项目代号）</span><input id="kwWordInput" placeholder="如：百色煤业项目" /></label>
        <label class="field"><span>替换代号（留空自动编号 关键词_001）</span><input id="kwRepInput" placeholder="如：项目_A" /></label>
        <button type="button" class="btn btn-navy" onclick="ZHApp.submitAddKeyword()">确认添加</button>
      </div>
    `),
    submitAddKeyword: async () => {
      const word = document.getElementById('kwWordInput')?.value.trim();
      const replacement = document.getElementById('kwRepInput')?.value.trim() || '';
      if (!word) return toast('请输入敏感关键词', true);
      const cur = state.aiInfo?.config?.customKeywords || [];
      const next = [...cur, { id: Date.now(), word, replacement }];
      await api('/api/ai/config', { method: 'PUT', body: JSON.stringify({ customKeywords: next }) });
      closeModal();
      toast('已添加关键词并重刷脱敏库');
      renderPage();
    },
    removeAiKeyword: async (idx) => {
      const cur = state.aiInfo?.config?.customKeywords || [];
      const next = cur.filter((_, i) => i !== idx);
      await api('/api/ai/config', { method: 'PUT', body: JSON.stringify({ customKeywords: next }) });
      toast('已移除关键词并重刷脱敏库');
      renderPage();
    },
    openEditDictModal: (id) => {
      const item = (state.aiInfo?.dict || []).find((x) => x.id === id);
      if (!item) return;
      openModal(`调整脱敏字典 · ${esc(item.real_name)}`, `
        <div class="login-form">
          <label class="field"><span>发给 AI 的代号（填 <code>(保留原名)</code> 则不替换）</span><input id="dictMaskInput" value="${esc(item.masked_name)}" /></label>
          <label class="field"><span>匹配别名（英文逗号分隔）</span><input id="dictAliasInput" value="${esc(item.aliases || '')}" placeholder="如：吉利百矿,百矿本部" /></label>
          <div class="toolbar">
            <button type="button" class="btn btn-default btn-xs" onclick="document.getElementById('dictMaskInput').value='(保留原名)'">设为保留原名</button>
            <button type="button" class="btn btn-navy" onclick="ZHApp.submitEditDict(${id})">保存并重刷脱敏库</button>
          </div>
        </div>
      `);
    },
    submitEditDict: async (id) => {
      const maskedName = document.getElementById('dictMaskInput')?.value.trim();
      const aliases = document.getElementById('dictAliasInput')?.value.trim();
      if (!maskedName) return toast('代号不能为空', true);
      await api(`/api/ai/dict/${id}`, { method: 'PUT', body: JSON.stringify({ maskedName, aliases }) });
      closeModal();
      toast('字典已更新并重刷脱敏库');
      renderPage();
    },
    setAiDictFilter: (k, v) => { state[k] = v; renderPage(); },
    resyncMaskedDb: async () => {
      await api('/api/ai/resync', { method: 'POST', body: '{}' });
      toast('物理脱敏副本库已重新生成');
      renderPage();
    },
    runAiLeakCheck: async () => {
      state.aiLeakResult = await api('/api/ai/leak-check', { method: 'POST', body: '{}' });
      renderPage();
    },
    runAiTestMask: async () => {
      const text = document.getElementById('aiTestMaskInput')?.value || '';
      if (!text.trim()) return toast('请输入测试文字', true);
      state.aiTestMaskResult = await api('/api/ai/test-mask', { method: 'POST', body: JSON.stringify({ text }) });
      renderPage();
    },
    fillAiPreset: async (vendor) => {
      const map = {
        deepseek: { url: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
        qwen: { url: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
        doubao: { url: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-1-5-pro-32k' },
        kimi: { url: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
        custom: { url: '', model: '' },
      };
      const p = map[vendor];
      if (!p) return;
      state.aiFetchedModels = [];
      await api('/api/ai/config', {
        method: 'PUT',
        body: JSON.stringify({ provider: vendor, ...(p.url ? { baseUrl: p.url } : {}), ...(p.model ? { model: p.model } : {}) }),
      });
      renderPage();
    },
    fetchAiModels: async () => {
      const baseUrl = document.getElementById('aiBaseUrlInput')?.value.trim();
      const apiKey = document.getElementById('aiKeyInput')?.value.trim();
      const res = await api('/api/ai/models', { method: 'POST', body: JSON.stringify({ baseUrl, apiKey }) });
      state.aiFetchedModels = res.models || [];
      toast(`已拉取 ${state.aiFetchedModels.length} 个可用模型`);
      renderPage();
    },
    testAiConn: async () => {
      const baseUrl = document.getElementById('aiBaseUrlInput')?.value.trim();
      const apiKey = document.getElementById('aiKeyInput')?.value.trim();
      const model = document.getElementById('aiModelInput')?.value.trim();
      const res = await api('/api/ai/test-conn', { method: 'POST', body: JSON.stringify({ baseUrl, apiKey, model }) });
      toast(`连通性正常！模型 ${res.model} 响应耗时 ${res.latencyMs} ms`);
    },
    saveAiConfig: async () => {
      const cur = state.aiInfo?.config || {};
      const baseInput = document.getElementById('aiBaseFactorInput')?.value;
      const magInput = document.getElementById('aiMagSelect')?.value;
      const body = {
        mode: cur.mode || 'mask_and_scale',
        ...(baseInput !== undefined ? { baseFactor: Number(baseInput) } : {}),
        ...(magInput !== undefined ? { magnitude: Number(magInput) } : {}),
        baseUrl: (document.getElementById('aiBaseUrlInput')?.value || cur.baseUrl || 'https://api.deepseek.com/v1').trim(),
        model: (document.getElementById('aiModelInput')?.value || cur.model || 'deepseek-chat').trim(),
      };
      const k = document.getElementById('aiKeyInput')?.value.trim();
      if (k) body.apiKey = k;
      await api('/api/ai/config', { method: 'PUT', body: JSON.stringify(body) });
      toast('已保存并同步脱敏库'); renderPage();
    },
    sendAiChat: async () => { return publicApi.submitAiAsk(); },
    saveDictBatch: async () => { await api('/api/ai/dict', { method: 'POST', body: JSON.stringify({ batchText: document.getElementById('dictBatchInput').value }) }); toast('词典已保存'); renderPage(); },
    runOfflineTextRestore: async () => { state.offlineRestoreResult = await api('/api/ai/offline/restore-text', { method: 'POST', body: JSON.stringify({ text: document.getElementById('offlineTextInput').value, decimals: Number(document.getElementById('offlineDecimals').value) }) }); renderPage(); },
    restoreOfflineTable: async () => {
      const f = document.getElementById('offlineTableFile').files[0]; if (!f) return toast('请选择文件', true);
      const res = await fetch('/api/ai/offline/restore-table', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileBase64: await fileToBase64(f), fileName: f.name }) });
      const a = document.createElement('a'); a.href = URL.createObjectURL(await res.blob()); a.download = `还原_${f.name}`; a.click();
    },
    insertReportTag: (t) => { state.reportDraft += `{{${t}}}`; renderPage(); },
    updateReportDraft: (v) => { state.reportDraft = v; },
    downloadDocx: async () => {
      const res = await fetch('/api/report/export-docx', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bookId: state.bookId, period: state.period, template: document.getElementById('reportTplSelect').value, customText: state.reportDraft }) });
      const a = document.createElement('a'); a.href = URL.createObjectURL(await res.blob()); a.download = `财务经营分析报告_${state.period}.docx`; a.click();
    },
    handleImportFile: async (input) => {
      const f = input.files[0]; if (!f) return;
      state.importFileBase64 = await fileToBase64(f); state.importFileName = f.name;
      state.importPreviewData = await api('/api/import/preview', { method: 'POST', body: JSON.stringify({ bookId: Number(document.getElementById('impBookSelect').value), presetName: document.getElementById('impPresetSelect').value, fileBase64: state.importFileBase64, fileName: f.name }) });
      renderPage();
    },
    commitUploadedImport: async () => {
      const res = await api('/api/import/commit', { method: 'POST', body: JSON.stringify({ bookId: Number(document.getElementById('impBookSelect').value), presetName: document.getElementById('impPresetSelect').value, fileBase64: state.importFileBase64, fileName: state.importFileName }) });
      toast(`导入成功！待复核预警 ${res.changedDoneAlerts} 条`); state.importPreviewData = null; await afterLogin();
    },
    testOpenApi: async (method, url, body = null) => {
      const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      document.getElementById('openApiOut').textContent = `HTTP ${res.status}\n\n${await res.text()}`;
    },
    toggleStress: async (enable) => { const out = await api(enable ? '/api/settings/stress/enable' : '/api/settings/stress/clear', { method: 'POST', body: '{}' }); toast(`完成：共 ${out.totalBooks} 家 / ${out.totalUsers} 人`); await afterLogin(); },
    createManualSnap: async () => { await api('/api/settings/snapshots', { method: 'POST', body: '{}' }); toast('已创建快照'); renderPage(); },
    restoreSnap: async (name) => { await api('/api/settings/snapshots/restore', { method: 'POST', body: JSON.stringify({ name }) }); toast('已恢复'); await afterLogin(); },
    exportBackup: async () => {
      const res = await fetch('/api/settings/backup/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: document.getElementById('backupPwdInput').value }) });
      if (!res.ok) return toast((await res.json()).error, true);
      const a = document.createElement('a'); a.href = URL.createObjectURL(await res.blob()); a.download = `智衡加密备份.zhwb`; a.click();
    },
    importBackup: async () => {
      const f = document.getElementById('restoreBackupFile').files[0]; const pwd = document.getElementById('backupPwdInput').value;
      if (!f || !pwd) return toast('请选择文件并输入密码', true);
      await api('/api/settings/backup/import', { method: 'POST', body: JSON.stringify({ fileBase64: await fileToBase64(f), password: pwd }) });
      toast('恢复成功'); await afterLogin();
    },
    openCreateBookModal: () => openModal('新建核算账套', `<div class="login-form"><label class="field"><span>编码</span><input id="mBkCode"/></label><label class="field"><span>名称</span><input id="mBkName"/></label><label class="field"><span>准则</span><select id="mBkStd"><option value="CAS">CAS</option><option value="SAS">SAS</option></select></label><button class="btn btn-primary" onclick="ZHApp.submitCreateBook()">创建</button></div>`),
    submitCreateBook: async () => { await api('/api/books', { method: 'POST', body: JSON.stringify({ code: document.getElementById('mBkCode').value, name: document.getElementById('mBkName').value, standard: document.getElementById('mBkStd').value }) }); closeModal(); await afterLogin(); },
    openEditBookModal: (id) => {
      const b = state.books.find((x) => x.id === id);
      openModal('编辑账套属性', `<div class="login-form"><label class="field"><span>公司名称</span><input id="ebName" value="${esc(b.name)}"/></label><label class="field"><span>持股比例(%)</span><input id="ebShare" type="number" value="${(b.share_ratio_bps / 100).toFixed(0)}"/></label><div class="toolbar"><button class="btn btn-primary" onclick="ZHApp.submitEditBook(${id})">保存</button>${state.user.role === 'owner' ? `<button class="btn btn-danger" onclick="ZHApp.deleteBook(${id})">删除账套</button>` : ''}</div></div>`);
    },
    submitEditBook: async (id) => { await api(`/api/books/${id}`, { method: 'PUT', body: JSON.stringify({ name: document.getElementById('ebName').value, shareRatioBps: Number(document.getElementById('ebShare').value) * 100 }) }); closeModal(); await afterLogin(); },
    deleteBook: async (id) => { await api(`/api/books/${id}`, { method: 'DELETE' }); closeModal(); await afterLogin(); },
    openManualAdjModal: () => openModal('手工调整', `<div class="login-form"><label class="field"><span>报表</span><select id="mAdjType"><option value="BS">BS</option><option value="PL">PL</option></select></label><label class="field"><span>项目</span><input id="mAdjItem" value="其他流动负债"/></label><label class="field"><span>金额</span><input id="mAdjAmt" type="number"/></label><label class="field"><span>原因</span><input id="mAdjReason"/></label><button class="btn btn-primary" onclick="ZHApp.submitManualAdj()">保存</button></div>`),
    submitManualAdj: async () => { await api('/api/statements/adjustments', { method: 'POST', body: JSON.stringify({ bookId: state.bookId, period: state.period, statementType: document.getElementById('mAdjType').value, lineItem: document.getElementById('mAdjItem').value, amount: document.getElementById('mAdjAmt').value, reason: document.getElementById('mAdjReason').value }) }); closeModal(); renderPage(); },
    openErpCompareModal: () => openModal('ERP 原表对比', `<div class="login-form"><label class="field"><span>类型</span><select id="mErpType"><option value="BS">BS</option><option value="PL">PL</option></select></label><label class="field"><span>文件</span><input id="mErpFile" type="file" accept=".xlsx,.csv"/></label><button class="btn btn-primary" onclick="ZHApp.submitErpCompare()">上传比对</button></div>`),
    submitErpCompare: async () => { const f = document.getElementById('mErpFile').files[0]; if (!f) return; await api('/api/statements/erp-compare', { method: 'POST', body: JSON.stringify({ bookId: state.bookId, period: state.period, statementType: document.getElementById('mErpType').value, fileBase64: await fileToBase64(f), fileName: f.name }) }); closeModal(); renderPage(); },
    openAddElimModal: () => openModal('录入合并抵销分录', `<div class="login-form"><div class="grid-2"><label class="field"><span>借方项目</span><input id="eDrItem" value="应付账款"/></label><label class="field"><span>贷方项目</span><input id="eCrItem" value="应收账款"/></label></div><label class="field"><span>金额(元)</span><input id="eAmt" type="number" value="10000"/></label><label class="field"><span>辅助编码</span><input id="eAux" value="IC_01"/></label><button class="btn btn-primary" onclick="ZHApp.submitAddElim()">保存</button></div>`),
    submitAddElim: async () => { const amt = Number(document.getElementById('eAmt').value); const aux = document.getElementById('eAux').value; await api('/api/consol/elims', { method: 'POST', body: JSON.stringify({ mode: state.consolMode, lines: [{ period: state.consolPeriod, lineItem: document.getElementById('eDrItem').value, auxCode: aux, debit: amt, credit: 0 }, { period: state.consolPeriod, lineItem: document.getElementById('eCrItem').value, auxCode: aux, debit: 0, credit: amt }] }) }); closeModal(); renderPage(); },
    openIcMapModal: () => openModal('配置内部单位对照', `<div class="login-form"><label class="field"><span>本方</span><select id="icB1">${state.books.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></label><label class="field"><span>客商名称</span><input id="icAuxName"/></label><label class="field"><span>对方主体</span><select id="icB2">${state.books.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></label><button class="btn btn-primary" onclick="ZHApp.submitIcMap()">保存</button></div>`),
    submitIcMap: async () => { await api('/api/consol/ic-map', { method: 'POST', body: JSON.stringify({ entityBookId: document.getElementById('icB1').value, auxName: document.getElementById('icAuxName').value, counterpartyBookId: document.getElementById('icB2').value }) }); closeModal(); renderPage(); },
    openAddNoteModal: (kind) => openModal('新增记录', `<div class="login-form"><label class="field"><span>标题</span><input id="nTitle"/></label><label class="field"><span>内容</span><textarea id="nContent" rows="4"></textarea></label><button class="btn btn-primary" onclick="ZHApp.submitNote('${kind}')">保存</button></div>`),
    submitNote: async (kind) => { await api('/api/notes', { method: 'POST', body: JSON.stringify({ kind, bookId: state.bookId, period: state.period, title: document.getElementById('nTitle').value, content: document.getElementById('nContent').value }) }); closeModal(); renderPage(); },
    openCreateUserModal: () => openModal('新增协同成员', `<div class="login-form"><label class="field"><span>工号</span><input id="uEmp"/></label><label class="field"><span>姓名</span><input id="uName"/></label><label class="field"><span>角色</span><select id="uRole"><option value="accountant">分公司会计</option><option value="analyst">分析员</option><option value="viewer">只读</option><option value="owner">负责人</option></select></label><label class="field"><span>密码</span><input id="uPwd" type="password"/></label><button class="btn btn-primary" onclick="ZHApp.submitCreateUser()">创建</button></div>`),
    submitCreateUser: async () => { await api('/api/team/users', { method: 'POST', body: JSON.stringify({ empId: document.getElementById('uEmp').value, name: document.getElementById('uName').value, role: document.getElementById('uRole').value, password: document.getElementById('uPwd').value, bookIds: [state.bookId] }) }); closeModal(); renderPage(); },
    openAddCoaModal: () => openModal('新增科目映射', `<div class="login-form"><label class="field"><span>编码</span><input id="cCode"/></label><label class="field"><span>名称</span><input id="cName"/></label><label class="field"><span>报表</span><select id="cStmt"><option value="BS">BS</option><option value="PL">PL</option></select></label><label class="field"><span>项目</span><input id="cItem"/></label><label class="field"><span>方向</span><select id="cDir"><option value="dr">dr</option><option value="cr">cr</option></select></label><button class="btn btn-primary" onclick="ZHApp.submitAddCoa()">保存</button></div>`),
    submitAddCoa: async () => { await api('/api/settings/coa', { method: 'POST', body: JSON.stringify({ bookId: state.bookId, accountCode: document.getElementById('cCode').value, accountName: document.getElementById('cName').value, statementType: document.getElementById('cStmt').value, lineItem: document.getElementById('cItem').value, normalDir: document.getElementById('cDir').value }) }); closeModal(); renderPage(); },
  };

  return publicApi;
})();

document.addEventListener('DOMContentLoaded', () => window.ZHApp.init());
window.addEventListener('resize', () => {
  const track = document.getElementById('dashTabTrack');
  const slider = document.getElementById('dashTabSlider');
  const active = track?.querySelector('.dash-tab-btn.active');
  if (track && slider && active) {
    slider.style.transition = 'none';
    slider.style.width = `${active.offsetWidth}px`;
    slider.style.transform = `translateX(${active.offsetLeft}px)`;
    slider.getBoundingClientRect();
    slider.style.transition = '';
  }
});
