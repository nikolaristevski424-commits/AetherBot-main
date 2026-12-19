import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessageFlags, PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import plus from '../src/commands/Core/plus.js';
import { usePlus } from '../src/services/aetherPlus.js';
import { db } from '../src/utils/database.js';

const id = '121212121212121212';
const other = '252525252525252525';
const day = 86_400_000;

function mockInteraction(t, { days = null, granted = true, manager = true, read = () => null } = {}) {
    const keys = [];
    const at = Date.now();
    t.mock.method(db, 'get', async (key, fallback, options) => {
        keys.push(key);
        assert.equal(options?.throwOnError, true);
        if (key === 'aetherPlus:' + id) return { active: granted, history: [] };
        return read(key, at);
    });
    const interaction = {
        id: 'briefing-interaction',
        guild: { id, name: 'Test guild', available: true },
        user: { id: other },
        memberPermissions: new PermissionsBitField(manager ? PermissionFlagsBits.ManageGuild : 0n),
        options: {
            getSubcommand: () => 'briefing',
            getInteger: name => { assert.equal(name, 'days'); return days; },
        },
        deferReply: t.mock.fn(async () => { interaction.deferred = true; }),
        editReply: t.mock.fn(async () => { }),
        channel: { send: t.mock.fn(async () => { assert.fail('Briefing must not post in a channel'); }) },
    };
    return { interaction, keys };
}

test('Plus Staff Briefing is private, guild-scoped, bounded to real saved records and defaulted to seven days', async t => {
    const command = plus.data.toJSON().options.find(option => option.name === 'briefing');
    assert.deepEqual(command.options[0].choices.map(choice => choice.value), [7, 30]);
    const { interaction, keys } = mockInteraction(t, { read: (key, at) => {
        if (key === 'moderation_cases_list_' + id) return [
            { action: 'User Warned', createdAt: new Date(at - 3 * day).toISOString(), reason: 'Private evidence', moderatorId: other },
            { action: 'Member Banned', createdAt: at - day },
            { action: 'Unknown internal note', createdAt: at - 2 * day },
            { action: 'Member Kicked', createdAt: at - 8 * day },
            { action: 'User Warned', createdAt: at + day },
            { action: 'User Warned', createdAt: 'not a date' },
        ];
        if (key === 'guild:' + id + ':cad:state') return { calls: [
            { title: 'Private dispatch title', status: 'open', priority: 'urgent', createdAt: at - day },
            { status: 'assigned', priority: 'normal', createdAt: at - 8 * day },
            { status: 'closed', createdAt: at - 8 * day, closedAt: at - day },
            { status: 'closed', createdAt: at - 10 * day, closedAt: at - 8 * day },
        ] };
        assert.fail('Unexpected lookup: ' + key);
    } });
    await plus.execute(interaction);
    assert.deepEqual(keys, ['aetherPlus:' + id, 'moderation_cases_list_' + id, 'guild:' + id + ':cad:state']);
    assert.equal(interaction.deferReply.mock.calls[0].arguments[0].flags, MessageFlags.Ephemeral);
    const payload = interaction.editReply.mock.calls[0].arguments[0];
    assert.deepEqual(payload.allowedMentions.parse, []);
    const serialized = JSON.stringify(payload);
    assert.match(serialized, /Last 7 days/);
    assert.match(serialized, /3 recorded cases/);
    assert.match(serialized, /Warnings: 1.*Timeouts: 0.*Kicks: 0.*Bans: 1.*Other: 1/);
    assert.match(serialized, /1 recorded calls created.*1 currently closed/);
    assert.match(serialized, /2 open\/assigned.*1 urgent/);
    assert.doesNotMatch(serialized, /Private evidence|Private dispatch title|Unknown internal note|252525252525252525/);
    assert.equal(interaction.channel.send.mock.callCount(), 0);
});

test('Plus Staff Briefing distinguishes unavailable and absent data, with a 30-day choice', async t => {
    const { interaction } = mockInteraction(t, { days: 30, read: key => {
        if (key.startsWith('moderation_cases')) throw new Error('Storage unavailable');
        return null;
    } });
    const result = await usePlus(interaction);
    assert.match(result, /Last 30 days/);
    assert.match(result, /moderation:\*\* Records unavailable/);
    assert.match(result, /dispatch:\*\* No saved dispatch records/);
    assert.doesNotMatch(result, /0 recorded cases/);
});

test('Plus Staff Briefing never reads team records without active access and Manage Server', async t => {
    await t.test('inactive Plus', async inner => {
        const { interaction, keys } = mockInteraction(inner, { granted: false });
        await assert.rejects(usePlus(interaction), /denied/);
        assert.deepEqual(keys, ['aetherPlus:' + id]);
    });
    await t.test('missing Manage Server', async inner => {
        const { interaction, keys } = mockInteraction(inner, { manager: false });
        await assert.rejects(usePlus(interaction), /denied/);
        assert.deepEqual(keys, ['aetherPlus:' + id]);
    });
});
