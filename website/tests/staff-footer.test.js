import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const script = readFileSync(new URL('../assets/main.js', import.meta.url), 'utf8');
const signedIn = { authenticated: true, user: { id: '123456789012345678', username: 'Nik' } };
const role = (access, permissions, primaryOwner = false) => ({ access, primaryOwner, permissions });
const flush = () => new Promise(resolve => setImmediate(resolve));
const urls = {
    session: '/api/auth/me',
    staff: '/api/gateway?route=site%2Faccess',
};

class Element {
    constructor(tagName, className = '') {
        this.tagName = tagName;
        this.className = className;
        this.childNodes = [];
        this.attributes = new Map();
        this.dataset = {};
        this.classList = { add() {}, remove() {} };
    }
    append(...children) {
        for (const child of children) {
            child.parentElement = this;
            this.childNodes.push(child);
        }
    }
    insertBefore(child, before) {
        child.parentElement = this;
        this.childNodes.splice(this.childNodes.indexOf(before), 0, child);
    }
    remove() {
        if (!this.parentElement) return;
        const siblings = this.parentElement.childNodes;
        siblings.splice(siblings.indexOf(this), 1);
        this.parentElement = null;
    }
    querySelector(selector) {
        const matches = node => selector.startsWith('.')
            ? node.className.split(' ').includes(selector.slice(1))
            : selector === 'footer.footer, footer' && node.tagName === 'footer';
        for (const child of this.childNodes) {
            if (matches(child)) return child;
            const result = child.querySelector(selector);
            if (result) return result;
        }
        return null;
    }
    setAttribute(key, value) { this.attributes.set(key, value); }
    getAttribute(key) { return this.attributes.get(key); }
}

function entry({ sessions = [signedIn], access = [], existingFooter = true, pathname = '/team/panel/' } = {}) {
    const listeners = new Map();
    const calls = [];
    const body = new Element('body');
    const footer = new Element('footer', 'footer');
    const wrapper = new Element('div', 'container');
    const bottom = new Element('div', 'footer-bottom');
    if (existingFooter) {
        wrapper.append(bottom);
        footer.append(wrapper);
        body.append(footer);
    }
    const capabilityNames = ['reviews', 'publishing', 'owner', 'handbook', 'unknown'];
    const cards = Object.fromEntries(capabilityNames.map(name => {
        const node = new Element('article', 'dashboard-card');
        node.dataset.aetherCapability = name;
        body.append(node);
        return [name, node];
    }));
    const document = {
        createElement: tag => new Element(tag), documentElement: new Element('html'),
        body, querySelector: selector => body.querySelector(selector),
        querySelectorAll: selector => selector === '[data-aether-capability]' ? Object.values(cards) : [],
        addEventListener() {},
    };
    const window = {
        location: { pathname },
        matchMedia: () => ({ matches: true }),
        addEventListener: (event, callback) => listeners.set(event, callback),
    };
    runInNewContext(script, {
        document, window,
        fetch: async (path, options) => {
            if (path === '/api/config') return { ok: false };
            calls.push(path);
            assert.equal(options.credentials, 'same-origin');
            assert.equal(options.cache, 'no-store');
            const result = await (path === urls.session ? sessions : access).shift();
            if (result instanceof Error) throw result;
            return result == null ? { ok: false } : { ok: true, json: async () => result };
        },
    });
    const nav = () => body.querySelector('.staff-footer-nav');
    const links = () => nav()?.childNodes[1].childNodes.map(item => item.childNodes[0]) ?? [];
    return { body, wrapper, bottom, calls, cards, nav, links, pageShow: persisted => listeners.get('pageshow')({ persisted }) };
}

test('guest and failed auth pages never fetch privileged access or reveal staff controls', async () => {
    for (const session of [{ authenticated: false }, null, new Error('Network error')]) {
        const page = entry({ sessions: [session] });
        await flush();
        assert.deepEqual(page.calls, [urls.session]);
        assert.deepEqual(page.links(), []);
        assert.equal(Object.values(page.cards).every(card => card.hidden), true);
    }
});

test('only the live Aether roster allows staff links; guild permissions and gateway failures do not', async () => {
    for (const access of [role(null, { reviews: true }), role('moderator', { publishing: true }), new Error('Gateway unreachable'), null]) {
        const page = entry({ access: [access] });
        await flush();
        assert.deepEqual(page.calls, [urls.session, urls.staff]);
        assert.equal(page.nav(), null);
        assert.equal(Object.values(page.cards).every(card => card.hidden), true);
    }
});

test('publishing, page controls, reviews and owner links match the explicit capability flags', async () => {
    const cases = [
        [role('staff'), ['/team/panel/', '/staffhandbook/'], ['handbook']],
        [role('staff', { reviews: true, publishing: false }), ['/team/panel/', '/staffhandbook/', '/team/applications/'], ['reviews', 'handbook']],
        [role('staff', { reviews: 'true', maintenance: true }, true), ['/team/panel/', '/staffhandbook/', '/team/publishing/'], ['publishing', 'handbook']],
        [role('owner', { publishing: true, reviews: true }, true), ['/team/panel/', '/staffhandbook/', '/team/applications/', '/team/publishing/', '/owner/'], ['reviews','publishing','owner','handbook']],
        [role('owner', { publishing: true, reviews: false }, false), ['/team/panel/', '/staffhandbook/', '/team/publishing/'], ['publishing','handbook']],
    ];
    for (const [access, expectedLinks, expectedCards] of cases) {
        const page = entry({ access: [access] });
        await flush();
        const links = page.links();
        assert.deepEqual(links.map(link => link.getAttribute('href')), expectedLinks);
        assert.equal(links[0].getAttribute('aria-current'), 'page');
        assert.equal(page.nav().getAttribute('aria-label'), 'Aether staff tools');
        assert.deepEqual(page.wrapper.childNodes, [page.nav(), page.bottom]);
        assert.deepEqual(Object.keys(page.cards).filter(name => !page.cards[name].hidden), expectedCards);
    }
});

test('pages without a public footer get a staff-only footer and clear it after back navigation on sign-out', async () => {
    const page = entry({ sessions: [signedIn, { authenticated: false }], access: [role('staff')], existingFooter: false });
    await flush();
    assert.ok(page.body.querySelector('.staff-footer-shell'));
    page.pageShow(false);
    assert.deepEqual(page.calls, [urls.session, urls.staff]);
    page.pageShow(true);
    assert.equal(page.body.querySelector('.staff-footer-shell'), null);
    assert.equal(page.cards.handbook.hidden, true);
    await flush();
    assert.deepEqual(page.calls, [urls.session, urls.staff, urls.session]);
});

test('stale capability responses from an older page snapshot cannot restore staff links', async () => {
    let finish;
    const oldRequest = new Promise(resolve => { finish = resolve; });
    const page = entry({ sessions: [signedIn, { authenticated: false }], access: [oldRequest] });
    await flush();
    assert.deepEqual(page.calls, [urls.session, urls.staff]);
    page.pageShow(true);
    finish(role('owner', { reviews: true }, true));
    await flush();
    assert.equal(page.nav(), null);
    assert.equal(page.cards.owner.hidden, true);
});
