import { escapeHtml } from './publishing.js';

export function staffScripts(raw) {
    if (typeof raw !== 'string' || raw.length < 2 || raw.length > 20_000) return unavailable;
    let scripts;
    try { scripts = JSON.parse(raw); } catch { return unavailable; }
    if (!Array.isArray(scripts) || scripts.length < 1 || scripts.length > 20) return unavailable;
    if (scripts.some(x => !x || typeof x.title !== 'string' || !x.title.trim() || x.title.length > 100 ||
        typeof x.text !== 'string' || !x.text.trim() || x.text.length > 2000)) return unavailable;
    return scripts.map(({ title, text }, i) => {
        const id = 'staff-script-' + (i + 1);
        return '<details><summary>' + escapeHtml(title) + '</summary><div class="control-form"><label for="' + id +
            '">Discord message<textarea id="' + id + '" rows="7" readonly>' + escapeHtml(text) + '</textarea></label>' +
            '<button class="btn btn-ghost btn-small" type="button" data-copy-script="' + id +
            '" hidden>Copy message</button><p role="status" data-copy-feedback></p></div></details>';
    }).join('');
}
const unavailable = '<p>Copy-ready scripts are not available in this environment. Ask your team lead for the approved message.</p>';
