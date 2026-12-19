import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('the private staff hub retains activity and hides role-specific shortcuts until verified', () => {
    const html = read('team/panel/index.html');
    assert.match(html, /<h1 id="hub-title">Staff workspace<\/h1>/);
    assert.match(html, /id="teamActivity" class="control-list" role="status"/);
    for (const path of ['main.js','control.js','aether-ui.css','staff-hub.css']) {
        assert.ok(html.includes('/assets/' + path));
    }
    for (const [href, capability] of [
        ['/team/applications/', 'reviews'], ['/staffhandbook/', 'handbook'],
        ['/team/publishing/', 'publishing'], ['/owner/', 'owner'],
    ]) {
        assert.ok(html.includes('href="' + href + '" data-aether-capability="' + capability + '" hidden'));
    }
    assert.match(html, /href="\/apply\/"/);
    assert.match(html, /href="\/profile\/" data-auth-link/);
    assert.doesNotMatch(html, /href="\/staff\/".*Staff workspace/);
    assert.match(read('assets/staff-hub.css'), /\[data-aether-capability\]\[hidden\]\{display:none!important\}/);
});
