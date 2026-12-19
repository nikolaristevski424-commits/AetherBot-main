import {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelSelectMenuBuilder, ChannelType,
    MessageFlags, PermissionFlagsBits as P, RoleSelectMenuBuilder, SlashCommandBuilder,
} from 'discord.js';
import { getGuildConfig } from '../../services/config/guildConfig.js';
import ConfigService from '../../services/config/configService.js';
import { setLogChannel } from '../../services/loggingService.js';
import { InteractionHelper } from '../../utils/interactionHelper.js';
import { createEmbed } from '../../utils/embeds.js';
import { Mutex } from '../../utils/mutex.js';
import { enableCategory, disableCategory, isCommandEnabledInConfig } from '../../services/commandAccessService.js';
import { getCadGuildConfig, setCadGuildConfig } from '../../services/cad/cadService.js';
import { advancedSetupPanel, applyAdvancedSetup, setupActions, stageAdvancedSetup } from '../../services/config/advancedSetup.js';

const noMentions = { parse: [] };
const auditPermissions = [P.ViewChannel, P.SendMessages, P.EmbedLinks];


function roleProblem(guild, role, actor) {
    if (!role || role.guild?.id !== guild.id || role.id === guild.id || role.managed) {
        return 'Choose an ordinary staff role, not @everyone or an integration role.';
    }
    const botTop = guild.members.me?.roles.highest;
    if (!botTop || role.comparePositionTo(botTop) >= 0) {
        return 'Move the Aether role above that staff role, then choose it again.';
    }
    if (actor && actor.id !== guild.ownerId) {
        const actorTop = actor.member?.roles?.highest;
        if (!actorTop || role.comparePositionTo(actorTop) >= 0) {
            return 'Choose a staff role below your highest role, or ask the server owner to set it.';
        }
    }
    return '';
}

function auditProblem(guild, channel, viewer = null) {
    if (!channel || channel.guildId !== guild.id || channel.type !== ChannelType.GuildText) {
        return 'Choose a text channel in this server.';
    }
    if (!guild.members.me || !channel.permissionsFor(guild.members.me)?.has(auditPermissions)) {
        return 'Aether needs View Channel, Send Messages, and Embed Links in that channel.';
    }
    const everyone = channel.permissionsFor(guild.roles.everyone);
    if (!everyone || everyone.has(P.ViewChannel)) {
        return 'Choose a staff-only text channel that @everyone cannot see.';
    }
    if (viewer && !channel.permissionsFor(viewer)?.has(P.ViewChannel)) {
        return 'Choose a staff channel you can view.';
    }
    return '';
}

export function setupSnapshot(config, guild) {
    const roleId = config.modRole;
    const role = roleId ? guild.roles.cache.get(roleId) : null;
    const auditId = config.logging?.channels?.audit;
    const channel = auditId ? guild.channels.cache.get(auditId) : null;
    return {
        moderator: !roleId ? 'Not set' : role
            ? roleProblem(guild, role) || '<@&' + roleId + '>'
            : 'Configured role no longer exists',
        audit: !auditId ? 'Not set' : !channel
            ? 'Configured channel no longer exists'
            : auditProblem(guild, channel) || (config.logging.enabled ? '<#' + auditId + '>' : 'Logging is off'),
    };
}

function render(interaction, config, view, feedback = '', expired = false) {
    if (view.mode === 'advanced') {
        const panel = advancedSetupPanel(interaction, config, view.cad, view.draft, 'aether-quick-setup:' + interaction.id + ':', expired);
        return {
            embeds: [createEmbed({
                title: 'Aether · Advanced setup',
                description: 'Review Aether’s permissions, choose who can use CAD, and manage common command categories. Nothing changes until you confirm.',
                fields: [...panel.fields, ...(feedback ? [{ name: 'Latest update', value: feedback }] : [])],
                footer: expired ? 'Panel expired. Run /setup again to make changes.' : 'Private to you · expires after 10 minutes',
            })],
            components: panel.components, allowedMentions: noMentions,
        };
    }
    const state = setupSnapshot(config, interaction.guild);
    const prefix = 'aether-quick-setup:' + interaction.id + ':';
    const icon = mark => mark.startsWith('<') ? '✓' : '○';
    const embed = createEmbed({
        title: 'Aether · Beginner setup',
        description: 'Start with a trusted moderator role and a private audit channel. You can set either now and come back for the other. Selections save right away. No DMs or automatic role changes.',
        fields: [
            { name: '1 · ' + icon(state.moderator) + ' Moderator role', value: state.moderator + '\nChoose staff you trust with Aether moderation commands.' },
            { name: '2 · ' + icon(state.audit) + ' Audit log', value: state.audit + '\nChoose a staff-only channel for audit messages.' },
            { name: 'Set up only what you use', value: 'Welcome messages: `/welcome setup`\nSupport tickets: `/ticket setup`\nRoleplay dispatch: `/cad setup`\nFor access rules, open Advanced setup below.' },
            ...(feedback ? [{ name: 'Latest update', value: feedback }] : []),
        ],
        footer: expired ? 'This panel expired. Run /setup again to make changes.' : 'Private to you · expires after 10 minutes',
    });
    const components = expired ? [] : [
        new ActionRowBuilder().addComponents(new RoleSelectMenuBuilder().setCustomId(prefix + 'role').setPlaceholder('1 · Save the moderator role')),
        new ActionRowBuilder().addComponents(new ChannelSelectMenuBuilder().setCustomId(prefix + 'audit').setChannelTypes(ChannelType.GuildText).setPlaceholder('2 · Set a private audit channel and enable logging')),
        new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(prefix + 'advanced').setStyle(ButtonStyle.Primary).setLabel('Advanced setup'),
            new ButtonBuilder().setCustomId(prefix + 'refresh').setStyle(ButtonStyle.Secondary).setLabel('Refresh checks'),
            new ButtonBuilder().setStyle(ButtonStyle.Link).setURL('https://aetherbot-hq.vercel.app/docs/').setLabel('Setup guide'),
        ),
    ];
    return { embeds: [embed], components, allowedMentions: noMentions };
}

export function makeSetupCommand({
    read = getGuildConfig,
    setRole = (client, guildId, roleId, userId) => ConfigService.updateSetting(client, guildId, 'modRole', roleId, userId),
    setAudit = (client, guildId, channelId) => setLogChannel(client, guildId, 'audit', channelId),
    readCad = guildId => getCadGuildConfig(guildId, { strict: true }),
    writeCad = setCadGuildConfig,
    writeCategory = (client, guildId, category, enable) => enable
        ? enableCategory(client, guildId, category) : disableCategory(client, guildId, category),
} = {}) {
    return {
        slashOnly: true,
        data: new SlashCommandBuilder().setName('setup').setDescription('Choose Beginner or Advanced setup for this server')
            .setContexts(0).setDefaultMemberPermissions(P.ManageGuild)
            .addStringOption(o => o.setName('mode').setDescription('Beginner setup (default) or advanced permission controls')
                .addChoices({ name: 'Beginner', value: 'beginner' }, { name: 'Advanced permissions', value: 'advanced' })),
        async execute(interaction) {
            if (!interaction.guild || !interaction.memberPermissions?.has(P.ManageGuild)) {
                return InteractionHelper.safeReply(interaction, { content: 'Run this in a server with Manage Server permission.', flags: MessageFlags.Ephemeral });
            }
            if (!await InteractionHelper.safeDefer(interaction, { flags: MessageFlags.Ephemeral })) return;
            const { client, guild, guildId } = interaction;
            const prefix = 'aether-quick-setup:' + interaction.id + ':';
            let current = await read(client, guildId);
            const view = { mode: interaction.options?.getString('mode') === 'advanced' ? 'advanced' : 'beginner', cad: null, draft: null };
            let ended = false, serial = 0;
            const reloadCad = async () => { view.cad = await Promise.resolve().then(() => readCad(guildId)).catch(() => null); };
            if (view.mode === 'advanced') await reloadCad();
            await InteractionHelper.safeEditReply(interaction, render(interaction, current, view));
            const message = await interaction.fetchReply().catch(() => null);
            if (!message) return;
            const collector = message.createMessageComponentCollector({
                time: 600_000,
                filter: component => component.guildId === guildId && component.customId.startsWith(prefix) &&
                    (setupActions.includes(component.customId.slice(prefix.length)) || /^apply-\d+$/.test(component.customId.slice(prefix.length))),
            });
            collector.on('collect', async component => {
                if (component.user.id !== interaction.user.id || !component.memberPermissions?.has(P.ManageGuild)) {
                    await component.reply({ content: 'This setup panel is private to the server manager who opened it.', flags: MessageFlags.Ephemeral }).catch(() => {});
                    return;
                }
                try { await component.deferUpdate(); } catch { return; }
                await Mutex.runExclusive('aether-quick-setup:' + guildId, async () => {
                    if (ended) return;
                    let outcome = '';
                    try {
                        current = await read(client, guildId);
                        if (!isCommandEnabledInConfig(current, 'setup', 'Core')) {
                            outcome = 'Setup has been disabled for this server. No changes were made.';
                        } else {
                            const kind = component.customId.slice(prefix.length);
                            if (kind === 'advanced' && component.isButton()) {
                                view.mode = 'advanced';
                                view.draft = null;
                                await reloadCad();
                            } else if (kind === 'beginner' && component.isButton()) {
                                view.mode = 'beginner';
                                view.draft = null;
                            } else if (kind === 'refresh' && component.isButton()) {
                                view.draft = null;
                                if (view.mode === 'advanced') await reloadCad();
                                outcome = 'Checks refreshed.';
                            } else if (view.mode === 'advanced') {
                                if (kind === 'cancel' && component.isButton()) {
                                    view.draft = null;
                                    outcome = 'Draft discarded. Nothing changed.';
                                } else if (kind.startsWith('apply-') && component.isButton()) {
                                    if (!view.draft || kind !== 'apply-' + view.draft.serial) {
                                        outcome = 'That review has expired. Make a new selection.';
                                    } else {
                                        const draft = view.draft;
                                        view.draft = null;
                                        if (!draft.category) await reloadCad();
                                        outcome = await applyAdvancedSetup(draft, { component, config:current, cad:view.cad, writeCad, writeCategory, client, guildId });
                                        if (!draft.category) await reloadCad();
                                    }
                                } else {
                                    const { draft, feedback } = stageAdvancedSetup(kind, component, current, view.cad);
                                    view.draft = draft ? { ...draft, serial: ++serial } : null;
                                    outcome = feedback || '';
                                }
                            } else if (kind === 'role' && component.isRoleSelectMenu() && component.values.length === 1) {
                                const role = guild.roles.cache.get(component.values[0]);
                                outcome = roleProblem(guild, role, { id: component.user.id, member: component.member });
                                if (!outcome) {
                                    await setRole(client, guildId, role.id, component.user.id);
                                    outcome = 'Moderator role saved.';
                                }
                            } else if (kind === 'audit' && component.isChannelSelectMenu() && component.values.length === 1) {
                                const channel = guild.channels.cache.get(component.values[0]);
                                outcome = !component.member ? 'Aether could not verify your access to that channel.' : auditProblem(guild, channel, component.member);
                                if (!outcome) outcome = await setAudit(client, guildId, channel.id) === false
                                    ? 'Could not save the audit channel. Try again.'
                                    : 'Audit channel saved and logging enabled.';
                            }
                        }
                        current = await read(client, guildId);
                    } catch {
                        outcome = 'Aether could not confirm the change. Refresh the checks before trying again.';
                    }
                    if (!ended) await InteractionHelper.safeEditReply(interaction, render(interaction, current, view, outcome));
                });
            });
            collector.on('end', async () => {
                ended = true;
                view.draft = null;
                await InteractionHelper.safeEditReply(interaction, render(interaction, current, view, '', true));
            });
        },
    };
}

export default makeSetupCommand();
