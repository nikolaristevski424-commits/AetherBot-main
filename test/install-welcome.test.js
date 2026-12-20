import test from 'node:test';
import assert from 'node:assert/strict';
import { AuditLogEvent, ChannelType, PermissionFlagsBits as P } from 'discord.js';
import { announceInstallation, sendOptedInWelcome } from '../src/services/installWelcome.js';
import guildCreate from '../src/events/guildCreate.js';
import { db } from '../src/utils/database.js';

function scene(t, { auditPermission = true, closed = false } = {}) {
    const map = new Map();
    t.mock.method(db, 'isAvailable', () => true);
    t.mock.method(db, 'get', async key => map.get(key));
    t.mock.method(db, 'set', async (key, value) => (map.set(key, value), true));
    t.mock.method(db, 'setDurably', async (key, value) => (map.set(key, value), true));
    const posts = [], dms = [], replies = [];
    const id = '123', joinedAt = Date.now();
    const makeChannel = (name, visible) => ({
        guildId: id, name, type: ChannelType.GuildText,
        permissionsFor: role => ({ has: () => role.id !== 'everyone' || visible }),
        async send(message) { posts.push({ name, message }); },
    });
    const general = makeChannel('general', true);
    const guild = {
        id, systemChannel: makeChannel('staff', true),
        members: { me: { joinedTimestamp: joinedAt, permissions: { has: p => auditPermission && p === P.ViewAuditLog } } },
        roles: { everyone: { id: 'everyone' } },
        channels: { cache: new Map([['hidden', makeChannel('chat', false)], ['general', general]]) },
        fetchAuditLogs: t.mock.fn(async ({ type }) => {
            assert.equal(type, AuditLogEvent.BotAdd);
            return { entries: [
                { targetId: 'wrong-bot', executor: { id: 'wrong', bot: false }, createdTimestamp: joinedAt },
                { targetId: 'bot', executor: { id: 'installer', bot: false }, createdTimestamp: joinedAt },
            ] };
        }),
    };
    const client = { user: { id: 'bot' } };
    const click = (userId = 'installer') => sendOptedInWelcome({
        client, guild, guildId: id, message: { author: { id: 'bot' } }, customId: posts[0].message.components[0].components[0].custom_id,
        user: { id: userId, async send(message) { dms.push(message); if (closed) throw Error('DM closed'); } },
        async deferReply() {},
        async editReply(message) { replies.push(message); },
    });
    return { guild, client, posts, dms, replies, click };
}

test('one public welcome per install; only verified installer explicitly opts in to one DM', async t => {
    const { guild, client, posts, dms, replies, click } = scene(t);
    await Promise.all([guildCreate.execute(guild, client), guildCreate.execute(guild, client)]);
    assert.equal(posts.length, 1);
    assert.equal(posts[0].name, 'general');
    assert.match(posts[0].message.content, /\/setup/);
    assert.match(posts[0].message.content, /\/aether support/);
    assert.deepEqual(posts[0].message.allowedMentions.parse, []);
    assert.equal(dms.length, 0);
    await click('another-user');
    assert.equal(dms.length, 0);
    await Promise.all([click(), click()]);
    assert.equal(dms.length, 1);
    assert.deepEqual(dms[0].allowedMentions.parse, []);
    assert.ok(replies.some(reply => /sent/.test(reply.content)));
    assert.equal(db.setDurably.mock.calls.some(call => JSON.stringify(call.arguments[1]).includes('installer')), false);
});

test('without audit access no installer DM option is shown; closed DMs fall back to setup', async t => {
    await t.test('audit unavailable', async t => {
        const { guild, client, posts, dms } = scene(t, { auditPermission: false });
        await announceInstallation(guild, client);
        assert.equal(guild.fetchAuditLogs.mock.callCount(), 0);
        assert.equal(posts.length, 1);
        assert.equal(posts[0].message.components, undefined);
        assert.equal(dms.length, 0);
    });
    await t.test('DM closed', async t => {
        const { guild, client, dms, replies, click } = scene(t, { closed: true });
        await announceInstallation(guild, client);
        await click();
        assert.match(replies[0].content, /couldn’t open your DMs/);
        await click();
        assert.equal(dms.length, 1);
    });
});

test('skip prior joins, servers without a suitable public channel, and undurable posts', async t => {
    await t.test('old connection', async t => {
        const { guild, client, posts } = scene(t);
        guild.members.me.joinedTimestamp -= 180_000;
        await announceInstallation(guild, client);
        assert.equal(posts.length, 0);
    });
    await t.test('no public channel', async t => {
        const { guild, client, posts } = scene(t);
        guild.channels.cache.delete('general');
        await announceInstallation(guild, client);
        assert.equal(posts.length, 0);
    });
    await t.test('storage unavailable', async t => {
        const { guild, client, posts } = scene(t);
        db.setDurably.mock.mockImplementation(async () => false);
        await announceInstallation(guild, client);
        assert.equal(posts.length, 0);
    });
});
