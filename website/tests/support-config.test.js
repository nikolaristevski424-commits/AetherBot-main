import { test } from 'node:test';
import assert from 'node:assert/strict';
import config, { publicSupportInvite } from '../api/config.js';

test('Aether+ purchase exposes only a configured HTTPS Discord invite', t => {
    const original = process.env.AETHER_SUPPORT_SERVER_URL;
    const fallback = process.env.SUPPORT_SERVER_URL;
    t.after(() => {
        if (original === undefined) delete process.env.AETHER_SUPPORT_SERVER_URL;
        else process.env.AETHER_SUPPORT_SERVER_URL = original;
        if (fallback === undefined) delete process.env.SUPPORT_SERVER_URL;
        else process.env.SUPPORT_SERVER_URL = fallback;
    });
    delete process.env.SUPPORT_SERVER_URL;
    function result(raw) {
        if (raw === undefined) delete process.env.AETHER_SUPPORT_SERVER_URL;
        else process.env.AETHER_SUPPORT_SERVER_URL = raw;
        let result;
        config({ method: 'GET' }, { setHeader() {}, end: body => { result = JSON.parse(body); } });
        return result.supportUrl;
    }
    assert.equal(result(), null);
    assert.equal(result('https://discord.gg/actual-link'), 'https://discord.gg/actual-link');
    assert.equal(result('https://discord.com/invite/actual-link'), 'https://discord.com/invite/actual-link');
    for (const url of ['http://discord.gg/actual-link','https://discord.gg.example.com/fake','https://discord.com/channels/1','https://user@discord.gg/a']) {
        assert.equal(publicSupportInvite(url), null);
    }
});
