/**
 * Accessible, leak-free custom dropdown enhancement over native <select>.
 * Returns a controller with { sync(), destroy() } so dynamically created modals can clean up listeners.
 */

const openInstances = new Set();

export function enhanceSelect(selectEl) {
  if (!selectEl) return null;
  if (selectEl._cdController) {
    selectEl._cdController.sync();
    return selectEl._cdController;
  }

  const wrap = document.createElement('div');
  wrap.className = 'cd-wrap';
  selectEl.classList.add('cd-native');
  selectEl.setAttribute('tabindex', '-1');
  selectEl.setAttribute('aria-hidden', 'true');

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'cd-trigger';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');

  const labelEl = document.createElement('span');
  labelEl.className = 'cd-label';
  const arrowSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  arrowSvg.setAttribute('class', 'cd-arrow');
  arrowSvg.setAttribute('viewBox', '0 0 24 24');
  arrowSvg.setAttribute('fill', 'none');
  arrowSvg.setAttribute('stroke-width', '2.5');
  arrowSvg.setAttribute('stroke-linecap', 'round');
  arrowSvg.setAttribute('stroke-linejoin', 'round');
  arrowSvg.setAttribute('aria-hidden', 'true');
  const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  poly.setAttribute('points', '6 9 12 15 18 9');
  arrowSvg.appendChild(poly);
  trigger.append(labelEl, arrowSvg);

  const panel = document.createElement('div');
  panel.className = 'cd-panel';
  panel.setAttribute('role', 'listbox');

  let isOpen = false;

  function buildOptions() {
    panel.innerHTML = '';
    Array.from(selectEl.options).forEach((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cd-option${opt.selected ? ' cd-selected' : ''}`;
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', opt.selected ? 'true' : 'false');
      btn.dataset.value = opt.value;

      const textSpan = document.createElement('span');
      textSpan.textContent = opt.textContent;

      const checkSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      checkSvg.setAttribute('class', 'cd-check');
      checkSvg.setAttribute('viewBox', '0 0 24 24');
      checkSvg.setAttribute('fill', 'none');
      checkSvg.setAttribute('stroke-width', '3');
      checkSvg.setAttribute('stroke-linecap', 'round');
      checkSvg.setAttribute('stroke-linejoin', 'round');
      checkSvg.setAttribute('aria-hidden', 'true');
      const cp = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      cp.setAttribute('points', '20 6 9 17 4 12');
      checkSvg.appendChild(cp);

      btn.append(textSpan, checkSvg);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (selectEl.value !== opt.value) {
          selectEl.value = opt.value;
          selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        }
        syncFromSelect();
        closePanel();
        trigger.focus();
      });
      panel.appendChild(btn);
    });
  }

  function syncFromSelect() {
    const current = selectEl.options[selectEl.selectedIndex];
    labelEl.textContent = current ? current.textContent : '';
    panel.querySelectorAll('.cd-option').forEach((row) => {
      const selected = row.dataset.value === selectEl.value;
      row.classList.toggle('cd-selected', selected);
      row.setAttribute('aria-selected', selected ? 'true' : 'false');
    });
  }

  function positionPanel() {
    const rect = trigger.getBoundingClientRect();
    const isRtl = document.documentElement.dir === 'rtl';
    panel.style.top = `${Math.min(window.innerHeight - 60, rect.bottom + 6)}px`;
    panel.style.minWidth = `${Math.max(150, rect.width)}px`;

    if (isRtl) {
      panel.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
      panel.style.left = 'auto';
    } else {
      panel.style.left = `${Math.max(8, rect.left)}px`;
      panel.style.right = 'auto';
    }

    requestAnimationFrame(() => {
      if (!isOpen) return;
      const pRect = panel.getBoundingClientRect();
      if (pRect.right > window.innerWidth - 8) {
        panel.style.left = `${Math.max(8, window.innerWidth - pRect.width - 8)}px`;
        panel.style.right = 'auto';
      }
      if (pRect.left < 8) panel.style.left = '8px';
      if (pRect.bottom > window.innerHeight - 8 && rect.top > pRect.height + 16) {
        panel.style.top = `${rect.top - pRect.height - 6}px`;
      }
    });
  }

  function openPanel() {
    openInstances.forEach((ctrl) => {
      if (ctrl !== controller) ctrl.close();
    });
    buildOptions();
    positionPanel();
    isOpen = true;
    wrap.classList.add('cd-open');
    panel.classList.add('cd-panel-open');
    trigger.setAttribute('aria-expanded', 'true');
    openInstances.add(controller);
    window.addEventListener('scroll', positionPanel, true);
    window.addEventListener('resize', positionPanel);
  }

  function closePanel() {
    if (!isOpen) return;
    isOpen = false;
    wrap.classList.remove('cd-open');
    panel.classList.remove('cd-panel-open');
    trigger.setAttribute('aria-expanded', 'false');
    openInstances.delete(controller);
    window.removeEventListener('scroll', positionPanel, true);
    window.removeEventListener('resize', positionPanel);
  }

  const onTriggerClick = (e) => {
    e.stopPropagation();
    isOpen ? closePanel() : openPanel();
  };
  const onDocClick = (e) => {
    if (!wrap.contains(e.target) && !panel.contains(e.target)) closePanel();
  };
  const onKeyDown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      isOpen ? closePanel() : openPanel();
    } else if (e.key === 'Escape') {
      closePanel();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!isOpen) {
        e.preventDefault();
        openPanel();
      }
      const opts = Array.from(panel.querySelectorAll('.cd-option'));
      if (!opts.length) return;
      const idx = opts.findIndex((o) => o === document.activeElement);
      const next = e.key === 'ArrowDown'
        ? opts[(idx + 1) % opts.length]
        : opts[(idx - 1 + opts.length) % opts.length];
      e.preventDefault();
      next.focus();
    }
  };

  trigger.addEventListener('click', onTriggerClick);
  trigger.addEventListener('keydown', onKeyDown);
  panel.addEventListener('keydown', onKeyDown);
  document.addEventListener('click', onDocClick);

  let linkedLabel = null;
  const onLabelClick = (e) => {
    e.preventDefault();
    trigger.focus();
    openPanel();
  };
  if (selectEl.id) {
    linkedLabel = document.querySelector(`label[for="${CSS.escape(selectEl.id)}"]`);
    linkedLabel?.addEventListener('click', onLabelClick);
  }

  const onSelectChange = () => syncFromSelect();
  selectEl.addEventListener('change', onSelectChange);

  const observer = new MutationObserver(() => {
    buildOptions();
    syncFromSelect();
  });
  observer.observe(selectEl, { childList: true, subtree: true, characterData: true });

  selectEl.replaceWith(wrap);
  wrap.append(selectEl, trigger);
  document.body.appendChild(panel);

  const controller = {
    sync() {
      buildOptions();
      syncFromSelect();
    },
    close: closePanel,
    destroy() {
      closePanel();
      observer.disconnect();
      trigger.removeEventListener('click', onTriggerClick);
      trigger.removeEventListener('keydown', onKeyDown);
      panel.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('click', onDocClick);
      linkedLabel?.removeEventListener('click', onLabelClick);
      selectEl.removeEventListener('change', onSelectChange);
      panel.remove();
      delete selectEl._cdController;
    },
  };

  selectEl._cdController = controller;
  controller.sync();
  return controller;
}

export function enhanceAllSelects() {
  document.querySelectorAll('select.styled-select').forEach((sel) => {
    if (!sel.closest('#cmRows')) enhanceSelect(sel);
  });
}
