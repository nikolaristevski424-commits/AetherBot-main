import {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits as P,
    RoleSelectMenuBuilder, StringSelectMenuBuilder,
} from 'discord.js';
import { cadAccessRevision, isAssignableCadRole } from '../cad/cadService.js';

export const setupActions = Object.freeze(['role','audit','refresh','advanced','beginner','cad-dispatch','cad-commands','category','cancel']);
const categories = { music: 'Music', economy: 'Economy', fun: 'Fun' };
const cadKeys = {
    'cad-dispatch': ['dispatchRoleIds', 'CAD dispatch'],
    'cad-commands': ['commandRoleIds', 'ER:LC command access'],
};
const roleList = (ids, guild) => ids.length
    ? ids.map(id => guild.roles.cache.get(id) ? '<@&' + id + '>' : 'deleted role').join(', ')
    : 'None (server managers only)';

export function categoryDisabled(config, id) {
    const value = config.disabledCategories;
    return Array.isArray(value) ? value.includes(id) : !!value?.[id];
}

function assessRoles(guild, ids, previous, actor) {
    if (!ids.every(id => /^\d{17,20}$/.test(id) && isAssignableCadRole(guild,id))) {
        return 'Choose regular roles from this server, not @everyone or an integration role.';
    }
    const changing = [...ids.filter(id => !previous.includes(id)), ...previous.filter(id => !ids.includes(id))];
    if (actor.id !== guild.ownerId && changing.some(id => {
        const role = guild.roles.cache.get(id);
        const highest = actor.member?.roles?.highest;
        return role && (!highest || role.comparePositionTo(highest) >= 0);
    })) return 'Ask the server owner to change access for roles at or above your highest role.';
    return '';
}

export function stageAdvancedSetup(kind, component, config, cad) {
    if (Object.hasOwn(cadKeys, kind) && component.isRoleSelectMenu()) {
        if (!cad) return { feedback: 'CAD settings are unavailable. Refresh before changing access.' };
        const [key, label] = cadKeys[kind];
        const ids = [...new Set(component.values)];
        const previous = cad[key] ?? [];
        if (ids.length > 20) return { feedback: 'Choose up to 20 roles for this permission.' };
        const error = assessRoles(component.guild, ids, previous, { id: component.user.id, member: component.member });
        if (error) return { feedback: error };
        if (ids.length === previous.length && ids.every(id => previous.includes(id))) return { feedback: 'That role list is already saved.' };
        return { draft: { key, label, ids, previous, revision: cadAccessRevision(cad) } };
    }
    if (kind === 'category' && component.isStringSelectMenu() && component.values.length === 1) {
        const category = component.values[0];
        if (!Object.hasOwn(categories, category)) return { feedback: 'Choose one of the categories in this panel.' };
        const wasOff = categoryDisabled(config, category);
        return { draft: { category, label: categories[category], wasOff } };
    }
    return { feedback: 'This control is no longer available. Refresh the panel and try again.' };
}

export async function applyAdvancedSetup(draft, { component, config, cad, writeCad, writeCategory, client, guildId }) {
    if (draft.category) {
        if (categoryDisabled(config, draft.category) !== draft.wasOff) {
            return 'Someone already changed this category. Refresh and review it again.';
        }
        await writeCategory(client, guildId, draft.category, draft.wasOff);
        return draft.label + (draft.wasOff ? ' commands enabled. Individual restrictions still apply.' : ' commands disabled in this server.');
    }
    if (!cad || cadAccessRevision(cad) !== draft.revision) return 'CAD access changed. Review the current roles before trying again.';
    const error = assessRoles(component.guild, draft.ids, cad[draft.key] ?? [], { id: component.user.id, member: component.member });
    if (error) return error;
    try {
        await writeCad(guildId, { [draft.key]: draft.ids }, draft.revision);
        return draft.label + ' roles saved.';
    } catch (error) {
        if (error?.code === 'CAD_ACCESS_CONFLICT') return 'CAD access changed before saving. Review the current roles and try again.';
        throw error;
    }
}

export function advancedSetupPanel(interaction, config, cad, draft, prefix, expired) {
    const guild = interaction.guild;
    const me = guild.members.me;
    const permissions = [[P.ManageRoles,'Manage Roles'],[P.ModerateMembers,'Timeout Members'],[P.ManageMessages,'Manage Messages']]
        .map(([permission,label]) => (me?.permissions?.has(permission) ? '✓ ' : '○ ') + label).join(' · ');
    const fields = [
        { name: 'Bot permissions in Discord', value: permissions + '\nChange Discord permissions in Server Settings. Aether does not edit server roles here.' },
        { name: 'Server command categories', value: Object.entries(categories).map(([id,label]) =>
            label + (categoryDisabled(config,id) ? ': off' : ': on')).join(' · ')
            + '\nUse `/commands dashboard` for individual commands and other categories.' },
        { name: 'CAD dispatch roles', value: cad ? roleList(cad.dispatchRoleIds ?? [], guild) : 'Unable to read CAD settings' },
        { name: 'ER:LC command roles', value: cad ? roleList(cad.commandRoleIds ?? [], guild) : 'Unable to read CAD settings' },
    ];
    if (draft) fields.push({ name: 'Review before saving', value: draft.category
        ? (draft.wasOff ? 'Enable ' : 'Disable ') + draft.label + ' commands in this server.'
        : '**' + draft.label + '**\nCurrent: ' + roleList(draft.previous,guild) + '\nNew: ' + roleList(draft.ids,guild) });
    if (expired) return { fields, components: [] };
    const components = cad ? Object.entries(cadKeys).map(([action,[key,label]]) => {
        const selector = new RoleSelectMenuBuilder().setCustomId(prefix + action).setMinValues(0).setMaxValues(20)
            .setPlaceholder(label + ' roles · selection replaces the list');
        const selected = (cad[key] ?? []).filter(id => isAssignableCadRole(guild,id)).slice(0,20);
        if (selected.length) selector.setDefaultRoles(selected);
        return new ActionRowBuilder().addComponents(selector);
    }) : [];
    components.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
        .setCustomId(prefix + 'category').setPlaceholder('Choose a command category to review')
        .addOptions(Object.entries(categories).map(([id,label]) => ({ label, value:id,
            description: categoryDisabled(config,id) ? 'Review enabling this category' : 'Review disabling this category' })))));
    if (draft) components.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(prefix + 'apply-' + draft.serial).setStyle(ButtonStyle.Primary).setLabel('Confirm change'),
        new ButtonBuilder().setCustomId(prefix + 'cancel').setStyle(ButtonStyle.Secondary).setLabel('Cancel')));
    components.push(new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(prefix + 'beginner').setStyle(ButtonStyle.Secondary).setLabel('Beginner setup'),
        new ButtonBuilder().setCustomId(prefix + 'refresh').setStyle(ButtonStyle.Secondary).setLabel('Refresh checks')));
    return { fields, components };
}
