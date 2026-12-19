import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import renderPage from '../api/page.js';
import { draftApplication } from '../assets/applications.js';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const rewrites = JSON.parse(read('vercel.json')).rewrites;
const fields = { username: 'aether_test', timezone: 'UTC, weekday evenings', experience: 'A fictional test example.', scenario: 'Ask questions and confirm the intended behavior.' };

test('both public application URLs render three private-ticket preparation forms', async () => {
    for (const path of ['/apply/', '/apply/index.html']) {
        const rewrite = rewrites.find(rule => rule.source === path);
        assert.ok(rewrite);
        const url = new URL(rewrite.destination, 'https://test.invalid');
        const res = { statusCode: 200, headers: new Map(),
            setHeader(name, value) { this.headers.set(name, value); },
            end(body) { this.body = body; },
        };
        await renderPage({ method: 'GET', query: Object.fromEntries(url.searchParams), headers: {} }, res);
        assert.equal(res.statusCode, 200);
        assert.match(res.headers.get('Content-Type'), /^text\/html/);
        assert.deepEqual([...res.body.matchAll(/<form class="application-form" data-role="([^"]+)" autocomplete="off" method="dialog">/g)].map(m => m[1]), ['staff', 'developer', 'moderator']);
        assert.equal((res.body.match(/data-field="portfolio"/g) || []).length, 1);
        assert.match(res.body, /does not submit or save your answers/);
        assert.match(res.body, /<code>\/aether support<\/code>/);
        assert.match(res.body, /data-support-link hidden/);
        assert.doesNotMatch(res.body, /\bname="(email|password|age|realname|address)"|\/plus purchase|action=/i);
    }
    for (const path of ['docs/index.html','faq/index.html']) assert.match(read(path), /href="\/apply\/"/);
});

test('all role drafts carry the selected role and only supported fields', () => {
    for (const name of ['staff','developer','moderator']) {
        const draft = draftApplication(name, { ...fields, email: 'ignore@test.invalid', portfolio: 'https://example.org/work' });
        assert.match(draft, new RegExp('Aether team application: '+name, 'i'));
        assert.match(draft, /aether_test/);
        assert.match(draft, /Scenario response:/);
        assert.equal(draft.includes('https://example.org/work'), name === 'developer');
        assert.doesNotMatch(draft, /ignore@test/);
    }
    assert.throws(() => draftApplication('developer', { ...fields, portfolio: 'javascript:alert(1)' }), /public HTTPS work link/);
    assert.throws(() => draftApplication('staff', { ...fields, username: ' ' }), /discord username/);
    assert.throws(() => draftApplication('moderator', { ...fields, scenario: 'a'.repeat(501) }), /scenario response/);
    assert.throws(() => draftApplication('__proto__', fields), /application role/);
});

test('form assets are local, avoid persistence or network submission, and respond to mobile widths', () => {
    const script = read('assets/applications.js');
    const css = read('assets/applications.css');
    assert.doesNotMatch(script, /\b(fetch|localStorage|sessionStorage|sendBeacon|XMLHttpRequest)\b/);
    assert.match(script, /event\.preventDefault\(\)/);
    assert.match(script, /navigator\.clipboard\.writeText\(draft\.value\)/);
    assert.match(script, /draft\.select\(\)/);
    assert.match(css, /@media\(max-width:620px\)/);
});
