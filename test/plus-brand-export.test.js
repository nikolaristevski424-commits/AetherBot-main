import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags, PermissionFlagsBits as P, PermissionsBitField } from 'discord.js';
import plus from '../src/commands/Core/plus.js';
import { usePlus, managePlus } from '../src/services/aetherPlus.js';
import { botConfig } from '../src/config/bot.js';
import { db } from '../src/utils/database.js';

const id = '112233445566778899', other = '252525252525252525', manager = '998899889988998899';
const day = 86_400_000;
function fixture(t) {
    const stored = new Map([
        ['aetherPlus:' + id, { active: true, history: [], color: '#FFFFFF', previousNick: 'Original' }],
        ['aetherPlus:' + other, { active: true, history: [] }],
    ]);
    const owners = botConfig.commands.owners;
    botConfig.commands.owners = [manager];
    t.after(() => { botConfig.commands.owners = owners; });
    const reads = [];
    t.mock.method(db, 'get', async key => { reads.push(key); return stored.get(key); });
    t.mock.method(db, 'set', async (key, value) => stored.set(key, value));
    t.mock.method(db, 'flush', () => {});
    const member = { nick: 'Current', avatar: 'unchanged-avatar' };
    const guild = { id, available: true, name: 'Private drive' };
    const patch = t.mock.fn(async (_route, { body }) => Object.assign(member, body));
    const client = { user: { id: '107777777777777777' }, rest: { patch, get: async () => member }, guilds: { cache: new Map([[id, guild]]) } };
    const interaction = {
        id: 'fixture', user: { id: manager }, guild, client, commandName: 'plus',
        memberPermissions: new PermissionsBitField(P.ManageGuild),
        deferReply: t.mock.fn(async function () { this.deferred = true; }),
        editReply: t.mock.fn(async () => {}),
        channel: { send: t.mock.fn(async () => { assert.fail('This command must not post'); }) },
    };
    const command = (name, fields = {}, base = interaction) => ({
        ...base, options: {
            getSubcommand: () => name, getString: option => fields[option] ?? null,
            getBoolean: option => fields[option] ?? null, getInteger: option => fields[option] ?? null,
            getAttachment: () => null,
        },
    });
    return { stored, patch, member, interaction, command, reads, client };
}

test('Named Plus brands switch nickname and color without modifying the avatar or other servers', async t => {
    const { stored, patch, member, interaction, command } = fixture(t);
    assert.match(await usePlus(command('brand-save', { name: 'Patrol', nickname: 'Night desk', color: '#aabbcc' })), /Saved/);
    assert.match(await usePlus(command('brand-list')), /patrol.*Night desk.*#AABBCC/);
    assert.equal(patch.mock.callCount(), 0);
    const otherGuild = { ...interaction.guild, id: other };
    assert.match(await usePlus(command('brand-list', {}, { ...interaction, guild: otherGuild })), /No brand presets/);
    await assert.rejects(usePlus(command('brand-apply', { name: 'Patrol' }, { ...interaction, guild: otherGuild })), /rejected/);
    assert.match(await usePlus(command('brand-apply', { name: 'Patrol' })), /avatar did not/);
    assert.deepEqual(patch.mock.calls[0].arguments[1].body, { nick: 'Night desk' });
    assert.equal(member.avatar, 'unchanged-avatar');
    assert.equal(stored.get('aetherPlus:' + id).color, '#AABBCC');
    assert.equal(stored.get('aetherPlus:' + other).color, undefined);
    await assert.rejects(usePlus(command('customize', { color: '#123456' })), /rejected/);
    await usePlus(command('brand-delete', { name: 'Patrol' }));
    assert.equal(member.nick, 'Night desk');
    assert.equal(patch.mock.callCount(), 1);
});

test('Plus brand presets are capped, validate names, require explicit replace and survive revocation', async t => {
    const { stored, patch, command, client, interaction } = fixture(t);
    const fields = { nickname: 'Support desk', color: '#123456' };
    await assert.rejects(usePlus(command('brand-save', { ...fields, name: '@everyone' })), /rejected/);
    await assert.rejects(usePlus(command('brand-save', { ...fields, name: 'good', nickname: '@everyone' })), /rejected/);
    await assert.rejects(usePlus(command('brand-save', { ...fields, name: 'good', color: 'bad' })), /rejected/);
    await assert.rejects(usePlus(command('brand-save', { ...fields, name: 'good' }, { ...interaction, memberPermissions: new PermissionsBitField() })), /denied/);
    for (let i = 0; i < 8; i++) await usePlus(command('brand-save', { ...fields, name: 'daily-' + i }));
    await assert.rejects(usePlus(command('brand-save', { ...fields, name: 'too-many' })), /rejected/);
    await assert.rejects(usePlus(command('brand-save', { ...fields, name: 'daily-0' })), /rejected/);
    await usePlus(command('brand-save', { ...fields, name: 'daily-0', replace: true, nickname: 'New desk' }));
    assert.equal(patch.mock.callCount(), 0);
    await managePlus(client, manager, id, 'revoke');
    await assert.rejects(usePlus(command('brand-list')), /denied/);
    assert.equal(stored.get('aetherPlus:' + id).brandPresets.length, 8);
    await managePlus(client, manager, id, 'grant');
    assert.match(await usePlus(command('brand-list')), /daily-0.*New desk/);
});

test('Staff Briefing CSV is private, contains aggregate counts only, and does not fake missing data', async t => {
    const { stored, interaction, command, reads } = fixture(t);
    stored.set('moderation_cases_list_' + id, [
        { action: 'User Warned', createdAt: Date.now() - day, reason: '=Sensitive private note', moderatorId: manager },
        { action: 'Unknown with secret', createdAt: Date.now() - day, subject: 'person@example.invalid' },
        { action: 'Member Banned', createdAt: Date.now() - 40 * day },
    ]);
    const payload = command('briefing-export', { days: 30 });
    await plus.execute(payload);
    assert.equal(interaction.deferReply.mock.calls[0].arguments[0].flags, MessageFlags.Ephemeral);
    const result = interaction.editReply.mock.calls[0].arguments[0];
    assert.deepEqual(result.allowedMentions.parse, []);
    assert.equal(result.files[0].name, 'aether-staff-briefing-30d.csv');
    const csv = result.files[0].attachment.toString('utf8');
    assert.match(csv, /moderation,cases,2,available/);
    assert.match(csv, /moderation,warnings,1,available/);
    assert.match(csv, /moderation,bans,0,available/);
    assert.match(csv, /cad,active_calls_now,,no_saved_records/);
    assert.doesNotMatch(csv, /Sensitive|Unknown|person@|998899889988998899|112233445566778899|Private drive/);
    assert.deepEqual(reads, ['aetherPlus:' + id, 'moderation_cases_list_' + id, 'guild:' + id + ':cad:state']);
    assert.equal(interaction.channel.send.mock.callCount(), 0);
    stored.get('aetherPlus:' + id).active = false;
    await assert.rejects(usePlus(command('briefing-export')), /denied/);
    assert.equal(reads.length, 4);
});
