window.ZHCharts = (() => {
  const PALETTE = ['#2563EB', '#F97316', '#00B578', '#F59E0B', '#8B5CF6'];

  function fmtVal(cents, opts = {}) {
    const unit = opts.unit || 'wan';
    const dec = opts.decimals !== undefined ? Number(opts.decimals) : 2;
    const th = opts.thousands !== false;
    let v = Number(cents || 0) / (unit === 'wan' ? 1000000 : 100);
    if (Math.abs(v) < 1e-9) v = 0;
    return th
      ? v.toLocaleString('zh-CN', { minimumFractionDigits: dec, maximumFractionDigits: dec })
      : v.toFixed(dec);
  }

  function fmtTooltipVal(v, { isPct = false, isRatio = false, fmtOpts = {} } = {}) {
    if (isPct) {
      const pDec = fmtOpts.pctDecimals !== undefined ? Number(fmtOpts.pctDecimals) : 1;
      return `${Number(v || 0).toFixed(pDec)}%`;
    }
    if (isRatio) {
      return `${Number(v || 0).toFixed(2)} 倍`;
    }
    return fmtVal(v, fmtOpts);
  }

  function escHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatYTick(v, { isPct = false, isRatio = false, fmtOpts = {} } = {}) {
    if (isPct) return `${v.toFixed(0)}%`;
    if (isRatio) return v.toFixed(1);
    if ((fmtOpts.unit || 'wan') === 'yuan') {
      const y = v / 100;
      if (Math.abs(y) >= 10000) return `${Math.round(y / 10000)}万`;
      return String(Math.round(y));
    }
    const wan = Math.round(v / 1000000);
    return `${wan}万`;
  }

  function setupWrap(container) {
    container.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'zh-chart-wrap';
    const tooltip = document.createElement('div');
    tooltip.className = 'zh-chart-tooltip';
    wrap.appendChild(tooltip);
    container.appendChild(wrap);

    const showTip = (clientX, clientY, html) => {
      tooltip.innerHTML = html;
      tooltip.classList.add('visible');
      const wr = wrap.getBoundingClientRect();
      const tw = tooltip.offsetWidth || 170;
      const th = tooltip.offsetHeight || 76;
      let left = clientX - wr.left + 14;
      let top = clientY - wr.top - th / 2;
      if (left + tw > wr.width - 4) left = Math.max(4, clientX - wr.left - tw - 14);
      if (top < 4) top = 4;
      if (top + th > wr.height - 4) top = Math.max(4, wr.height - th - 4);
      tooltip.style.left = `${left.toFixed(0)}px`;
      tooltip.style.top = `${top.toFixed(0)}px`;
    };
    const hideTip = () => {
      tooltip.classList.remove('visible');
    };
    return { wrap, tooltip, showTip, hideTip };
  }

  function renderSparkline(container, values = [], color = '#2563EB') {
    if (!container) return;
    if (!values.length) { container.innerHTML = ''; return; }
    const W = 160, H = 26, pad = 2;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = (max - min) || 1;
    const step = values.length > 1 ? (W - pad * 2) / (values.length - 1) : 0;
    const ptsArr = values.map((v, i) => ({
      x: pad + i * step,
      y: H - pad - ((v - min) / span) * (H - pad * 2),
    }));
    const pts = ptsArr.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const areaD = `M ${ptsArr[0].x.toFixed(1)} ${H - pad} ` +
      ptsArr.map((p) => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') +
      ` L ${ptsArr[ptsArr.length - 1].x.toFixed(1)} ${H - pad} Z`;
    const gid = `sp_${Math.random().toString(36).slice(2, 8)}`;
    container.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:26px;display:block;">
        <defs>
          <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${color}" stop-opacity="0.22"/>
            <stop offset="100%" stop-color="${color}" stop-opacity="0.01"/>
          </linearGradient>
        </defs>
        <path d="${areaD}" fill="url(#${gid})"/>
        <polyline class="zh-line-draw" fill="none" stroke="${color}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"
          stroke-dasharray="400" stroke-dashoffset="400" points="${pts}"/>
      </svg>
    `;
  }

  function renderComboBarLine(container, { labels = [], barSeries = [], lineSeries = [], fmtOpts = {} }) {
    if (!container) return;
    if (!labels.length) { container.innerHTML = '<div class="muted" style="padding:20px;text-align:center;">暂无数据</div>'; return; }
    const allSeries = [
      ...barSeries.map((s, idx) => ({ ...s, kind: 'bar', color: s.color || PALETTE[idx % PALETTE.length] })),
      ...lineSeries.map((s, idx) => ({ ...s, kind: 'line', color: s.color || PALETTE[(barSeries.length + idx) % PALETTE.length] })),
    ];
    const hidden = new Set();

    const draw = () => {
      const { wrap, showTip, hideTip } = setupWrap(container);
      const activeBars = allSeries.filter((s) => s.kind === 'bar' && !hidden.has(s.name));
      const activeLines = allSeries.filter((s) => s.kind === 'line' && !hidden.has(s.name));
      const visibleAll = [...activeBars, ...activeLines];

      const legendDiv = document.createElement('div');
      legendDiv.className = 'zh-legend';
      legendDiv.innerHTML = allSeries.map((s) => `
        <span class="zh-legend-item ${hidden.has(s.name) ? 'muted-off' : ''}" data-series="${escHtml(s.name)}">
          <span class="zh-legend-swatch" style="background:${s.color};border-radius:${s.kind === 'line' ? '50%' : '3px'};"></span>
          <span>${escHtml(s.name)}</span>
        </span>
      `).join('');
      legendDiv.querySelectorAll('.zh-legend-item').forEach((el) => {
        el.addEventListener('click', () => {
          const nm = el.dataset.series;
          if (hidden.has(nm)) hidden.delete(nm);
          else if (visibleAll.length > 1) hidden.add(nm);
          draw();
        });
      });
      wrap.appendChild(legendDiv);

      const W = 720, H = 250, padL = 56, padR = 16, padT = 16, padB = 30;
      const plotW = W - padL - padR, plotH = H - padT - padB;
      const allV = [0, ...visibleAll.flatMap((s) => s.values)];
      let minV = Math.min(...allV), maxV = Math.max(...allV, 100);
      if (maxV === minV) maxV = minV + 100;
      const span = maxV - minV;
      const toY = (v) => padT + plotH - ((v - minV) / span) * plotH;
      const zeroY = toY(0);
      const stepX = plotW / labels.length;

      let grid = '';
      for (let i = 0; i <= 4; i++) {
        const val = minV + (span * i) / 4;
        const y = toY(val);
        grid += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#E2E8F0" stroke-width="1"/>`;
        grid += `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#64748B" font-family="SF Mono, monospace">${formatYTick(val, { fmtOpts })}</text>`;
      }

      let bars = '';
      const barCount = Math.max(1, activeBars.length);
      const groupW = Math.min(34, stepX * 0.56);
      const barW = groupW / barCount;
      activeBars.forEach((s, bi) => {
        s.values.forEach((v, i) => {
          const x = padL + stepX * i + (stepX - groupW) / 2 + bi * barW;
          const yV = toY(v);
          const h = Math.max(2, Math.abs(zeroY - yV));
          bars += `<rect class="zh-bar-grow" style="animation-delay:${i * 15}ms" x="${x.toFixed(1)}" y="${Math.min(yV, zeroY).toFixed(1)}" width="${Math.max(4, barW - 1.5).toFixed(1)}" height="${h.toFixed(1)}" rx="3" fill="${s.color}"/>`;
        });
      });

      let lines = '';
      activeLines.forEach((s) => {
        const pts = s.values.map((v, i) => ({ x: padL + stepX * i + stepX / 2, y: toY(v), v }));
        const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
        lines += `<path class="zh-line-draw" d="${d}" fill="none" stroke="${s.color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1800" stroke-dashoffset="1800"/>`;
        pts.forEach((p, i) => {
          lines += `<circle class="zh-pt" data-idx="${i}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.4" fill="#FFFFFF" stroke="${s.color}" stroke-width="2"/>`;
        });
      });

      const xLabels = labels.map((lb, i) =>
        `<text x="${(padL + stepX * i + stepX / 2).toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="10.5" fill="#64748B" font-family="SF Mono, monospace">${lb.slice(2)}</text>`
      ).join('');

      let hitCols = '';
      labels.forEach((_, i) => {
        const x = padL + stepX * i;
        hitCols += `<rect class="zh-hit-col" data-idx="${i}" x="${x.toFixed(1)}" y="${padT}" width="${stepX.toFixed(1)}" height="${plotH}" fill="transparent" style="cursor:crosshair;"/>`;
      });

      const svgHtml = `
        <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;">
          ${grid}
          <line x1="${padL}" y1="${zeroY}" x2="${W - padR}" y2="${zeroY}" stroke="#CBD5E1" stroke-width="1.2"/>
          <rect class="zh-hover-band" x="0" y="${padT}" width="${Math.min(stepX * 0.72, 42).toFixed(1)}" height="${plotH}" rx="4" fill="#EFF6FF" opacity="0"/>
          <line class="zh-crosshair" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="#94A3B8" stroke-width="1.2" stroke-dasharray="4 4" opacity="0"/>
          ${bars}
          ${lines}
          ${xLabels}
          ${hitCols}
        </svg>
      `;
      const svgBox = document.createElement('div');
      svgBox.innerHTML = svgHtml;
      wrap.appendChild(svgBox);

      const band = svgBox.querySelector('.zh-hover-band');
      const bandW = Number(band.getAttribute('width'));
      const cross = svgBox.querySelector('.zh-crosshair');
      const pts = svgBox.querySelectorAll('.zh-pt');

      svgBox.querySelectorAll('.zh-hit-col').forEach((col) => {
        const idx = Number(col.dataset.idx);
        const cx = padL + stepX * idx + stepX / 2;
        const onMove = (ev) => {
          band.setAttribute('x', (cx - bandW / 2).toFixed(1));
          band.setAttribute('opacity', '0.75');
          cross.setAttribute('x1', cx.toFixed(1));
          cross.setAttribute('x2', cx.toFixed(1));
          cross.setAttribute('opacity', '1');
          pts.forEach((p) => p.setAttribute('r', Number(p.dataset.idx) === idx ? '5.2' : '3.4'));

          const rowsHtml = visibleAll.map((s) => `
            <div class="zh-tt-row">
              <span class="zh-tt-label"><span class="zh-tt-dot" style="background:${s.color};"></span>${escHtml(s.name)}</span>
              <span class="zh-tt-val">${fmtTooltipVal(s.values[idx], { fmtOpts })}</span>
            </div>
          `).join('');
          showTip(ev.clientX, ev.clientY, `<div class="zh-tt-title">${escHtml(labels[idx].slice(2))}</div>${rowsHtml}`);
        };
        col.addEventListener('mouseenter', onMove);
        col.addEventListener('mousemove', onMove);
      });
      svgBox.addEventListener('mouseleave', () => {
        band.setAttribute('opacity', '0');
        cross.setAttribute('opacity', '0');
        pts.forEach((p) => p.setAttribute('r', '3.4'));
        hideTip();
      });
    };
    draw();
  }

  function renderDonutCenter(container, { items = [], fmtOpts = {} }) {
    if (!container) return;
    if (!items.length) { container.innerHTML = '<div class="muted" style="padding:20px;text-align:center;">暂无费用数据</div>'; return; }
    const normItems = items.map((it, idx) => ({
      ...it,
      color: it.color || PALETTE[idx % PALETTE.length],
    }));
    const hidden = new Set();

    const draw = () => {
      const { wrap, showTip, hideTip } = setupWrap(container);
      const visibleItems = normItems.filter((it) => !hidden.has(it.name));
      const totalSigned = visibleItems.reduce((s, x) => s + x.amountCents, 0);
      const absSum = visibleItems.reduce((s, x) => s + Math.max(0, Math.abs(x.amountCents)), 0) || 1;

      const W = 210, H = 204, cx = 105, cy = 102, r = 78, ir = 50;
      let ang = -Math.PI / 2;
      const paths = visibleItems.map((it, idx) => {
        const ratio = Math.max(0, Math.abs(it.amountCents)) / absSum;
        const a = Math.max(0.008, ratio * Math.PI * 2);
        const end = ang + a;
        const lg = a > Math.PI ? 1 : 0;
        const x1 = cx + r * Math.cos(ang), y1 = cy + r * Math.sin(ang);
        const x2 = cx + r * Math.cos(end), y2 = cy + r * Math.sin(end);
        const x3 = cx + ir * Math.cos(end), y3 = cy + ir * Math.sin(end);
        const x4 = cx + ir * Math.cos(ang), y4 = cy + ir * Math.sin(ang);
        ang = end;
        const d = visibleItems.length === 1
          ? `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.1} ${cy - r} Z M ${cx} ${cy - ir} A ${ir} ${ir} 0 1 0 ${cx - 0.1} ${cy - ir} Z`
          : `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${lg} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} L ${x3.toFixed(2)} ${y3.toFixed(2)} A ${ir} ${ir} 0 ${lg} 0 ${x4.toFixed(2)} ${y4.toFixed(2)} Z`;
        return `<path class="zh-donut-slice" data-idx="${idx}" data-name="${escHtml(it.name)}" d="${d}" fill="${it.color}" stroke="#FFFFFF" stroke-width="3" stroke-linejoin="round" style="transform-origin:${cx}px ${cy}px;"/>`;
      }).join('');

      const layout = document.createElement('div');
      layout.className = 'zh-donut-layout';
      const svgBox = document.createElement('div');
      svgBox.className = 'zh-donut-svg-box';
      svgBox.innerHTML = `
        <svg viewBox="0 0 ${W} ${H}" style="width:100%;max-width:210px;height:auto;display:block;">
          ${paths}
          <text x="${cx}" y="${cy - 6}" text-anchor="middle" font-size="11.5" fill="#64748B">合计</text>
          <text x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="16" font-weight="700" fill="#0F172A" font-family="SF Mono, monospace">${fmtVal(totalSigned, fmtOpts)}</text>
        </svg>
      `;

      const legCol = document.createElement('div');
      legCol.className = 'zh-donut-legend-col';
      legCol.innerHTML = normItems.map((it) => {
        const isOff = hidden.has(it.name);
        const pct = isOff ? '0.0' : ((Math.abs(it.amountCents) / absSum) * 100).toFixed(1);
        return `
          <div class="zh-donut-leg-row ${isOff ? 'muted-off' : ''}" data-name="${escHtml(it.name)}">
            <span style="display:inline-flex;align-items:center;gap:6px;min-width:0;">
              <span class="zh-legend-swatch" style="background:${it.color};"></span>
              <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(it.name)}</span>
            </span>
            <span class="mono muted" style="font-size:11px;">${pct}%</span>
          </div>
        `;
      }).join('');

      layout.appendChild(svgBox);
      layout.appendChild(legCol);
      wrap.appendChild(layout);

      const sliceEls = svgBox.querySelectorAll('.zh-donut-slice');
      const activateSlice = (name, clientX, clientY) => {
        const it = visibleItems.find((x) => x.name === name);
        if (!it) return;
        sliceEls.forEach((s) => {
          const isMatch = s.dataset.name === name;
          s.classList.toggle('active', isMatch);
          s.classList.toggle('dimmed', !isMatch);
        });
        const pct = ((Math.abs(it.amountCents) / absSum) * 100).toFixed(1);
        const cxRect = svgBox.getBoundingClientRect();
        const x = clientX ?? (cxRect.left + cxRect.width * 0.55);
        const y = clientY ?? (cxRect.top + cxRect.height * 0.5);
        showTip(x, y, `
          <div class="zh-tt-title" style="color:#0F172A;font-weight:600;">${escHtml(it.name)}</div>
          <div style="display:flex;align-items:baseline;gap:8px;">
            <span class="zh-tt-val" style="font-size:14px;">${fmtVal(it.amountCents, fmtOpts)}</span>
            <span class="muted">(${pct}%)</span>
          </div>
        `);
      };
      const clearSlice = () => {
        sliceEls.forEach((s) => { s.classList.remove('active'); s.classList.remove('dimmed'); });
        hideTip();
      };

      sliceEls.forEach((s) => {
        s.addEventListener('mouseenter', (ev) => activateSlice(s.dataset.name, ev.clientX, ev.clientY));
        s.addEventListener('mousemove', (ev) => activateSlice(s.dataset.name, ev.clientX, ev.clientY));
        s.addEventListener('mouseleave', clearSlice);
      });

      legCol.querySelectorAll('.zh-donut-leg-row').forEach((row) => {
        const nm = row.dataset.name;
        row.addEventListener('mouseenter', () => { if (!hidden.has(nm)) activateSlice(nm); });
        row.addEventListener('mouseleave', clearSlice);
        row.addEventListener('click', () => {
          if (hidden.has(nm)) hidden.delete(nm);
          else if (visibleItems.length > 1) hidden.add(nm);
          draw();
        });
      });
    };
    draw();
  }

  function renderMultiLine(container, { labels = [], series = [], isPct = false, isRatio = false, area = false, fmtOpts = {} }) {
    if (!container) return;
    if (!labels.length) { container.innerHTML = '<div class="muted" style="padding:20px;text-align:center;">暂无趋势</div>'; return; }
    const normSeries = series.map((s, idx) => ({ ...s, color: s.color || PALETTE[idx % PALETTE.length] }));
    const hidden = new Set();

    const draw = () => {
      const { wrap, showTip, hideTip } = setupWrap(container);
      const visibleSeries = normSeries.filter((s) => !hidden.has(s.name));

      const legendDiv = document.createElement('div');
      legendDiv.className = 'zh-legend';
      legendDiv.innerHTML = normSeries.map((s) => `
        <span class="zh-legend-item ${hidden.has(s.name) ? 'muted-off' : ''}" data-series="${escHtml(s.name)}">
          <span class="zh-legend-swatch" style="background:${s.color};"></span>
          <span>${escHtml(s.name)}</span>
        </span>
      `).join('');
      legendDiv.querySelectorAll('.zh-legend-item').forEach((el) => {
        el.addEventListener('click', () => {
          const nm = el.dataset.series;
          if (hidden.has(nm)) hidden.delete(nm);
          else if (visibleSeries.length > 1) hidden.add(nm);
          draw();
        });
      });
      wrap.appendChild(legendDiv);

      const W = 560, H = 220, padL = 50, padR = 16, padT = 14, padB = 28;
      const plotW = W - padL - padR, plotH = H - padT - padB;
      const allV = visibleSeries.flatMap((s) => s.values);
      let minV = Math.min(0, ...allV);
      let maxV = Math.max(isPct ? 10 : (isRatio ? 1.5 : 100), ...allV);
      if (maxV === minV) maxV = minV + (isPct ? 10 : (isRatio ? 1 : 100));
      const span = maxV - minV;
      const toY = (v) => padT + plotH - ((v - minV) / span) * plotH;
      const zeroY = toY(0);
      const stepX = plotW / Math.max(1, labels.length);

      let grid = '';
      for (let i = 0; i <= 4; i++) {
        const v = minV + (span * i) / 4;
        const y = toY(v);
        grid += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#E2E8F0"/>`;
        grid += `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#64748B" font-family="SF Mono, monospace">${formatYTick(v, { isPct, isRatio, fmtOpts })}</text>`;
      }

      let paths = '';
      visibleSeries.forEach((s) => {
        const pts = s.values.map((v, i) => ({ x: padL + stepX * i + stepX / 2, y: toY(v), v }));
        const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
        if (area && pts.length) {
          paths += `<path d="${d} L ${pts[pts.length - 1].x.toFixed(1)} ${zeroY.toFixed(1)} L ${pts[0].x.toFixed(1)} ${zeroY.toFixed(1)} Z" fill="${s.color}" fill-opacity="0.12"/>`;
        }
        paths += `<path class="zh-line-draw" d="${d}" fill="none" stroke="${s.color}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="1600" stroke-dashoffset="1600"/>`;
        pts.forEach((p, i) => {
          paths += `<circle class="zh-pt" data-idx="${i}" data-color="${s.color}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.2" fill="${s.color}" stroke="#FFFFFF" stroke-width="1.5"/>`;
        });
      });

      const xLabels = labels.map((lb, i) =>
        i % Math.ceil(labels.length / 6) === 0 || i === labels.length - 1
          ? `<text x="${(padL + stepX * i + stepX / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10.5" fill="#64748B" font-family="SF Mono, monospace">${lb.slice(2)}</text>`
          : ''
      ).join('');

      let hitCols = '';
      labels.forEach((_, i) => {
        const x = padL + stepX * i;
        hitCols += `<rect class="zh-hit-col" data-idx="${i}" x="${x.toFixed(1)}" y="${padT}" width="${stepX.toFixed(1)}" height="${plotH}" fill="transparent" style="cursor:crosshair;"/>`;
      });

      const svgBox = document.createElement('div');
      svgBox.innerHTML = `
        <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;">
          ${grid}
          <line x1="${padL}" y1="${zeroY}" x2="${W - padR}" y2="${zeroY}" stroke="#CBD5E1" stroke-width="1.2"/>
          <line class="zh-crosshair" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="#94A3B8" stroke-width="1.2" stroke-dasharray="4 4" opacity="0"/>
          ${paths}
          ${xLabels}
          ${hitCols}
        </svg>
      `;
      wrap.appendChild(svgBox);

      const cross = svgBox.querySelector('.zh-crosshair');
      const pts = svgBox.querySelectorAll('.zh-pt');
      svgBox.querySelectorAll('.zh-hit-col').forEach((col) => {
        const idx = Number(col.dataset.idx);
        const cx = padL + stepX * idx + stepX / 2;
        const onMove = (ev) => {
          cross.setAttribute('x1', cx.toFixed(1));
          cross.setAttribute('x2', cx.toFixed(1));
          cross.setAttribute('opacity', '1');
          pts.forEach((p) => {
            const active = Number(p.dataset.idx) === idx;
            p.setAttribute('r', active ? '5' : '3.2');
            p.setAttribute('stroke-width', active ? '2.2' : '1.5');
          });
          const rowsHtml = visibleSeries.map((s) => `
            <div class="zh-tt-row">
              <span class="zh-tt-label"><span class="zh-tt-dot" style="background:${s.color};"></span>${escHtml(s.name)}</span>
              <span class="zh-tt-val">${fmtTooltipVal(s.values[idx], { isPct, isRatio, fmtOpts })}</span>
            </div>
          `).join('');
          showTip(ev.clientX, ev.clientY, `<div class="zh-tt-title">${escHtml(labels[idx].slice(2))}</div>${rowsHtml}`);
        };
        col.addEventListener('mouseenter', onMove);
        col.addEventListener('mousemove', onMove);
      });
      svgBox.addEventListener('mouseleave', () => {
        cross.setAttribute('opacity', '0');
        pts.forEach((p) => {
          p.setAttribute('r', '3.2');
          p.setAttribute('stroke-width', '1.5');
        });
        hideTip();
      });
    };
    draw();
  }

  function renderStackedBar(container, { labels = [], series = [], fmtOpts = {} }) {
    if (!container) return;
    if (!labels.length) { container.innerHTML = '<div class="muted" style="padding:20px;text-align:center;">暂无数据</div>'; return; }
    const normSeries = series.map((s, idx) => ({ ...s, color: s.color || PALETTE[idx % PALETTE.length] }));
    const hidden = new Set();

    const draw = () => {
      const { wrap, showTip, hideTip } = setupWrap(container);
      const visibleSeries = normSeries.filter((s) => !hidden.has(s.name));

      const legendDiv = document.createElement('div');
      legendDiv.className = 'zh-legend';
      legendDiv.innerHTML = normSeries.map((s) => `
        <span class="zh-legend-item ${hidden.has(s.name) ? 'muted-off' : ''}" data-series="${escHtml(s.name)}">
          <span class="zh-legend-swatch" style="background:${s.color};"></span>
          <span>${escHtml(s.name)}</span>
        </span>
      `).join('');
      legendDiv.querySelectorAll('.zh-legend-item').forEach((el) => {
        el.addEventListener('click', () => {
          const nm = el.dataset.series;
          if (hidden.has(nm)) hidden.delete(nm);
          else if (visibleSeries.length > 1) hidden.add(nm);
          draw();
        });
      });
      wrap.appendChild(legendDiv);

      const W = 560, H = 220, padL = 50, padR = 16, padT = 14, padB = 28;
      const plotW = W - padL - padR, plotH = H - padT - padB;
      const sums = labels.map((_, i) => visibleSeries.reduce((s, sr) => s + Math.max(0, sr.values[i] || 0), 0));
      const maxV = Math.max(100, ...sums);
      const toY = (v) => padT + plotH - (v / maxV) * plotH;
      const stepX = plotW / labels.length;
      const bw = Math.min(26, stepX * 0.56);

      let grid = '';
      for (let i = 0; i <= 4; i++) {
        const v = (maxV * i) / 4;
        const y = toY(v);
        grid += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#E2E8F0"/>`;
        grid += `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#64748B" font-family="SF Mono, monospace">${formatYTick(v, { fmtOpts })}</text>`;
      }

      let rects = '';
      labels.forEach((_, i) => {
        let curY = padT + plotH;
        const x = padL + stepX * i + (stepX - bw) / 2;
        visibleSeries.forEach((s) => {
          const v = Math.max(0, s.values[i] || 0);
          const h = (v / maxV) * plotH;
          curY -= h;
          rects += `<rect class="zh-bar-grow" style="animation-delay:${i * 15}ms" x="${x.toFixed(1)}" y="${curY.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" fill="${s.color}"/>`;
        });
      });

      const xLabels = labels.map((lb, i) =>
        i % Math.ceil(labels.length / 6) === 0 || i === labels.length - 1
          ? `<text x="${(padL + stepX * i + stepX / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="10.5" fill="#64748B" font-family="SF Mono, monospace">${lb.slice(2)}</text>`
          : ''
      ).join('');

      let hitCols = '';
      labels.forEach((_, i) => {
        const x = padL + stepX * i;
        hitCols += `<rect class="zh-hit-col" data-idx="${i}" x="${x.toFixed(1)}" y="${padT}" width="${stepX.toFixed(1)}" height="${plotH}" fill="transparent" style="cursor:crosshair;"/>`;
      });

      const svgBox = document.createElement('div');
      svgBox.innerHTML = `
        <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;">
          ${grid}
          <rect class="zh-hover-band" x="0" y="${padT}" width="${Math.min(stepX * 0.72, 36).toFixed(1)}" height="${plotH}" rx="4" fill="#EFF6FF" opacity="0"/>
          <line class="zh-crosshair" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="#94A3B8" stroke-width="1.2" stroke-dasharray="4 4" opacity="0"/>
          ${rects}
          ${xLabels}
          ${hitCols}
        </svg>
      `;
      wrap.appendChild(svgBox);

      const band = svgBox.querySelector('.zh-hover-band');
      const bandW = Number(band.getAttribute('width'));
      const cross = svgBox.querySelector('.zh-crosshair');
      svgBox.querySelectorAll('.zh-hit-col').forEach((col) => {
        const idx = Number(col.dataset.idx);
        const cx = padL + stepX * idx + stepX / 2;
        const onMove = (ev) => {
          band.setAttribute('x', (cx - bandW / 2).toFixed(1));
          band.setAttribute('opacity', '0.75');
          cross.setAttribute('x1', cx.toFixed(1));
          cross.setAttribute('x2', cx.toFixed(1));
          cross.setAttribute('opacity', '1');
          const rowsHtml = visibleSeries.map((s) => `
            <div class="zh-tt-row">
              <span class="zh-tt-label"><span class="zh-tt-dot" style="background:${s.color};"></span>${escHtml(s.name)}</span>
              <span class="zh-tt-val">${fmtTooltipVal(s.values[idx], { fmtOpts })}</span>
            </div>
          `).join('');
          showTip(ev.clientX, ev.clientY, `
            <div class="zh-tt-title">${escHtml(labels[idx].slice(2))}（合计 ${fmtVal(sums[idx], fmtOpts)}）</div>
            ${rowsHtml}
          `);
        };
        col.addEventListener('mouseenter', onMove);
        col.addEventListener('mousemove', onMove);
      });
      svgBox.addEventListener('mouseleave', () => {
        band.setAttribute('opacity', '0');
        cross.setAttribute('opacity', '0');
        hideTip();
      });
    };
    draw();
  }

  function renderHorizontalBars(container, { items = [], showPct = false, totalCents = 0, barColor = '#2563EB', fmtOpts = {} }) {
    if (!container) return;
    if (!items.length) {
      container.innerHTML = '<div class="muted" style="padding:18px;text-align:center;">暂无明细数据</div>';
      return;
    }
    const maxAbs = Math.max(1, ...items.map((x) => Math.abs(x.amountCents ?? x.balanceCents ?? 0)));
    const denom = totalCents || items.reduce((s, x) => s + Math.abs(x.amountCents ?? x.balanceCents ?? 0), 0) || 1;
    const { wrap, showTip, hideTip } = setupWrap(container);

    const listBox = document.createElement('div');
    listBox.innerHTML = items.map((it, idx) => {
      const val = it.amountCents ?? it.balanceCents ?? 0;
      const wPct = Math.min(100, (Math.abs(val) / maxAbs) * 100).toFixed(1);
      const sharePct = showPct ? `${((val / denom) * 100).toFixed(1)}%` : '';
      const col = val < 0 ? '#059669' : barColor;
      const name = it.name || it.auxName || '';
      return `
        <div class="hbar-row" data-idx="${idx}" data-w="${wPct}" data-name="${escHtml(name)}" data-val="${escHtml(fmtVal(val, fmtOpts))}" data-pct="${escHtml(sharePct)}" data-col="${col}">
          <div class="hbar-name">${escHtml(name)}</div>
          <div class="hbar-track"><div class="hbar-fill" style="width:0%;background:${col};"></div></div>
          <div class="hbar-val mono ${val < 0 ? 'neg' : ''}">${fmtVal(val, fmtOpts)}</div>
          ${showPct ? `<div class="hbar-pct mono muted">${sharePct}</div>` : ''}
        </div>
      `;
    }).join('');
    wrap.appendChild(listBox);

    requestAnimationFrame(() => {
      listBox.querySelectorAll('.hbar-row').forEach((row) => {
        const fill = row.querySelector('.hbar-fill');
        if (fill) fill.style.width = `${row.dataset.w}%`;
      });
    });

    listBox.querySelectorAll('.hbar-row').forEach((row) => {
      const onMove = (ev) => {
        showTip(ev.clientX, ev.clientY, `
          <div class="zh-tt-title" style="color:#0F172A;font-weight:600;">${escHtml(row.dataset.name)}</div>
          <div class="zh-tt-row">
            <span class="zh-tt-label"><span class="zh-tt-dot" style="background:${row.dataset.col};"></span>金额</span>
            <span class="zh-tt-val">${escHtml(row.dataset.val)}</span>
          </div>
          ${row.dataset.pct ? `<div class="zh-tt-row"><span class="zh-tt-label">占比</span><span class="zh-tt-val">${escHtml(row.dataset.pct)}</span></div>` : ''}
        `);
      };
      row.addEventListener('mouseenter', onMove);
      row.addEventListener('mousemove', onMove);
    });
    listBox.addEventListener('mouseleave', hideTip);
  }

  return { fmtVal, renderSparkline, renderComboBarLine, renderDonutCenter, renderMultiLine, renderStackedBar, renderHorizontalBars };
})();
