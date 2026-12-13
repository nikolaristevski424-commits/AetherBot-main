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

  function el(type, text, className) {
    const element = document.createElement(type);
    if (text) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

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
      if (action.alias) body.append(el('small', 'Previously /' + action.alias));
      const button = el('button', 'Copy');
      button.type = 'button';
      button.setAttribute('aria-label', 'Copy ' + path);
      button.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(path);
          button.textContent = 'Copied';
          copyStatus.textContent = 'Copied ' + path;
        } catch {
          const range = document.createRange();
          range.selectNodeContents(command);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          button.textContent = 'Selected';
          copyStatus.textContent = 'Command selected. Use your device’s copy action.';
        }
        setTimeout(() => { button.textContent = 'Copy'; }, 1800);
      });
      row.append(body, button);
      card.append(row);
      const text = [action.path, action.description, action.alias, ...action.args].join(' ').toLowerCase();
      return { row, text, action };
    });
    return { entry, card, size, rows };
  }

  function update() {
    const query = input.value.trim().toLowerCase().replace(/^\//, '');
    const words = query.split(/\s+/).filter(Boolean);
    let groups = 0, actions = 0;
    for (const { card, entry, size, rows } of entries) {
      const inCategory = category === 'all' || entry.category === category;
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
      card.open = Boolean(query && (exact || entry.name === query || matches === 1 && groups <= 4));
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
    const response = await fetch('/assets/commands.json');
    if (!response.ok) throw Error('Directory unavailable');
    const data = await response.json();
    entries = data.map(build);
    list.replaceChildren(...entries.map(item => item.card));
    filters.forEach(button => {
      const key = button.dataset.commandFilter;
      button.append(el('span', String(entries.filter(({ entry }) => key === 'all' || key === entry.category).length)));
      button.addEventListener('click', () => { category = key; update(); });
    });
    reset.addEventListener('click', () => { input.value = ''; category = 'all'; update(); input.focus(); });
    input.addEventListener('input',update);
    document.addEventListener('keydown', event => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || document.querySelector('dialog[open]')) return;
      if (event.key === '/' && !event.target.closest('input,textarea,select,[contenteditable]')) {
        event.preventDefault(); input.focus();
      } else if (event.key === 'Escape' && document.activeElement === input) {
        input.value = ''; update();
      }
    });
    update();
  }
  init().catch(() => {
    count.textContent = 'Directory unavailable. Use /help in Discord or reload this page.';
    input.disabled = true;
    filters.forEach(button => { button.disabled = true; });
  });
})();
