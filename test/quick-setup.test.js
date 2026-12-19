import { EventEmitter } from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ChannelType, MessageFlags, PermissionFlagsBits as P, PermissionsBitField } from 'discord.js';
import { makeSetupCommand, setupSnapshot } from '../src/commands/Core/setup.js';
import plus from '../src/commands/Core/plus.js';
import { isCollectorManagedComponent } from '../src/utils/collectorComponents.js';
import { getSupportInvite, supportPanel } from '../src/services/aetherSupport.js';

const permissions = (...value) => new PermissionsBitField(value);
const staff = '192837465012345678', boss = '192837465012345679';
const guildId = '192837465012345680', modId = '192837465012345681';
const privateId = '192837465012345682', publicId = '192837465012345683';
const bot = { roles: { highest: { position: 10 } } };
const everyone = {};
const actor = { roles: { highest: { position: 8 } } };
const guild = { id: guildId, ownerId: boss, members: { me: bot }, roles: { everyone, cache: new Map() }, channels: { cache: new Map() } };
const role = (id, position) => ({ id, managed: false, guild, comparePositionTo: other => position - other.position });
guild.roles.cache.set(modId, role(modId, 4));
guild.roles.cache.set(guildId, role(guildId, 0));
const tooHigh = '192837465012345684';
guild.roles.cache.set(tooHigh, role(tooHigh, 9));
const channel = (id, isPublic) => ({ id, type: ChannelType.GuildText, guildId,
    permissionsFor: subject => subject === everyone ? permissions(...(isPublic ? [P.ViewChannel] : []))
        : subject === bot ? permissions(P.ViewChannel, P.SendMessages, P.EmbedLinks) : permissions(P.ViewChannel) });
guild.channels.cache.set(privateId, channel(privateId, false));
guild.channels.cache.set(publicId, channel(publicId, true));

function panelFixture(t) {
    const data = { logging: { enabled: false, channels: { audit: null, reports: 'unchanged' } }, welcomeChannel: 'unchanged' };
    const collector = new EventEmitter();
    const setRole = t.mock.fn(async (_client, _guildId, roleId) => { data.modRole = roleId; });
    const setAudit = t.mock.fn(async (_client, _guildId, channelId) => { data.logging.channels.audit = channelId; data.logging.enabled = true; return true; });
    const read = async () => structuredClone(data);
    const command = makeSetupCommand({ read, setRole, setAudit });
    const interaction = { id: '123456789123456789', guildId, guild, user: { id: staff }, client: {},
        memberPermissions: permissions(P.ManageGuild), deferReply: t.mock.fn(async function () { this.deferred = true; }),
        editReply: t.mock.fn(async () => {}), fetchReply: async () => ({
            createMessageComponentCollector(options) { collector.filter = options.filter; return collector; },
        }) };
    const component = (kind, value, overrides = {}) => ({
        customId: 'aether-quick-setup:' + interaction.id + ':' + kind, guildId,
        user: { id: staff }, memberPermissions: permissions(P.ManageGuild), member: actor,
        values: value ? [value] : [], isRoleSelectMenu: () => kind === 'role',
        isChannelSelectMenu: () => kind === 'audit', isButton: () => kind === 'refresh',
        reply: t.mock.fn(async () => {}), deferUpdate: t.mock.fn(async () => {}), ...overrides,
    });
    return { data, command, interaction, component, collector, setRole, setAudit };
}

test('private /setup saves existing roles and staff channels without a DM', async t => {
    const { data, command, interaction, component, collector, setRole, setAudit } = panelFixture(t);
    await command.execute(interaction);
    assert.equal(interaction.deferReply.mock.calls[0].arguments[0].flags, MessageFlags.Ephemeral);
    assert.equal(interaction.editReply.mock.calls[0].arguments[0].components.length, 3);
    const edit = () => JSON.stringify(interaction.editReply.mock.calls.at(-1).arguments[0]);
    const collect = collector.listeners('collect')[0];
    assert.equal(collector.filter(component('role',modId,{guildId:'other'})),false);
    assert.equal(collector.filter(component('role',modId)),true);
    // The global dispatcher must leave refresh buttons to the per-message collector.
    assert.equal(isCollectorManagedComponent(component('refresh').customId.split(':')[0]),true);
    for (const roleId of [guildId, tooHigh]) await collect(component('role',roleId));
    assert.equal(setRole.mock.callCount(),0);
    await collect(component('role',modId));
    assert.match(edit(), /Moderator role saved/);
    await collect(component('audit',publicId));
    assert.match(edit(), /staff-only text channel/);
    assert.equal(setAudit.mock.callCount(),0);
    await collect(component('audit',privateId));
    assert.match(edit(), /Audit channel saved and logging enabled/);
    assert.equal(data.modRole,modId);
    assert.deepEqual(data.logging.channels,{audit:privateId,reports:'unchanged'});
    assert.equal(data.welcomeChannel,'unchanged');
    assert.deepEqual(setupSnapshot(data,guild),{moderator:'<@&'+modId+'>',audit:'<#'+privateId+'>'});
    await collector.listeners('end')[0]();
    assert.match(edit(), /panel expired/);
    assert.deepEqual(interaction.editReply.mock.calls.at(-1).arguments[0].components,[]);
    await collect(component('role',modId));
    assert.equal(setRole.mock.callCount(),1);
});

test('/setup does not mutate from someone else, lost permissions, or a disabled command', async t => {
    const { command, interaction, component, collector, setRole, data } = panelFixture(t);
    await command.execute(interaction);
    const collect = collector.listeners('collect')[0];
    const other = component('role',modId,{user:{id:boss}});
    const demoted = component('role',modId,{memberPermissions:permissions()});
    for (const click of [other,demoted]) {
        await collect(click);
        assert.equal(click.reply.mock.calls[0].arguments[0].flags,MessageFlags.Ephemeral);
        assert.equal(click.deferUpdate.mock.callCount(),0);
    }
    data.disabledCommands = {setup:true};
    await collect(component('role',modId));
    assert.equal(setRole.mock.callCount(),0);
    assert.match(JSON.stringify(interaction.editReply.mock.calls.at(-1).arguments[0]),/disabled for this server/);
});

test('/plus purchase is private, describes manual tickets and uses only a configured Discord invite', async t => {
    const official = 'https://discord.gg/official-aether-test';
    const client = {config:{links:{supportServer:official}}};
    const interaction = {id:'purchase',client,guild:{id:guildId,available:true},user:{id:staff},
        options:{getSubcommand:()=> 'purchase'}, deferReply:t.mock.fn(async function () { this.deferred = true; }),
        editReply:t.mock.fn(async () => {})};
    await plus.execute(interaction);
    assert.equal(interaction.deferReply.mock.calls[0].arguments[0].flags,MessageFlags.Ephemeral);
    const card = JSON.stringify(interaction.editReply.mock.calls[0].arguments[0]);
    assert.match(card,/open a ticket/);
    assert.match(card,/Staff will confirm the price/);
    assert.match(card,/official-aether-test/);
    for (const value of [null,'https://discord.gg.evil.test/invite','http://discord.gg/code','https://discord.com/channels/123']) {
        assert.equal(getSupportInvite(value),null);
        assert.equal(supportPanel({config:{links:{supportServer:value}}},true).components.length,0);
    }
});
