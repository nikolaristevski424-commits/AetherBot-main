import { setTimeout as wait } from 'node:timers/promises';
import { AuditLogEvent, ButtonStyle, ChannelType, ComponentType, MessageFlags, PermissionFlagsBits as P, SnowflakeUtil } from 'discord.js';
import { db } from '../utils/database.js';
import { Mutex } from '../utils/mutex.js';

const buttonId = 'aether_install_welcome_dm';
const auditWindow = 120_000;
const dmWindow = 24 * 60 * 60 * 1000;
const noMentions = { parse: [], repliedUser: false };
const installKey = guildId => `guild:${guildId}:install-welcome`;
const welcome = [
    '**Thanks for adding Aether!**',
    'Start with `/setup` and choose **Beginner**. It checks permissions and walks you through connecting your first tools.',
    'Aether can help with moderation, tickets and activity logs. If you run an ER:LC community, you can also set up server tools and roleplay dispatch.',
    'Use `/help` to browse commands or `/aether support` if setup gets stuck.',
].join('\n\n');

function writablePublic(channel, guild) {
    const me = guild.members.me;
    const everyone = guild.roles.everyone;
    const restricted = /(?:^|[^a-z])(staff|mod|mods|moderator|moderation|admin|admins|administration|owner|owners|private|internal|team|tickets?|logs?|audit|nsfw|rules|announcements?|read-?me)(?:$|[^a-z])/i;
    return channel?.type === ChannelType.GuildText && channel.guildId === guild.id &&
        !channel.nsfw && !channel.parent?.nsfw && !restricted.test(channel.name ?? '') &&
        !restricted.test(channel.parent?.name ?? '') && typeof channel.send === 'function' &&
        everyone && me && channel.permissionsFor(everyone)?.has(P.ViewChannel) &&
        channel.permissionsFor(me)?.has([P.ViewChannel, P.SendMessages]);
}
function welcomeChannel(guild) {
    if (writablePublic(guild.systemChannel, guild)) return guild.systemChannel;
    const channels = [...guild.channels.cache.values()].filter(channel => writablePublic(channel, guild));
    return channels.find(channel => /^(general|welcome|chat)([-_ ].*)?$/i.test(channel.name)) ?? channels[0];
}

async function confirmedInstaller(guild, botId, joinedAt, delay, { recheck = false } = {}) {
    if (!guild.members.me?.permissions?.has(P.ViewAuditLog)) return null;
    for (const ms of recheck ? [0] : [0, 500, 1200]) {
        if (ms) await delay(ms);
        let audit;
        try {
            audit = await guild.fetchAuditLogs({ type: AuditLogEvent.BotAdd, limit: 8,
                ...(recheck ? { before: SnowflakeUtil.generate({ timestamp: joinedAt + 15_001 }).toString() } : {}) });
        }
        catch { return null; }
        const entry = audit.entries.find(item =>
            (item.targetId ?? item.target?.id) === botId &&
            item.executor?.bot === false && typeof item.executor.id === 'string' &&
            Number.isFinite(item.createdTimestamp) && Math.abs(item.createdTimestamp - joinedAt) <= 15_000 &&
            Math.abs(Date.now() - item.createdTimestamp) <= (recheck ? dmWindow + 15_000 : auditWindow));
        if (entry) return entry.executor.id;
    }
    return null;
}

export async function announceInstallation(guild, client, { delay = wait } = {}) {
    const key = installKey(guild.id);
    if (!db.isAvailable()) return;
    return Mutex.runExclusive(key, async () => {
        const joinedAt = guild.members.me?.joinedTimestamp ?? guild.joinedTimestamp;
        if (!Number.isFinite(joinedAt) || Math.abs(Date.now() - joinedAt) > auditWindow) return;
        const channel = welcomeChannel(guild);
        if (!channel) return;
        const prior = await db.get(key, null, { throwOnError: true });
        if (prior?.joinedAt === joinedAt) return;
        const installerId = await confirmedInstaller(guild, client.user.id, joinedAt, delay);
        // Keep only replay protection, never the installer's identity.
        if (await db.setDurably(key, { joinedAt, hasInstaller: Boolean(installerId), consumed: false }) !== true) return;
        await channel.send({ content: welcome + (installerId ? '\n\nThe installer can request a private copy using the button below.' : ''),
            allowedMentions: noMentions,
            ...(installerId ? { components: [{ type: ComponentType.ActionRow, components: [{ type: ComponentType.Button,
                style: ButtonStyle.Secondary, custom_id: buttonId + ':' + joinedAt, label: 'DM me the setup guide' }] }] } : {}),
        });
    });
}

export function isInstallWelcomeButton(customId) {
    return typeof customId === 'string' && customId.startsWith(buttonId + ':');
}
export async function sendOptedInWelcome(interaction) {
    const reply = { flags: MessageFlags.Ephemeral, allowedMentions: noMentions };
    if (!interaction.guildId || !interaction.guild || interaction.message?.author?.id !== interaction.client.user.id) {
        return interaction.reply({ ...reply, content: 'This installation guide is unavailable.' });
    }
    await interaction.deferReply(reply);
    const key = installKey(interaction.guildId);
    let result = 'This guide is only available to the verified installer for 24 hours. You can still use /setup here.';
    try {
        if (db.isAvailable()) result = await Mutex.runExclusive(key, async () => {
            const record = await db.get(key, null, { throwOnError: true });
            if (!record?.hasInstaller || interaction.customId !== buttonId + ':' + record.joinedAt ||
                !Number.isFinite(record.joinedAt) || Date.now() >= record.joinedAt + dmWindow) return result;
            const installerId = await confirmedInstaller(interaction.guild, interaction.client.user.id, record.joinedAt, wait, { recheck: true });
            if (interaction.user.id !== installerId) return result;
            if (record.consumed) return 'You already requested this setup guide. You can also use /setup here.';
            if (await db.setDurably(key, { ...record, consumed: true }) !== true) return 'Could not prepare the guide. Use /setup here instead.';
            try {
                await interaction.user.send({ content: welcome, allowedMentions: noMentions });
                return 'I sent your setup guide by DM.';
            } catch {
                return 'I couldn’t open your DMs. Use /setup here instead.';
            }
        });
    } catch { result = 'Could not prepare the guide. Use /setup here instead.'; }
    return interaction.editReply({ content: result, allowedMentions: noMentions });
}
