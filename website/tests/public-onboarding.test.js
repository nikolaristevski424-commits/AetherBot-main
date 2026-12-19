import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import renderPage from '../api/page.js';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const rewrites = JSON.parse(read('vercel.json')).rewrites;

async function openPublic(path) {
    const rewrite = rewrites.find(rule => rule.source === path);
    assert.ok(rewrite, 'Public URL must use the configured page route');
    const url = new URL(rewrite.destination, 'https://test.invalid');
    const result = { statusCode: 200, headers: new Map(),
        setHeader(name, value) { this.headers.set(name, value); },
        end(body) { this.body = body; },
    };
    await renderPage({ method: 'GET', query: Object.fromEntries(url.searchParams), headers: {} }, result);
    assert.equal(result.statusCode, 200);
    assert.match(result.headers.get('Content-Type'), /^text\/html/);
    return result.body;
}

test('a visitor can follow the setup, comparison, and purchase help routes without signing in', async () => {
    const docs = await openPublic('/docs/');
    const features = await openPublic('/features/');
    const faq = await openPublic('/faq/');
    assert.match(docs, /id="server-setup"/);
    assert.match(docs, /<code>\/setup<\/code>/);
    assert.match(docs, /<code>\/setup mode:advanced<\/code>/);
    assert.match(docs, /href="\/faq\/#setup-help"/);
    assert.match(faq, /id="setup-help"/);
    assert.match(features, /aria-label="Compare Aether and Aether\+"/);
    assert.match(features, /href="\/docs\/#server-setup"/);
    assert.match(features, /id="buy-plus"/);
    assert.match(features, /data-support-link hidden/);
    assert.match(features, /<code>\/plus purchase<\/code> or <code>\/aether support<\/code>/);
    assert.match(features, /href="\/faq\/#plus-help"/);
    assert.match(faq, /id="plus-help"/);
    assert.match(faq, /href="\/features\/#buy-plus"/);
    assert.match(faq, /If neither command shows an invite/);
    assert.match(faq, /<code>\/plus status<\/code>/);
    assert.doesNotMatch(features + faq + docs, /\/developers|free trial|complimentary|discord\.gg\//i);
});
