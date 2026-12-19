import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { usePlus } from '../../services/aetherPlus.js';
import { InteractionHelper } from '../../utils/interactionHelper.js';
import { createEmbed } from '../../utils/embeds.js';

const draftFields = subcommand => subcommand
    .addStringOption(o => o.setName('title').setDescription('Headline').setRequired(true).setMaxLength(120))
    .addStringOption(o => o.setName('message').setDescription('Announcement text').setRequired(true).setMaxLength(1800));
const templateName = subcommand => subcommand
    .addStringOption(o => o.setName('name').setDescription('Template name, e.g. session-start').setRequired(true).setMaxLength(32));

export default {
    slashOnly: true,
    data: new SlashCommandBuilder().setName('plus').setDescription('Manage this server’s Aether+ profile and announcements')
        .setContexts(0)
        .addSubcommand(s => s.setName('status').setDescription('Check this server’s Aether+ access'))
        .addSubcommand(s => s.setName('purchase').setDescription('Learn how to open an Aether+ purchase ticket'))
        .addSubcommand(s => s.setName('customize').setDescription('Change the bot profile for this server · Manage Server')
            .addStringOption(o => o.setName('nickname').setDescription('Server nickname').setMinLength(1).setMaxLength(32))
            .addAttachmentOption(o => o.setName('logo').setDescription('Square PNG, JPG or WebP up to 2 MB'))
            .addStringOption(o => o.setName('color').setDescription('Announcement accent, e.g. #697CFF').setMinLength(7).setMaxLength(7)))
        .addSubcommand(s => draftFields(s.setName('announce').setDescription('Post a branded announcement in this channel without pings · Manage Server')))
        .addSubcommand(s => draftFields(s.setName('preview').setDescription('Privately preview a branded announcement · Manage Server')))
        .addSubcommand(s => draftFields(templateName(s.setName('template-save').setDescription('Save a reusable announcement for this server · Manage Server')))
            .addBooleanOption(o => o.setName('replace').setDescription('Replace an existing template with this name')))
        .addSubcommand(s => s.setName('template-list').setDescription('List this server’s saved announcements · Manage Server'))
        .addSubcommand(s => templateName(s.setName('template-preview').setDescription('Privately preview a saved announcement · Manage Server')))
        .addSubcommand(s => templateName(s.setName('template-post').setDescription('Post a saved announcement in this channel without pings · Manage Server')))
        .addSubcommand(s => templateName(s.setName('template-delete').setDescription('Delete a saved announcement from this server · Manage Server')))
        .addSubcommand(s => s.setName('briefing').setDescription('Get a private moderation and CAD activity summary · Manage Server')
            .addIntegerOption(o => o.setName('days').setDescription('Reporting window (default: 7 days)')
                .addChoices({ name: 'Last 7 days', value: 7 }, { name: 'Last 30 days', value: 30 })))
        .addSubcommand(s => s.setName('history').setDescription('See the last ten Aether+ changes in this server · Manage Server'))
        .addSubcommand(s => s.setName('reset').setDescription('Restore the default Aether+ nickname, avatar and color · Manage Server')),

    async execute(interaction) {
        if (!await InteractionHelper.safeDefer(interaction, { flags: MessageFlags.Ephemeral })) return;
        const result = await usePlus(interaction);
        const payload = typeof result === 'string'
            ? { embeds: [createEmbed({ title: 'Aether+', description: result })] }
            : result;
        await InteractionHelper.safeEditReply(interaction, { ...payload, allowedMentions: { parse: [] } });
    },
};
