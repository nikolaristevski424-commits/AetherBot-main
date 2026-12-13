(() => {
  'use strict';
  const input = document.getElementById('commandSearch');
  const list = document.getElementById('commandList');
  if (!input || !list) return;
  const filters = [...document.querySelectorAll('[data-command-filter]')];
  const names = new Map(filters.map(button => [button.dataset.commandFilter, button.textContent]));
  const count = document.getElementById('commandCount');
  const empty = document.getElementById('commandEmpty');
  const reset = document.getElementById('commandReset');
  const copyStatus = document.getElementById('copyStatus');
  const params = new URLSearchParams(location.search);
  let category = names.has(params.get('category')) ? params.get('category') : 'all';
  input.value = (params.get('q') || '').slice(0, 100);
  let entries = [];
  const version = document.getElementById('commandVersion');

  function el(type, text, className) {
    const element = document.createElement(type);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  const moved = entry => entry.name === 'ping' || entry.actions.some(action => action.alias);
  const inFilter = (entry, filter) => filter === 'moved' ? moved(entry) : filter === 'all' || entry.category === filter;

  function build(entry) {
    const card = el('details', '', 'dir-card');
    card.dataset.commandCategory = entry.category;
    const summary = el('summary');
    const title = el('div');
    const label = el('small', names.get(entry.category));
    const size = el('span', '', 'dir-size');
    title.append(el('code', '/' + entry.name), label, el('p', entry.description));
    summary.append(title, size);
    card.append(summary);
    const rows = entry.actions.map(action => {
      const row = el('div', '', 'dir-action');
      const body = el('div');
      const path = '/' + action.path;
      const command = el('code', path);
      body.append(command);
      if (action.args.length) body.append(el('samp', action.args.join(' ')));
      if (action.description !== entry.description) body.append(el('p', action.description));
      const previous = action.path === 'ping' ? 'aether ping' : action.alias;
      const alias = el('small', previous ? 'Previously /' + previous : '');
      alias.hidden = !previous;
      body.append(alias);
      if (action.params?.length) {
        const options = el('dl', '', 'dir-params');
        for (const param of action.params) {
          const dt = el('dt', param.name);
          dt.append(el('span', param.required ? 'Required' : 'Optional', param.required ? 'required' : ''));
          const dd = el('dd', param.detail);
          const range = [param.min != null && 'Min ' + param.min, param.max != null && 'Max ' + param.max].filter(Boolean);
          dd.append(el('span', [param.type, ...range, ...(param.choices || [])].join(' · ')));
          options.append(dt, dd);
        }
        body.append(options);
      }
      const button = el('button', 'Copy');
      button.type = 'button';
      let copyPath = path;
      const newAction = entry.name === 'plus' || action.path === 'music status';
      if (moved(entry) || newAction) button.disabled = true;
      let normalLabel = 'Copy';
      button.setAttribute('aria-label', 'Copy ' + path);
      function showInstalledName(legacy, groupedPing) {
        const oldPing = action.path === 'ping' && groupedPing;
        if (!newAction && !oldPing && !(legacy && entry.actions.some(a => a.alias))) return;
        alias.classList.add('dir-live');
        alias.hidden = false;
        if (newAction || (!action.alias && !oldPing)) {
          alias.textContent = newAction ? 'Available with v3.6' : 'Available with v3.5';
          button.hidden = true;
          return;
        }
        copyPath = '/' + previous;
        alias.textContent = 'Use ' + copyPath + ' on the installed bot';
        normalLabel = 'Copy ' + copyPath;
        button.textContent = normalLabel;
        button.setAttribute('aria-label', normalLabel);
      }
      button.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(copyPath);
          button.textContent = 'Copied';
          copyStatus.textContent = 'Copied ' + copyPath;
        } catch {
          button.textContent = copyPath;
          const range = document.createRange();
          range.selectNodeContents(button);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          copyStatus.textContent = 'Command selected. Use your device’s copy action.';
        }
        setTimeout(() => { button.textContent = normalLabel; }, 2500);
      });
      row.append(body, button);
      card.append(row);
      const text = [action.path, action.description, previous, ...action.args,
        ...(action.params || []).flatMap(p => [p.detail, ...(p.choices || [])])].join(' ').toLowerCase();
      return { row, text, action, showInstalledName };
    });
    return { entry, card, size, rows };
  }

  function update() {
    const query = input.value.trim().toLowerCase().replace(/^\//, '');
    const words = query.split(/\s+/).filter(Boolean);
    let groups = 0, actions = 0;
    for (const { card, entry, size, rows } of entries) {
      const inCategory = inFilter(entry, category);
      const exact = rows.some(({ action }) => [action.alias, action.path].includes(query));
      let matches = 0;
      for (const { row, text } of rows) {
        row.hidden = !words.every(word => text.includes(word) || entry.name.includes(word));
        if (!row.hidden) matches++;
      }
      card.hidden = !inCategory || !matches;
      if (card.hidden) continue;
      groups++;
      actions += matches;
      card.open = category === 'moved' || Boolean(query && (exact || entry.name === query || matches === 1 && groups <= 4));
      size.textContent = matches === 1 ? '1 action' : matches + ' actions';
    }
    count.textContent = groups + (groups === 1 ? ' command' : ' commands') + ' · ' + actions + (actions === 1 ? ' action' : ' actions');
    empty.hidden = groups !== 0;
    reset.hidden = !input.value && category === 'all';
    filters.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.commandFilter === category)));
    const url = new URL(location.href);
    if (category === 'all') url.searchParams.delete('category');
    else url.searchParams.set('category', category);
    if (input.value) url.searchParams.set('q', input.value);
    else url.searchParams.delete('q');
    if (url.href !== location.href) history.replaceState(null, '', url);
  }

  async function init() {
    const status = fetch('/api/status/', { cache: 'no-store', signal: window.AbortSignal?.timeout?.(6000) })
      .then(response => response.ok ? response.json() : null).catch(() => null);
    const response = await fetch('/assets/commands.json');
    if (!response.ok) throw Error('Directory unavailable');
    const data = await response.json();
    entries = data.map(build);
    list.replaceChildren(...entries.map(item => item.card));
    filters.forEach(button => {
      const key = button.dataset.commandFilter;
      button.append(el('span', String(entries.filter(({ entry }) => inFilter(entry, key)).length)));
      button.addEventListener('click', () => { category = key; update(); });
    });
    reset.addEventListener('click', () => { input.value = ''; category = 'all'; update(); input.focus(); });
    input.addEventListener('input',update);
    document.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')) return;
      if (event.key === '/' && !event.target.closest?.('input,textarea,select,[contenteditable]')) {
        event.preventDefault(); input.focus();
      } else if (event.key === 'Escape' && document.activeElement === input) {
        input.value = ''; update();
      }
    });
    update();
    const runtime = await status;
    for (const button of list.querySelectorAll('button:disabled')) button.disabled = false;
    if (runtime?.readiness !== 'ready' || !/^\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(runtime.botVersion)) return;
    const legacy = /^3\.[0-4]\./.test(runtime.botVersion);
    version.textContent = 'Discord is running v' + runtime.botVersion + (legacy
      ? ' · Copy uses the names available now.'
      : ' · Check /help for commands enabled in your server.');
    const groupedPing = /^3\.5\./.test(runtime.botVersion);
    if (legacy || groupedPing) {
      for (const {rows} of entries) rows.forEach(item => item.showInstalledName(legacy, groupedPing));
    }
  }
  init().catch(() => {
    count.textContent = 'Directory unavailable. Use /help in Discord or reload this page.';
    input.disabled = true;
    filters.forEach(button => { button.disabled = true; });
  });
})();
