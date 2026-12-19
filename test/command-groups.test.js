import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { commandGroups, currentCommand, previousCommand, resolveGroupedPrefix } from '../src/config/commands/commandGroups.js';
import { resolveCommandAlias } from '../src/config/commands/commandAliases.js';
import { getPrefixRestriction } from '../src/config/commands/prefixRestrictions.js';
import { isCommandEnabledInConfig, getCommandAccessSnapshot } from '../src/services/commandAccessService.js';
import { loadCommands, registerCommands } from '../src/handlers/loaders/commandLoader.js';
import { directory } from '../scripts/command-directory.js';
import { findActions, usageCard } from '../src/services/commandGuide.js';
import { asPanel } from '../src/utils/panels.js';
import { createInitialHelpMenu } from '../src/commands/Core/help.js';
import { createAllCommandsMenu } from '../src/handlers/help/helpSelectMenus.js';

const client = { user: { username: 'Aether' } };
await loadCommands(client);

test('every public action has a working help card and search follows access settings', () => {
    const actions = findActions(client, '');
    assert.equal(actions.length, directory(client.commands).flatMap(group => group.actions).length);
    assert.ok(actions.every(a => !a.path.startsWith('developers')));
    for (const action of actions) {
        const card = usageCard(action);
        assert.equal(card.toJSON().title, '/' + action.path);
        assert.ok(asPanel({ embeds: [card] }).components?.length, action.path);
    }
    assert.equal(findActions(client, '/botinfo')[0].path, 'aether info');
    assert.equal(findActions(client, 'wallet pay', { disabledCommands: ['pay'] }).length, 0);
    assert.equal(findActions(client, 'cad map')[0].path, 'cad map');
    assert.ok(!findActions(client, 'ban', {}, { has: () => false }).some(item => item.path === 'ban'));
});

test('registration keeps all groups and the original option contracts and permissions', async () => {
    let payload;
    const fake = { ...client, rest: { put: async (_, { body }) => { payload = body; } } };
    await registerCommands(fake, { clientId: '123' });
    assert.equal(payload.length, client.commands.size);
    assert.equal(payload.length, 80);
    assert.equal(payload.find(cmd => cmd.name === 'setup').default_member_permissions, '32');
    assert.ok(client.commands.has('ping'));
    assert.ok(!client.commands.has('uptime'));
    assert.deepEqual([...client.commands.get('aether').actions.keys()], ['info','stats','support','credits']);
    assert.equal(getPrefixRestriction(client.commands.get('plus'), []).blocked, true);
    for (const [group, , mapping] of commandGroups) {
        const json = payload.find(command => command.name === group);
        for (const [action, original] of Object.entries(mapping)) {
            assert.ok(!client.commands.has(original));
            const handler = client.commands.get(group).actions.get(action);
            const child = json.options.find(option => option.name === action);
            assert.deepEqual(child.options, handler.data.toJSON().options);
            assert.equal(json.default_member_permissions, handler.data.toJSON().default_member_permissions);
            assert.equal(currentCommand(original), group + ' ' + action);
            assert.equal(previousCommand(group + ' ' + action), original);
        }
    }
    assert.equal(payload.find(cmd => cmd.name === 'giveaway').default_member_permissions, '32');
    for (const name of ['911','cad','erlc','play','antiraid-setup','antinuke-setup']) assert.ok(client.commands.has(name));
});

test('old shortcuts and new prefix paths reach the same handler without dropping slash-only restrictions', () => {
    const route = (name, args) => resolveGroupedPrefix(client.commands, resolveCommandAlias(name), args);
    assert.deepEqual(route('dep', ['25']), route('wallet', ['deposit', '25']));
    assert.equal(route('money', []).accessKey, 'wallet balance');
    assert.equal(route('gstart', []).accessKey, 'giveaway create');
    assert.equal(route('market', ['browse']).command.slashOnly, true);
    assert.equal(getPrefixRestriction(route('shop', []).command, []).blocked, true);
    assert.equal(typeof route('ping', []).command.prefixExecute, 'function');
    assert.equal(route('wallet', ['unknown']).command, undefined);
});

test('guild restrictions survive renames and cover both prefix and slash commands', () => {
    for (const config of [
        { disabledCommands: ['pay'] }, { disabledCommands: { 'wallet pay': true } },
        { disabledCommands: { wallet: true } }, { disabledCategories: { economy: true } },
    ]) {
        for (const path of ['pay','wallet pay']) assert.equal(isCommandEnabledInConfig(config, path, 'Economy'), false);
        assert.ok(getCommandAccessSnapshot(client, config).categories.find(c => c.key === 'economy').disabledCommandNames.includes('wallet pay'));
    }
    assert.equal(isCommandEnabledInConfig({ disabledCommands: ['pay'] }, 'wallet balance', 'Economy'), true);
});

test('each slash action delegates to its own handler with the original interaction and config', async t => {
    for (const command of client.commands.values()) {
        for (const [name, child] of command.actions || []) {
            const interaction = { options: { getSubcommand: () => name } };
            const config = {};
            const spy = t.mock.method(child, 'execute', () => name);
            assert.equal(await command.execute(interaction, config, client), name);
            assert.deepEqual(spy.mock.calls[0].arguments, [interaction, config, client]);
        }
    }
});

test('help and public directory use the registered names and omit developer commands', async () => {
    const start = await createInitialHelpMenu(client);
    assert.match(JSON.stringify(start), /wallet balance/);
    const publicCommands = directory(client.commands);
    const file = new URL('../website/assets/commands.json', import.meta.url);
    if (existsSync(new URL('../website/index.html', import.meta.url))) {
        assert.deepEqual(JSON.parse(readFileSync(file)), JSON.parse(JSON.stringify(publicCommands)), 'Run npm run commands:build');
    }
    const actions = publicCommands.flatMap(cmd => cmd.actions);
    const pages = [];
    for (let page = 1; page <= Math.ceil(actions.length / 30); page++) {
        const menu = await createAllCommandsMenu(page, client);
        pages.push(...menu.embeds[0].toJSON().fields.map(field => field.value));
    }
    const text = pages.join('\n');
    assert.doesNotMatch(text, /\/developers\b|\/gcreate\b/);
    for (const { path } of actions) assert.ok(text.includes('/' + path + '`'), path);
});
