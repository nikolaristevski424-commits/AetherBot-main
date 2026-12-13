(() => {
  const input = document.getElementById('previewName');
  if (!input) return;
  const buttons = document.querySelectorAll('[data-swatch]');
  input.addEventListener('input', () => {
    const name = input.value.trim() || 'Aether+';
    document.getElementById('previewAuthor').textContent = name;
    document.getElementById('previewIcon').textContent = name === 'Aether+' ? 'A+' :
      name.split(/\s+/u).slice(0, 2).map(word => Array.from(word)[0]).join('').toUpperCase();
  });
  for (const button of buttons) button.addEventListener('click', () => {
    document.getElementById('previewCard').style.setProperty('--profile', button.dataset.swatch);
    for (const option of buttons) option.setAttribute('aria-pressed', String(button === option));
  });
})();
