import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags as F, PermissionFlagsBits as P, PermissionsBitField, ComponentType } from 'discord.js';
import sharp from 'sharp';
import { managePlus, usePlus, prepareLogo } from '../src/services/aetherPlus.js';
import { botConfig } from '../src/config/bot.js';
import { db } from '../src/utils/database.js';
import { asPanel, presentReply } from '../src/utils/panels.js';
import { InteractionHelper } from '../src/utils/interactionHelper.js';
import { latencyPanel } from '../src/commands/Core/ping.js';
import { mentionResponse } from '../src/events/securityMessageCreate.js';
import { recordJoinAndCheck } from '../src/services/security/actionTracker.js';
import { safeQuarantineRole } from '../src/services/security/securityActionsService.js';
import { resolveTracks, joinVoiceChannel, voiceCheck } from '../src/services/music/musicActions.js';

const id = '121212121212121212', other = '252525252525252525', dev = '998899889988998899';
function setup(t) {
    const records = new Map();
    t.mock.method(db, 'get', async key => records.get(key));
    t.mock.method(db, 'set', async (key, value) => records.set(key, value));
    t.mock.method(db, 'flush', () => {});
    const owners = botConfig.commands.owners;
    botConfig.commands.owners = [dev];
    t.after(() => { botConfig.commands.owners = owners; });
    const guild = { id, name: 'Example', available: true, members: { me: { displayAvatarURL: () => 'https://cdn.discordapp.com/icon.png' } } };
    const profile = { nick: 'Old nick', avatar: null };
    const rest = { get: async () => profile, patch: t.mock.fn(async (route, { body }) => Object.assign(profile, body)) };
    const client = { guilds: { cache: new Map([[id,guild]]) }, rest };
    const interaction = { user: { id: other }, guild, client, memberPermissions: new PermissionsBitField(P.ManageGuild),
        options: { getSubcommand: () => 'customize', getString: name => name === 'nickname' ? 'Desk' : null, getAttachment: () => null } };
    return { client, profile, interaction, records };
}

test('developer grants are idempotent, scoped, logged, and restore only Aether-managed profiles', async t => {
    const { client, profile, interaction, records } = setup(t);
    await assert.rejects(managePlus(client, other, id, 'grant'), /denied/);
    await assert.rejects(managePlus(client, dev, other, 'grant'), /rejected/);
    await assert.rejects(managePlus(client, dev, 'invalid', 'grant'), /rejected/);
    await Promise.all([managePlus(client, dev, id, 'grant'), managePlus(client, dev, id, 'grant')]);
    assert.equal(profile.nick, 'Aether+');
    assert.equal(client.rest.patch.mock.callCount(), 1);
    assert.equal(client.rest.patch.mock.calls[0].arguments[0], '/guilds/' + id + '/members/@me');
    await assert.rejects(usePlus({ ...interaction, memberPermissions: null }), /denied/);
    await assert.rejects(usePlus({ ...interaction, guild: { ...interaction.guild, id: other } }), /denied/);
    await usePlus(interaction);
    assert.equal(profile.nick, 'Desk');
    await assert.rejects(usePlus(interaction), /rejected/);
    await managePlus(client, dev, id, 'revoke');
    assert.equal(profile.nick, 'Old nick');
    assert.equal([...records.values()][0].history[0].actor, dev);
    await assert.rejects(usePlus(interaction), /denied/);
    await managePlus(client, dev, id, 'grant');
    profile.nick = 'Edited by server';
    await managePlus(client, dev, id, 'revoke');
    assert.equal(profile.nick, 'Edited by server');
});

test('revocation takes effect even if Discord refuses cleanup and can retry', async t => {
    const { client, interaction } = setup(t);
    await managePlus(client, dev, id, 'grant');
    client.rest.patch.mock.mockImplementationOnce(() => { throw Error('forbidden'); });
    assert.match(await managePlus(client, dev, id, 'revoke'), /cleanup pending/);
    await assert.rejects(usePlus(interaction), /denied/);
    assert.match(await managePlus(client, dev, id, 'revoke'), /Revoked/);
});

test('announcements are channel-scoped, no-ping, permission checked and rate limited', async t => {
    const { client, interaction } = setup(t);
    await managePlus(client, dev, id, 'grant');
    interaction.options = { getSubcommand: () => 'announce', getString: () => '@everyone' };
    const channel = interaction.channel = { guildId: other, isThread: () => false, isSendable: () => true,
        permissionsFor: () => new PermissionsBitField(P.Administrator), send: t.mock.fn(async () => ({ url: 'https://discord.com/' })) };
    await assert.rejects(usePlus(interaction), /denied/);
    channel.guildId = id;
    await usePlus(interaction);
    assert.deepEqual(channel.send.mock.calls[0].arguments[0].allowedMentions.parse, []);
    await assert.rejects(usePlus(interaction), /rejected/);
    assert.equal(channel.send.mock.callCount(), 1);
});

test('profile image accepts bounded Discord files, re-encodes, blocks URLs and oversized streams', async () => {
    const file = { size: 500, contentType: 'image/png', url: 'https://cdn.discordapp.com/attachments/123/456/logo.png' };
    const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#eecc22' } }).png().toBuffer();
    const data = await prepareLogo(file, async (_, opts) => { assert.equal(opts.redirect,'error'); return new Response(png); });
    assert.match(data, /^data:image\/png;base64,/);
    assert.equal((await sharp(Buffer.from(data.split(',')[1], 'base64')).metadata()).width, 256);
    await assert.rejects(prepareLogo({ ...file, url: 'https://example.org/aaa' }, () => assert.fail()));
    await assert.rejects(prepareLogo(file, async () => new Response(new Uint8Array(2_097_153))));
    await assert.rejects(prepareLogo(file, async () => new Response('invalid')));
});

test('V2 keeps controls, private flags, field text and media, never promotes mentions', async () => {
    const row = { type: 1, components: [{ type: 2, style: 1, custom_id: 'test', label: 'Next' }] };
    const input = { flags: F.Ephemeral, embeds: [{ title: 'Heading', description: '@everyone', fields: [{ name: 'Field', value: 'Value' }],
        thumbnail: { url: 'https://example.org/avatar.png' }, image: { url: 'https://example.org/card.png' } }], components: [row] };
    const result = asPanel(input);
    assert.equal(result.flags, F.IsComponentsV2 | F.Ephemeral);
    assert.equal(result.components[0].type, ComponentType.Container);
    assert.equal(result.components[1], row);
    assert.match(JSON.stringify(result), /Value/);
    assert.deepEqual(result.allowedMentions.parse, []);
    assert.equal(asPanel(result), result);
    assert.equal(presentReply({ commandName: 'ticket' }, input), input);
    const big = { embeds: [{ description: 'a'.repeat(4001) }] };
    assert.equal(asPanel(big), big);
    const interaction = { commandName: 'help', reply: async x => x, editReply: async x => x, followUp: async x => x };
    InteractionHelper.patchInteractionResponses(interaction);
    assert.equal((await interaction.reply(input)).embeds, undefined);
    interaction.deferred = true;
    const edit = await interaction.reply(input);
    assert.equal(edit.flags, F.IsComponentsV2);
    assert.deepEqual(edit.embeds, []);
    assert.equal(edit.content, null);
    assert.match(JSON.stringify(latencyPanel({ ws: { ping: -1 } }, 5)), /Measuring/);
});

test('join spikes count unique members per guild and ignore stale events', async t => {
    setup(t);
    const join = (user, at = Date.now(), guild = id) => recordJoinAndCheck(guild, 10, 2, { id: user, joinedTimestamp: at });
    assert.equal((await join('one')).count, 1);
    assert.equal((await join('one')).breached, false);
    assert.equal((await join('two', Date.now() - 30_000)).ignored, true);
    assert.equal((await join('two')).breached, true);
    assert.equal((await join('two', Date.now(), other)).count, 1);
});

test('alert-only rules do not delete, stronger concurrent rules win, privileged quarantine roles rejected', () => {
    const rules = { mentionSpam: { action: 'alert' }, mentionBurst: { action: 'timeout' } };
    assert.equal(mentionResponse(true, false, rules).remove, false);
    assert.equal(mentionResponse(true, true, rules).rule.action, 'timeout');
    assert.equal(mentionResponse(false, false, rules), null);
    const role = { id: other, guild: { id }, editable: true, permissions: new PermissionsBitField(P.ManageGuild) };
    assert.equal(safeQuarantineRole(role, id), false);
    role.permissions = new PermissionsBitField();
    assert.equal(safeQuarantineRole(role, id), true);
});

test('music protects active sessions, checks voice rights and falls back only for searches', async () => {
    const player = { voiceChannel: other, destroy: () => assert.fail() };
    const interaction = { guild: { id, members: { me: {} } }, member: { voice: { channel: { id, permissionsFor: () => new PermissionsBitField() } } } };
    const sources = [];
    const riffy = { players: new Map([[id, player]]), leastUsedNodes: [{}], resolve: async ({ source }) => {
        sources.push(source);
        return { tracks: source === 'scsearch' ? [{}] : [] };
    } };
    await assert.rejects(joinVoiceChannel({ riffy }, interaction), /Voice check failed/);
    riffy.players.clear();
    assert.equal(voiceCheck({ riffy }, interaction).ok, false);
    assert.equal((await resolveTracks(riffy, 'song')).tracks.length, 1);
    await resolveTracks(riffy, 'https://soundcloud.com/artist/track');
    assert.deepEqual(sources, ['ytmsearch', 'scsearch', 'ytmsearch']);
});
