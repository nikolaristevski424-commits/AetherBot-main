// securityActionsService.js
//
// Executes the configured response once a protection threshold is breached,
// and handles alerting. Kept separate from detection (the event listeners)
// and config (securityConfigService) so each piece is independently
// testable — this file only knows "given a target and an action, do it and
// report what happened," nothing about *when* to call it.

import { elevatedPermissions } from './auditCategories.js';
import { logger } from '../../utils/logger.js';
import { createEmbed } from '../../utils/embeds.js';
import { asPanel } from '../../utils/panels.js';
import { logSecurityEvent } from './securityConfigService.js';
import { PermissionFlagsBits as P } from 'discord.js';

export function safeQuarantineRole(role, guildId) {
    return Boolean(role?.editable && !role.managed && role.id !== guildId && role.guild?.id === guildId &&
        typeof role.permissions?.bitfield === 'bigint' &&
        !(role.permissions.bitfield & (elevatedPermissions | P.ModerateMembers | P.MentionEveryone | P.ManageMessages)));
}

/**
 * Anti-raid actions target a newly-joined member suspected of being part of
 * a raid.
 */
export async function applyRaidAction(member, action, reason, quarantineRoleId) {
    try {
        switch (action) {
            case 'alert':
                return { applied: true, action: 'alert' };
            case 'timeout':
                await member.timeout(10 * 60 * 1000, reason); // 10 minutes — long enough for staff to react
                return { applied: true, action: 'timeout' };
            case 'kick':
                await member.kick(reason);
                return { applied: true, action: 'kick' };
            case 'ban':
                await member.ban({ reason });
                return { applied: true, action: 'ban' };
            case 'quarantine':
                if (!quarantineRoleId) {
                    return { applied: false, action: 'quarantine', error: 'No quarantine role configured.' };
                }
                const role = member.guild.roles.cache.get(quarantineRoleId);
                if (!member.manageable || !safeQuarantineRole(role, member.guild.id)) {
                    return { applied: false, action, error: 'Check role hierarchy and remove elevated permissions from the quarantine role.' };
                }
                const retained = member.roles.cache.filter(item => item.id !== member.guild.id && !item.editable);
                await member.roles.set([...retained.keys(), quarantineRoleId], reason);
                return { applied: true, action: 'quarantine' };
            default:
                return { applied: false, action, error: `Unknown action: ${action}` };
        }
    } catch (error) {
        logger.warn(`[security] Failed to apply raid action "${action}" to ${member.id}: ${error.message}`);
        return { applied: false, action, error: error.message };
    }
}

/**
 * Anti-nuke actions target the member who triggered a destructive-action
 * threshold. `strip_roles` is the "soft" option — it neutralizes their
 * permissions without removing them from the server, useful when the
 * account might just be compromised rather than malicious.
 */
export async function applyNukeAction(member, action, reason) {
    try {
        switch (action) {
            case 'alert':
                return { applied: true, action: 'alert' };
            case 'strip_roles': {
                const removable = member.roles.cache.filter((r) => r.id !== member.guild.id && r.editable && Boolean(r.permissions.bitfield & elevatedPermissions));
                if (!member.manageable || !removable.size) return { applied: false, action, error: 'No elevated roles can be removed by Aether.' };
                await member.roles.remove(removable, reason);
                const current = await member.guild.members.fetch({ user: member.id, force: true }).catch(() => null);
                if (!current || (current.permissions.bitfield & elevatedPermissions)) {
                    return { applied: false, action, rolesRemoved: removable.size, error: 'Could not verify removal of all elevated permissions.' };
                }
                return { applied: true, action, rolesRemoved: removable.size };
            }
            case 'kick':
                await member.kick(reason);
                return { applied: true, action: 'kick' };
            case 'ban':
                await member.ban({ reason, deleteMessageSeconds: 0 });
                return { applied: true, action: 'ban' };
            default:
                return { applied: false, action, error: `Unknown action: ${action}` };
        }
    } catch (error) {
        // Most common cause: the bot's role sits below the executor's in
        // the hierarchy, so Discord refuses the action outright. Still
        // worth surfacing — staff need to know the auto-response failed.
        logger.warn(`[security] Failed to apply nuke action "${action}" to ${member.id}: ${error.message}`);
        return { applied: false, action, error: error.message };
    }
}

export async function alertStaff(guild, alertChannelId, { title, description, fields }) {
    if (!alertChannelId) return false;
    const channel = await guild.channels.fetch(alertChannelId).catch(() => null);
    if (!channel?.isTextBased()) return false;

    const embed = createEmbed({ title, description, color: 'error', fields: fields || [] });
    try {
        await channel.send(asPanel({ embeds: [embed], allowedMentions: { parse: [] } }));
        return true;
    } catch (error) {
        logger.warn(`[security] Failed to send alert to channel ${alertChannelId}: ${error.message}`);
        return false;
    }
}

const alertTimes = new Map();

export async function recordAndAlert(guild, { category, executorId, targetId, count, threshold, actionResult, alertChannelId }) {
    await logSecurityEvent(guild.id, { category, executorId, targetId, count, threshold, action: actionResult.action, applied: actionResult.applied });

    if (!alertChannelId) return;
    const now = Date.now();
    const key = `${guild.id}:${category}:${actionResult.applied}`;
    if ((alertTimes.get(key) || 0) > now) return;
    for (const [id, expires] of alertTimes) if (expires <= now) alertTimes.delete(id);
    alertTimes.set(key, now + 15_000);
    await alertStaff(guild, alertChannelId, {
        title: `🚨 Security: ${category}`,
        description: [
            executorId ? `**Executor:** <@${executorId}>` : null,
            targetId ? `**Target:** <@${targetId}>` : null,
            `**Count:** ${count} (threshold: ${threshold})`,
            `**Action:** ${actionResult.action}${actionResult.applied ? '' : ` (FAILED: ${actionResult.error})`}`,
        ].filter(Boolean).join('\n'),
    });
}
