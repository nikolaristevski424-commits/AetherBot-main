import { escapeHtml } from './publishing.js';

const roles = Object.freeze({
    'apply-staff': { slug:'staff', name:'Staff', track:'Community and support', number:'01', experience:'What experience would help you support Aether’s server owners and members?', scenario:'A server owner tells you “setup is broken” with no other details. What would you ask first, what would you check, and when would you hand off the ticket?' },
    'apply-moderator': { slug:'moderator', name:'Moderator', track:'Safety and community standards', number:'02', experience:'Tell us about a time you resolved a disagreement or applied a community rule fairly. What did you do?', scenario:'Two members report each other after a heated argument. What evidence do you check, what might change your decision, and how do you explain it to them?' },
    'apply-developer': { slug:'developer', name:'Developer', track:'Bot and web engineering', number:'03', experience:'Tell us about something you built or maintained. What parts did you personally own?', scenario:'A slash command stops working after a release. How would you narrow down the cause, verify a fix safely, and communicate what is or isn’t live?' },
});
export const applicantRoutes = Object.freeze(Object.fromEntries(Object.entries(roles).map(([key, role])=>[key, '/apply/'+role.slug+'/'])));

export function renderApplication(page, account) {
    const role = Object.hasOwn(roles,page) ? roles[page] : null;
    if (!role || !account) throw new Error('Invalid application request');
    const name = escapeHtml(role.name), username = escapeHtml(account.username || 'Discord user');
    const workLink = role.slug === 'developer'
        ? '<label for="portfolio">Public project link <span class="app-optional">Optional</span></label><input id="portfolio" type="url" maxlength="240" data-field="portfolio" placeholder="https://…">'
        : '';
    return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#101329"><meta name="robots" content="noindex,nofollow"><title>${name} Application | Aether</title>
<link rel="icon" type="image/svg+xml" href="/assets/aether-symbol.svg"><link rel="stylesheet" href="/assets/site.css"><link rel="stylesheet" href="/assets/theme.css">
<link rel="stylesheet" href="/assets/refined.css"><link rel="stylesheet" href="/assets/aether-ui.css"><link rel="stylesheet" href="/assets/applications.css"><link rel="stylesheet" href="/assets/workspace-chrome.css"><link rel="stylesheet" href="/assets/application-workspace-refresh.css">
<script defer src="/assets/theme.js"></script><script defer src="/assets/main.js"></script><script type="module" src="/assets/applications.js"></script><script type="module" src="/assets/application-intake.js"></script>
<link rel="stylesheet" href="/assets/site-motion.css">
</head><body class="application-workspace aether-refresh"><a class="skip" href="#main">Skip to your application</a>
<header class="site-header" id="siteHeader"><div class="container nav-inner">
<a href="/" class="brand" aria-label="Aether home"><span class="brand-icon"><img src="/assets/aether-symbol.svg" alt="" width="32" height="32"></span><span class="aether-wordmark" aria-hidden="true">Aether</span></a>
<nav class="nav-links" id="siteNav" aria-label="Main navigation"><a href="/apply/">Open roles</a><a href="/docs/">Docs</a></nav>
<div class="nav-actions"><a class="btn btn-ghost btn-small" href="/profile/" data-auth-link aria-label="Your profile">Your profile</a><button class="menu-toggle" id="menuToggle" type="button" aria-label="Toggle navigation" aria-controls="siteNav" aria-expanded="false">☰</button></div>
</div></header>
<main class="container app-workspace" id="main">
  <a class="app-back" href="/apply/">← All roles</a>
  <div class="app-workspace-hero"><span class="app-eyebrow">AETHER TEAM / ${role.number} <span>PRIVATE APPLICATION</span></span>
    <h1>${name} application</h1><p>${escapeHtml(role.track)}. Answer three questions, preview your draft, then submit it privately.</p>
  </div>
  <div class="app-columns">
   <form class="application-form app-sheet" data-role="${role.slug}" method="dialog" autocomplete="off" aria-labelledby="form-title">
    <header><h2 id="form-title">Your application</h2><p>Use specific examples. Experience outside Aether counts.</p></header>
    <fieldset><legend><span>01</span> Availability</legend>
      <label for="availability">Time zone and typical availability</label>
      <input id="availability" data-field="timezone" type="text" maxlength="120" placeholder="UTC−5, most weekday evenings" required>
    </fieldset>
    <fieldset><legend><span>02</span> Your experience</legend>
      <label for="experience">${escapeHtml(role.experience)}</label>
      <textarea id="experience" data-field="experience" rows="4" maxlength="500" required></textarea>
      ${workLink}
    </fieldset>
    <fieldset><legend><span>03</span> How you’d handle it</legend>
      <label for="scenario">${escapeHtml(role.scenario)}</label>
      <textarea id="scenario" data-field="scenario" rows="4" maxlength="500" required></textarea>
    </fieldset>
    <input type="hidden" data-field="username" value="${username}">
    <div class="application-actions"><button type="button" data-generate disabled class="btn btn-primary">Preview application <span aria-hidden="true">↗</span></button></div>
    <p class="application-feedback" data-feedback role="status" aria-live="polite"></p>
    <div class="application-preview" data-preview hidden>
      <label for="draft">Application text</label><textarea id="draft" data-draft readonly rows="9"></textarea>
      <div class="application-actions">
        <button type="button" data-send-application class="btn btn-primary" hidden>Submit application</button>
        <button type="button" data-copy class="btn btn-ghost">Copy for a Discord ticket</button>
      </div>
      <p data-intake-feedback role="status"></p>
    </div>
    <noscript><p>To use preview and copy here, enable JavaScript. You can also write your answers separately and follow the ticket instructions.</p></noscript>
   </form>
   <aside class="app-side" id="send-application" aria-labelledby="send-title">
    <div class="app-account"><span class="app-account-icon" aria-hidden="true">✓</span><div><span>Signed in with Discord</span><strong>${username}</strong></div></div>
    <section id="application-submissions" hidden><span class="app-eyebrow">YOUR APPLICATIONS</span><h2>Status and reviewer notes</h2><div id="applicationMine" class="application-history"></div></section>
    <section><span class="app-eyebrow">BACKUP: DISCORD TICKET</span><h2 id="send-title">Send in a private ticket</h2>
      <ol><li>Preview and copy your answers.</li><li>Join Aether Support. If there’s no button below, use <code>/aether support</code> in Discord.</li><li>Open a private application ticket and paste your draft.</li></ol>
      <a class="btn btn-ghost btn-small" data-support-link hidden>Join Aether Support ↗</a>
    </section>
    <section><h2>Your draft stays here</h2><p>Your answers aren’t saved as you type. If you submit online, Aether stores your answers and Discord user ID in the restricted review queue. Only authorized reviewers can see them. Leave contact details, passwords, and tokens out of your draft.</p></section>
   </aside>
  </div>
</main></body></html>`;
}
