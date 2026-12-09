window.ZHBiGrid = (() => {
  function mount(container, cards, { editing = false, onSave, onRemove, onDuplicate, onReset, renderBody }) {
    if (!container) return;
    container.innerHTML = '';
    const grid = document.createElement('div');
    grid.className = `bi-grid ${editing ? 'editing' : ''}`;

    const visibleCards = cards.filter((c) => c.visible !== false);
    visibleCards.sort((a, b) => (a.y - b.y) || (a.x - b.x));

    visibleCards.forEach((card) => {
      const el = document.createElement('div');
      el.className = `bi-card ${editing ? 'editing' : ''}`;
      el.dataset.id = card.id;
      el.style.gridColumn = `${card.x + 1} / span ${Math.min(12, Math.max(3, card.w))}`;
      el.style.gridRow = `${card.y + 1} / span ${Math.min(4, Math.max(1, card.h))}`;

      const head = document.createElement('div');
      head.className = `bi-card-head ${editing ? 'bi-drag-handle' : ''}`;
      head.innerHTML = `
        <div class="card-title">${card.title}</div>
        ${editing ? `
          <div class="toolbar">
            <span class="badge badge-gray">${card.w}列×${card.h}行</span>
            <button type="button" class="btn btn-default btn-xs" data-act="dup">复制</button>
            <button type="button" class="btn btn-danger btn-xs" data-act="del">移除</button>
          </div>
        ` : ''}
      `;
      if (editing) {
        head.querySelector('[data-act="dup"]').onclick = (e) => { e.stopPropagation(); onDuplicate?.(card.id); };
        head.querySelector('[data-act="del"]').onclick = (e) => { e.stopPropagation(); onRemove?.(card.id); };

        // Drag to reorder / reposition on 12-col grid
        head.addEventListener('pointerdown', (ev) => {
          if (ev.target.tagName === 'BUTTON') return;
          ev.preventDefault();
          const rect = grid.getBoundingClientRect();
          const colW = rect.width / 12;
          const rowH = 190;
          const startX = ev.clientX, startY = ev.clientY;
          const origX = card.x, origY = card.y;
          el.style.opacity = '0.75';
          el.style.zIndex = '20';

          const onMove = (m) => {
            const dx = Math.round((m.clientX - startX) / colW);
            const dy = Math.round((m.clientY - startY) / rowH);
            card.x = Math.max(0, Math.min(12 - card.w, origX + dx));
            card.y = Math.max(0, origY + dy);
            el.style.gridColumn = `${card.x + 1} / span ${card.w}`;
            el.style.gridRow = `${card.y + 1} / span ${card.h}`;
          };
          const onUp = () => {
            el.style.opacity = '1';
            el.style.zIndex = '';
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        });
      }

      const body = document.createElement('div');
      body.className = 'bi-card-body';
      el.appendChild(head);
      el.appendChild(body);

      if (editing) {
        const resizer = document.createElement('div');
        resizer.className = 'bi-resize-handle';
        resizer.title = '拖拽右下角缩放卡片大小';
        resizer.addEventListener('pointerdown', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const rect = grid.getBoundingClientRect();
          const colW = rect.width / 12;
          const rowH = 190;
          const startX = ev.clientX, startY = ev.clientY;
          const origW = card.w, origH = card.h;

          const onMove = (m) => {
            const dw = Math.round((m.clientX - startX) / colW);
            const dh = Math.round((m.clientY - startY) / rowH);
            card.w = Math.max(3, Math.min(12 - card.x, origW + dw));
            card.h = Math.max(1, Math.min(4, origH + dh));
            el.style.gridColumn = `${card.x + 1} / span ${card.w}`;
            el.style.gridRow = `${card.y + 1} / span ${card.h}`;
            head.querySelector('.badge').textContent = `${card.w}列×${card.h}行`;
          };
          const onUp = () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            renderBody(card, body);
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
        });
        el.appendChild(resizer);
      }

      grid.appendChild(el);
      renderBody(card, body);
    });

    container.appendChild(grid);
  }

  return { mount };
})();
