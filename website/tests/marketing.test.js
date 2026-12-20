import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('public product pages expose the redesign and retain their existing controls', () => {
  const home = read('index.html');
  const features = read('features/index.html');
  assert.match(home, /href="\/assets\/home-workspace\.css"/);
  assert.match(features, /href="\/assets\/marketing\.css"/);
  assert.match(home, /class="home-console"/);
  assert.match(home, /PRODUCT DEMO/);
  for (const target of ['capabilities-title', 'map', 'plus-title']) {
    assert.ok(home.includes('href="#' + target + '"'));
    assert.ok(home.includes('id="' + target + '"'));
  }
  assert.match(home, /href="\/docs\/#beginner-setup"/);
  assert.match(home, /href="\/docs\/#advanced-setup"/);
  assert.match(home, /name="q"/);
  assert.match(home, /discord\.com\/oauth2\/authorize\?client_id=\d+&amp;scope=bot%20applications\.commands" data-invite/);
  assert.match(read('docs/index.html'), /id="erlc-setup"/);
  for (const id of ['previewName', 'previewAuthor', 'previewIcon', 'previewCard']) {
    assert.ok(features.includes('id="' + id + '"'));
  }
  assert.match(features, /How to buy Aether\+/);
  assert.match(features, /join the official support server, and open an Aether\+ ticket/);
  assert.doesNotMatch(features, /discord\.gg|\$\d+/);
});

test('marketing layouts keep progressive local styling and honor reduced motion', () => {
  const css = read('assets/marketing.css');
  assert.match(css, /\.front-page \.front-hero-inner/);
  assert.match(css, /\.product-features \.features-lead/);
  assert.match(css, /@media\(max-width:760px\)/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)/);
  assert.doesNotMatch(css, /https?:\/\//);
});
