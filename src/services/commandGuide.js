import { PermissionsBitField } from 'discord.js';
import { previousCommand } from '../config/commands/commandGroups.js';
import { isCommandEnabledInConfig } from './commandAccessService.js';
import { createEmbed } from '../utils/embeds.js';

const cache = new WeakMap();
const types = { 3: 'Text', 4: 'Whole number', 5: 'On or off', 6: 'Member', 7: 'Channel', 8: 'Role', 9: 'Member or role', 10: 'Number', 11: 'File' };
export function publicActions(command) {
    if (!command?.data || command.category === 'Developer') return [];
    if (cache.has(command.data)) return cache.get(command.data);
    const root = command.data.toJSON();
    const actions = [];
    function visit(node, path) {
        const children = node.options?.filter(o => o.type === 1 || o.type === 2);
        if (children?.length) {
            for (const child of children) visit(child, path + ' ' + child.name);
            return;
        }
        const alias = previousCommand(path);
        const params = (node.options || []).map(o => ({
            name: o.name, required: Boolean(o.required), type: types[o.type] || 'Value',
            detail: o.description, choices: o.choices?.map(c => c.name),
            min: o.min_value, max: o.max_value,
        }));
        actions.push({ path, alias: alias === 'slut' ? undefined : alias, description: node.description, params,
            args: params.map(o => o.required ? '<' + o.name + '>' : '[' + o.name + ']'),
            category: command.category, permissions: root.default_member_permissions || null });
    }
    visit(root, root.name);
    cache.set(command.data, actions);
    return actions;
}

export function findActions(client, query, config = {}, memberPermissions) {
    const term = String(query ?? '').trim().toLowerCase().replace(/^\//, '').slice(0, 100);
    const words = term.split(/\s+/);
    const results = [];
    for (const cmd of client.commands.values()) {
        for (const item of publicActions(cmd)) {
            if (!isCommandEnabledInConfig(config || {}, item.path, item.category)) continue;
            if (item.permissions && memberPermissions && !memberPermissions.has(BigInt(item.permissions))) continue;
            const haystack = [item.path, item.alias, item.description, item.category, ...item.args].join(' ').toLowerCase();
            if (!words.every(word => haystack.includes(word))) continue;
            results.push(item);
        }
    }
    const rank = item => item.path === term ? 0 : item.alias === term ? 1 : item.path.startsWith(term) ? 2 : 3;
    return results.sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
}

export function usageCard(item) {
    const fields = [];
    const usage = ['/' + item.path, ...item.args].join(' ');
    fields.push({ name: 'Usage', value: '\u0060' + usage + '\u0060' });
    const lines = item.params.map(p => {
        const choices = p.choices?.length ? ' · ' + p.choices.join(', ').slice(0, 100) : '';
        const range = p.min != null || p.max != null ? ' · ' + (p.min ?? '…') + ' to ' + (p.max ?? '…') : '';
        return '**' + p.name + '** · ' + p.type + (p.required ? ' · Required' : ' · Optional') + range + '\n' + p.detail + choices;
    });
    // Split on option boundaries, keeping long schemas inside Discord's field limits.
    let buffer = '';
    for (const line of lines) {
        if (buffer.length + line.length + 2 > 1000) {
            fields.push({ name: 'Options', value: buffer });
            buffer = '';
        }
        buffer += (buffer ? '\n\n' : '') + line;
    }
    if (buffer) fields.push({ name: 'Options', value: buffer });
    if (item.permissions) {
        const names = new PermissionsBitField(BigInt(item.permissions)).toArray().map(s => s.replace(/([a-z])([A-Z])/g, '$1 $2'));
        fields.push({ name: 'Default Discord permissions', value: names.join(', ') || 'Server administrator' });
    }
    if (item.alias) fields.push({ name: 'Previously', value: '/' + item.alias });
    return createEmbed({ title: '/' + item.path, description: item.description, fields, timestamp: false });
}
