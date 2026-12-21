import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderApplication } from '../lib/application-view.js';

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8');
const config = JSON.parse(read('vercel.json'));
const groups = {
  'home-workspace': ['index.html'],
  'product-refresh': ['features', 'docs', 'faq', 'commands'],
  'operator-refresh': ['dashboard', 'cad', 'companion', 'staff', 'profile', 'login'],
  'staff-redesign': ['owner', 'apply', 'team', 'team/panel', 'team/applications', 'team/publishing', 'staffhandbook'],
  'community-refresh': ['404.html', 'community', 'reviews', 'protection', 'status', 'status/incidents', 'blog', 'devlog', 'terms', 'privacy'],
};
test('the full site uses the shared chrome and each page group uses its workspace design', () => {
  const pages = new Set();
  for (const [style, names] of Object.entries(groups)) {
    for (const name of names) {
      const file = name.endsWith('.html') ? name : name + '/index.html';
      pages.add(file);
      const html = read(file);
      assert.match(html, /<body[^>]+class="[^"]*\baether-refresh\b/, file);
      const common = html.indexOf('/assets/workspace-chrome.css');
      assert.ok(common > 0 && html.indexOf('/assets/' + style + '.css') > common, file);
      assert.ok(html.indexOf('/assets/site-motion.css') > common, file);
    }
  }
  for (const route of config.rewrites.filter(route => /^\/[^:]*\/index\.html$/.test(route.source))) {
    assert.ok(pages.has(route.source.slice(1)) || route.destination.includes('page=apply-'), route.source);
  }
});
test('each generated application uses the refreshed layout without changing the form contract', () => {
  for (const role of ['staff','moderator','developer']) {
    const html = renderApplication('apply-' + role, { username: '<QA staff>' });
    for (const required of ['workspace-chrome.css','application-workspace-refresh.css','id="menuToggle"',
      'data-generate','data-send-application','data-copy','&lt;QA staff&gt;','noindex,nofollow']) assert.ok(html.includes(required), required);
    assert.ok(!html.includes('<QA staff>'));
    assert.equal(html.includes('id="portfolio"'), role==='developer');
  }
});

test('brand-themed motion is optional and the advertised Plus upgrade has no unsupported price', () => {
  const motion = read('assets/site-motion.css');
  assert.match(motion, /prefers-reduced-motion: no-preference/);
  assert.doesNotMatch(motion, /\binfinite\b|opacity:\s*0[;}]/);
  const features = read('features/index.html');
  assert.match(features, /\/features\/|Aether\+/);
  assert.doesNotMatch(features, /350\s*Robux|24\/7 support/);
});

test('public and staff navigation share the official emblem and preserve standalone logo labels', () => {
  const icon = read('assets/aether-orbit.svg');
  assert.match(icon, /viewBox="-9 -21 276 276"/);
  assert.ok(icon.includes("data:image/webp;base64," + readFileSync(new URL("../assets/aether-mark.webp", import.meta.url)).toString("base64")));
  assert.match(read("index.html"), /class="field-art"[\s\S]*?<img src="\/assets\/aether-logo\.webp"/);
  assert.doesNotMatch(icon, /<script|<text/);
  for (const page of [...Object.values(groups).flat(), 'application']) {
    const html = page === 'application' ? renderApplication('apply-staff', { username: 'Example' }) :
      read(page.endsWith('.html') ? page : page + '/index.html');
    assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="\/assets\/aether-orbit\.svg">/, page);
    assert.doesNotMatch(html, /<img src="\/assets\/aether-mark\.webp"/, page);
  }
  assert.match(read('companion/sw.js'), /\/assets\/aether-orbit\.svg/);
});
