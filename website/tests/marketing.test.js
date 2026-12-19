import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('public product pages expose the redesign and retain their existing controls', () => {
  const home = read('index.html');
  const features = read('features/index.html');
  for (const html of [home, features]) {
    assert.match(html, /href="\/assets\/marketing\.css"/);
  }
  assert.match(home, /class="hero-scene"/);
  assert.match(home, /PRODUCT DEMO/);
  for (const target of ['capabilities-title', 'map', 'plus-title']) {
    assert.ok(home.includes('href="#' + target + '"'));
    assert.ok(home.includes('id="' + target + '"'));
  }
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
