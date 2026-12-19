const roles = Object.freeze({staff:'Staff',developer:'Developer',moderator:'Moderator'});

export function draftApplication(role, answers) {
  if (!Object.hasOwn(roles, role)) throw new Error('Select an application role.');
  const fields = [
    ['Discord username', 'username', 32],
    ['Time zone and availability', 'timezone', 120],
    ['Relevant experience', 'experience', 500],
    ['Scenario response', 'scenario', 500],
  ];
  const lines = ['Aether team application: ' + roles[role], ''];
  for (const [label, key, max] of fields) {
    const value = String(answers[key] ?? '').trim();
    if (!value || value.length > max || (key === 'username' && value.length < 2)) {
      throw new Error('Check the ' + label.toLowerCase() + ' field.');
    }
    lines.push(label + ':', value, '');
  }
  const portfolio = role === 'developer' ? String(answers.portfolio ?? '').trim() : '';
  if (portfolio) {
    let url;
    try { url = new URL(portfolio); } catch { throw new Error('Enter a public HTTPS work link or leave it blank.'); }
    if (url.protocol !== 'https:' || url.username || url.password || portfolio.length > 240) {
      throw new Error('Enter a public HTTPS work link or leave it blank.');
    }
    lines.push('Public work link:', portfolio, '');
  }
  return lines.join('\n').trimEnd();
}

if (typeof document !== 'undefined') {
  for (const form of document.querySelectorAll('.application-form[data-role]')) {
    const generate = form.querySelector('[data-generate]');
    const preview = form.querySelector('[data-preview]');
    const draft = form.querySelector('[data-draft]');
    const copy = form.querySelector('[data-copy]');
    const feedback = form.querySelector('[data-feedback]');
    form.addEventListener('submit', event => event.preventDefault());
    generate.disabled = false;
    form.addEventListener('input', event => {
      if (event.target === draft || preview.hidden) return;
      draft.value = '';
      preview.hidden = true;
      feedback.textContent = 'Answers changed. Prepare a new copy when you’re ready.';
    });
    generate.addEventListener('click', () => {
      if (!form.reportValidity()) return;
      const answers = Object.fromEntries(Array.from(form.querySelectorAll('[data-field]'), field => [field.dataset.field, field.value]));
      try {
        draft.value = draftApplication(form.dataset.role, answers);
        preview.hidden = false;
        feedback.textContent = 'Ticket text prepared. Copy it below, then paste it into a private support ticket.';
        draft.focus();
      } catch (error) {
        feedback.textContent = error.message;
      }
    });
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(draft.value);
        feedback.textContent = 'Copied. Nothing has been submitted; paste it into your private support ticket.';
      } catch {
        draft.focus();
        draft.select();
        feedback.textContent = 'Automatic copying was unavailable. Copy the selected text manually.';
      }
    });
  }
}
