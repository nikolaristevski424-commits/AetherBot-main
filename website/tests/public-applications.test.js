import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import renderPage from '../api/page.js';
import { seal, cookieNames } from '../lib/auth.js';
import { draftApplication } from '../assets/applications.js';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const rewrites = JSON.parse(read('vercel.json')).rewrites;
const fields = { username: 'aether_test', timezone: 'UTC, weekday evenings', experience: 'A fictional test example.', scenario: 'Ask questions and confirm the intended behavior.' };

const roles = ['staff','moderator','developer'];
async function pageRequest(page, cookie='', method='GET') {
    const res = { statusCode:200,headers:new Map(),setHeader(name,value){this.headers.set(name,value);},end(body){this.body=body;} };
    await renderPage({method, query:{page}, headers:{cookie}},res);
    return res;
}
async function route(path,cookie,method) {
    const rewrite = rewrites.find(rule=>rule.source===path);
    assert.ok(rewrite,path);
    return pageRequest(new URL(rewrite.destination,'https://test.invalid').searchParams.get('page'),cookie,method);
}

test('public role landing shows three links and no application fields', async () => {
    for (const path of ['/apply/', '/apply/index.html']) {
        const res = await route(path);
        assert.equal(res.statusCode, 200);
        for (const role of roles) assert.ok(res.body.includes('href="/apply/'+role+'/"'));
        assert.doesNotMatch(res.body, /data-field=|data-role=|<textarea|<form/);
    }
    for (const path of ['docs/index.html','faq/index.html']) assert.match(read(path), /href="\/apply\/"/);
});

test('direct and rewritten form URLs enforce a private Discord session and return to the right role', async t => {
    const original = process.env.AETHER_SESSION_SECRET;
    process.env.AETHER_SESSION_SECRET = 'test-only-application-key-long-enough';
    t.after(() => { if (original === undefined) delete process.env.AETHER_SESSION_SECRET; else process.env.AETHER_SESSION_SECRET = original; });
    const cookie = cookieNames.SESSION + '=' + seal({userId:'1528192052393808022',username:'<Tester "A">',expiresAt:Date.now()+30000});
    for (const role of roles) {
        const next = '/apply/' + role + '/';
        for (const res of [await route(next),await route(next+'index.html'),await pageRequest('apply-'+role)]) {
            assert.equal(res.statusCode, 302);
            assert.equal(res.headers.get('Location'), '/login/?' + new URLSearchParams({next}));
            assert.equal(res.headers.get('Cache-Control'), 'no-store');
            assert.equal(res.body, undefined);
        }
        const signedIn = await route(next, cookie);
        assert.equal(signedIn.statusCode, 200);
        assert.equal(signedIn.headers.get('Cache-Control'), 'no-store');
        assert.equal(signedIn.headers.get('X-Robots-Tag'), 'noindex');
        assert.ok(signedIn.body.includes('data-role="'+role+'"'));
        assert.equal((signedIn.body.match(/data-role=/g)||[]).length,1);
        assert.equal(signedIn.body.includes('data-field="portfolio"'), role==='developer');
        assert.match(signedIn.body,/&lt;Tester &quot;A&quot;&gt;/);
        assert.doesNotMatch(signedIn.body, /<Tester|1528192052393808022/);
        assert.match(signedIn.body,/Your answers aren’t saved as you type/);
        assert.match(signedIn.body,/<code>\/aether support<\/code>/);
        assert.equal((await route(next,cookie,'HEAD')).body,'');
        assert.equal((await route(next,cookie,'POST')).statusCode,405);
    }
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
    assert.throws(() => draftApplication('staff', { ...fields, username: ' ' }), /discord account display name/);
    assert.throws(() => draftApplication('moderator', { ...fields, scenario: 'a'.repeat(501) }), /scenario response/);
    assert.throws(() => draftApplication('__proto__', fields), /application role/);
});

test('draft preview does not persist answers and online submission is an explicit, authenticated step', () => {
    const script = read('assets/applications.js');
    const css = read('assets/applications.css');
    assert.doesNotMatch(script, /\b(fetch|localStorage|sessionStorage|sendBeacon|XMLHttpRequest)\b/);
    assert.match(script, /event\.preventDefault\(\)/);
    assert.match(script, /navigator\.clipboard\.writeText\(draft\.value\)/);
    assert.match(script, /draft\.select\(\)/);
    assert.match(css, /@media\(max-width:620px\)/);
    const intake = read('assets/application-intake.js');
    assert.match(intake, /window\.confirm/);
    assert.match(intake, /applications%2Fmine/);
    assert.doesNotMatch(intake, /localStorage|sessionStorage|sendBeacon/);
});
