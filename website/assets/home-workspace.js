(() => {
  const tabs = document.querySelector('.home-demo-tabs');
  if (!tabs) return;
  const buttons = [...tabs.querySelectorAll('button[data-panel]')];
  const panels = buttons.map(button => document.getElementById(button.dataset.panel));
  if (!buttons.length || panels.some(panel => !panel)) return;

  tabs.setAttribute('role', 'tablist');
  for (const [index, button] of buttons.entries()) {
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', panels[index].id);
    panels[index].setAttribute('role', 'tabpanel');
    panels[index].setAttribute('aria-labelledby', button.id);
  }
  function select(index, focus = false) {
    for (const [position, button] of buttons.entries()) {
      const current = position === index;
      button.setAttribute('aria-selected', String(current));
      button.tabIndex = current ? 0 : -1;
      panels[position].hidden = !current;
    }
    if (focus) buttons[index].focus();
  }
  for (const [index, button] of buttons.entries()) {
    button.addEventListener('click', () => select(index));
    button.addEventListener('keydown', event => {
      const { key } = event;
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
      event.preventDefault();
      const next = key === 'Home' ? 0 : key === 'End' ? buttons.length - 1 :
        (index + (key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
      select(next, true);
    });
  }
  select(0);
  tabs.hidden = false;
})();
