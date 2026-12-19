import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags as F, PermissionFlagsBits as P, PermissionsBitField, ComponentType } from 'discord.js';
import sharp from 'sharp';
import plus from '../src/commands/Core/plus.js';
import developers from '../src/commands/Developer/developers.js';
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

const id = '121212121212121212', other = '252525252525252525', dev = '998899889988998899', bot = '107777777777777777';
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
    const rest = {
        get: t.mock.fn(async route => {
            if (!new RegExp('^/guilds/\\d+/members/' + bot + '$').test(route)) throw Error('Unknown route');
            return profile;
        }),
        patch: t.mock.fn(async (route, { body }) => Object.assign(profile, body)),
    };
    const client = { user: { id: bot }, guilds: { cache: new Map([[id,guild]]) }, rest };
    const interaction = { user: { id: other, username: 'Manager' }, guild, client, memberPermissions: new PermissionsBitField(P.ManageGuild),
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

test('the private developers plus slash command grants access using a fresh member lookup', async t => {
    const { client, interaction, records } = setup(t);
    interaction.id = 'plus-grant-interaction';
    interaction.commandName = 'developers';
    interaction.user.id = dev;
    interaction.options = { getSubcommand: () => 'plus', getString: key => ({ server: id, action: 'grant' })[key] };
    interaction.deferReply = t.mock.fn(async () => { interaction.deferred = true; });
    interaction.editReply = t.mock.fn(async payload => payload);
    await developers.execute(interaction);
    assert.equal(interaction.deferReply.mock.calls[0].arguments[0].flags, F.Ephemeral);
    assert.equal(client.rest.get.mock.calls[0].arguments[0], '/guilds/' + id + '/members/' + bot);
    assert.equal(client.rest.patch.mock.calls[0].arguments[0], '/guilds/' + id + '/members/@me');
    assert.match(JSON.stringify(interaction.editReply.mock.calls[0].arguments[0]), /Enabled Aether\+.*Nickname set to Aether\+/);
    assert.equal(records.get('aetherPlus:' + id).previousNick, 'Old nick');
});

test('grant makes no changes if Discord cannot read the original profile', async t => {
    const { client, records } = setup(t);
    client.rest.get.mock.mockImplementationOnce(async () => { throw Error('missing access'); });
    await assert.rejects(managePlus(client, dev, id, 'grant'), { userMessage:
        'Aether could not read its server profile. Check that Aether is still in the target server, then retry. No access or profile changes were made.' });
    assert.equal(records.has('aetherPlus:' + id), false);
    assert.equal(client.rest.patch.mock.callCount(), 0);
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

test('Plus command saves an announcement, previews it privately, and only posts on request', async t => {
    const { client, interaction, records } = setup(t);
    const subcommands = plus.data.toJSON().options.map(option => option.name);
    for (const name of ['preview', 'template-save', 'template-list', 'template-preview', 'template-post', 'template-delete']) {
        assert.ok(subcommands.includes(name));
    }
    await managePlus(client, dev, id, 'grant');
    records.get('aetherPlus:'+id).color = '#AABBCC';
    interaction.id = 'test-interaction';
    interaction.deferReply = t.mock.fn(async () => { interaction.deferred = true; });
    interaction.editReply = t.mock.fn(async payload => payload);
    interaction.channel = { guildId: id, isThread: () => false, isSendable: () => true,
        permissionsFor: () => new PermissionsBitField(P.Administrator),
        send: t.mock.fn(async () => ({ url: 'https://discord.com/channels/test' })) };
    let action = 'template-save', replace = false;
    let fields = { name: 'Session-Start', title: 'Evening session', message: 'We are live @everyone' };
    interaction.options = { getSubcommand: () => action, getString: key => fields[key], getBoolean: () => replace };
    await usePlus(interaction);
    await assert.rejects(usePlus(interaction), /rejected/);
    replace = true;
    fields = { ...fields, title: 'Weekend session' };
    await usePlus(interaction);
    action = 'template-list';
    assert.match(await usePlus(interaction), /session-start.*Weekend session/);
    action = 'template-preview';
    await plus.execute(interaction);
    assert.equal(interaction.deferReply.mock.calls[0].arguments[0].flags, F.Ephemeral);
    const preview = interaction.editReply.mock.calls[0].arguments[0];
    assert.equal(preview.components[0].accent_color, 0xAABBCC);
    assert.match(JSON.stringify(preview), /Weekend session.*Private preview/);
    assert.deepEqual(preview.allowedMentions.parse, []);
    assert.equal(interaction.channel.send.mock.callCount(), 0);

    action = 'template-post';
    interaction.channel.permissionsFor = () => new PermissionsBitField(P.ViewChannel);
    await assert.rejects(usePlus(interaction), /denied/);
    interaction.channel.permissionsFor = () => new PermissionsBitField(P.Administrator);
    assert.match(await usePlus(interaction), /Open announcement/);
    const posted = interaction.channel.send.mock.calls[0].arguments[0];
    assert.deepEqual(posted.allowedMentions.parse, []);
    assert.match(JSON.stringify(posted), /Weekend session/);
    assert.doesNotMatch(JSON.stringify(posted), /Private preview/);
    action = 'announce';
    await assert.rejects(usePlus(interaction), /rejected/);
    action = 'template-delete';
    await usePlus(interaction);
    action = 'template-preview';
    await assert.rejects(usePlus(interaction), /rejected/);
});

test('Plus templates are scoped to each server, bounded, and inactive on revoked access', async t => {
    const { client, interaction, records } = setup(t);
    const otherGuild = { ...interaction.guild, id: other };
    client.guilds.cache.set(other, otherGuild);
    await managePlus(client, dev, id, 'grant');
    await managePlus(client, dev, other, 'grant');
    let action = 'template-save', name = 'welcome';
    interaction.options = { getSubcommand: () => action, getString: key => key === 'name' ? name : 'Draft', getBoolean: () => false };
    await assert.rejects(usePlus({ ...interaction, memberPermissions: new PermissionsBitField() }), /denied/);
    await usePlus(interaction);
    action = 'template-list';
    assert.match(await usePlus({ ...interaction, guild: otherGuild }), /No templates/);
    action = 'template-save';
    for (let i = 0; i < 11; i++) {
        name = 'template-' + i;
        await usePlus(interaction);
    }
    name = 'one-too-many';
    await assert.rejects(usePlus(interaction), /rejected/);
    name = '@everyone';
    await assert.rejects(usePlus(interaction), /rejected/);
    await managePlus(client, dev, id, 'revoke');
    action = 'template-list';
    await assert.rejects(usePlus(interaction), /denied/);
    assert.equal(records.get('aetherPlus:'+id).templates.length, 12);
    await managePlus(client, dev, id, 'grant');
    assert.match(await usePlus(interaction), /welcome/);
    assert.equal(records.get('aetherPlus:'+other).templates.length, 0);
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
