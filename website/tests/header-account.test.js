import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../assets/main.js', import.meta.url), 'utf8');
const id = '123456789012345678';
const signedIn = user => ({ authenticated: true, user: { id, ...user } });

function element(tagName, attributes = {}) {
    const attr = new Map(Object.entries(attributes));
    const classes = new Set();
    const handlers = {};
    return {
        tagName, childNodes: [], textContent: '', handlers,
        classList: { add: key => classes.add(key), remove: key => classes.delete(key), contains: key => classes.has(key) },
        getAttribute: key => attr.get(key) ?? null,
        setAttribute: (key, value) => attr.set(key, value),
        removeAttribute: key => attr.delete(key),
        append(...nodes) {
            this.childNodes.push(...nodes);
            for (const node of nodes) node.remove = () => { this.childNodes = this.childNodes.filter(child => child !== node); };
        },
        replaceChildren(...nodes) { this.childNodes = []; this.append(...nodes); },
        addEventListener: (event, callback) => { handlers[event] = callback; },
    };
}

const flush = () => new Promise(resolve => setImmediate(resolve));
function entry(responses) {
    const original = { textContent: 'Sign in ↗' }, windowListeners = {}, requests = [];
    const link = element('a', { href: '/login/?next=%2Fprofile%2F', title: 'Sign in with Discord' });
    link.append(original);
    const window = {
        matchMedia: () => ({ matches: true }),
        addEventListener: (event, handler) => { windowListeners[event] = handler; },
    };
    const document = {
        createElement: element, querySelector: () => null, documentElement: element('html'), addEventListener() {},
        querySelectorAll: selector => selector.startsWith('a[data-auth-link]') ? [link] : [],
    };
    runInNewContext(script, {
        window, document,
        fetch: async (url, options) => {
            if (url === '/api/config') return { ok: false };
            assert.equal(url, '/api/auth/me');
            assert.equal(options.credentials, 'same-origin');
            assert.equal(options.cache, 'no-store');
            requests.push(url);
            const response = responses.shift();
            if (response instanceof Error) throw response;
            return response === null ? { ok: false } : { ok: true, json: async () => response };
        },
    });
    return { link, original, window, requests, pageShow: persisted => windowListeners.pageshow({ persisted }) };
}

test('signed-in header shares one session request and renders a text-only label and approved avatar', async () => {
    const avatarUrl = 'https://cdn.discordapp.com/avatars/' + id + '/a_avatar.png?size=128';
    const { link, window, requests } = entry([signedIn({ username: '<b>Action</b>', avatar: avatarUrl })]);
    await window.aetherWebsiteSession();
    await flush();
    assert.equal(requests.length, 1);
    assert.equal(link.getAttribute('href'), '/profile/');
    assert.equal(link.getAttribute('aria-label'), 'Your profile: <b>Action</b>');
    assert.equal(link.classList.contains('header-profile'), true);
    const [avatar, label] = link.childNodes;
    assert.equal(label.textContent, '<b>Action</b>');
    assert.equal(label.childNodes.length, 0);
    assert.equal(avatar.getAttribute('aria-hidden'), 'true');
    const [initial, image] = avatar.childNodes;
    assert.equal(initial.textContent, '<');
    assert.equal(image.src, avatarUrl);
    assert.equal(image.alt, '');
    image.handlers.error();
    assert.equal(avatar.childNodes.length, 1);
});

test('non-Discord, mismatched-account and arbitrary-path avatars fall back to an initial', async () => {
    for (const avatar of [
        'https://cdn.discordapp.com.evil.example/avatars/' + id + '/avatar.png',
        'https://cdn.discordapp.com/avatars/987654321012345678/avatar.png',
        'https://cdn.discordapp.com/avatars/' + id + '/avatar.svg',
        'https://cdn.discordapp.com/avatars/' + id + '/avatar.png?other=1',
    ]) {
        const { link } = entry([signedIn({ username: '\u202eNik', avatar })]);
        await flush();
        assert.equal(link.getAttribute('href'), '/profile/');
        assert.equal(link.getAttribute('aria-label'), 'Your profile: Nik');
        assert.equal(link.childNodes[0].childNodes.length, 1);
        assert.equal(link.childNodes[0].childNodes[0].textContent, 'N');
    }
});

test('guests and unavailable auth retain original sign-in links; restoring after sign-out clears stale identity', async () => {
    for (const response of [{ authenticated: false, user: null }, null, new Error('Network unavailable')]) {
        const { link, original } = entry([response]);
        await flush();
        assert.equal(link.getAttribute('href'), '/login/?next=%2Fprofile%2F');
        assert.equal(link.childNodes[0], original);
    }
    const { link, original, requests, pageShow } = entry([signedIn({ username: 'Nik' }), { authenticated: false }]);
    await flush();
    assert.equal(link.getAttribute('href'), '/profile/');
    pageShow(false);
    assert.equal(requests.length, 1);
    pageShow(true);
    assert.equal(link.getAttribute('href'), '/login/?next=%2Fprofile%2F');
    assert.equal(link.getAttribute('aria-label'), null);
    assert.equal(link.getAttribute('title'), 'Sign in with Discord');
    assert.equal(link.childNodes[0], original);
    await flush();
    assert.equal(requests.length, 2);
    assert.equal(link.classList.contains('header-profile'), false);
});
