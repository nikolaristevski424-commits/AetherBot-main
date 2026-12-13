import { SlashCommandBuilder } from 'discord.js';
import { usePlus } from '../../services/aetherPlus.js';
import { InteractionHelper } from '../../utils/interactionHelper.js';
import { createEmbed } from '../../utils/embeds.js';

export default {
    slashOnly: true,
    data: new SlashCommandBuilder().setName('plus').setDescription('Manage this server’s Aether+ profile and announcements')
        .setContexts(0)
        .addSubcommand(s => s.setName('status').setDescription('Check this server’s Aether+ access'))
        .addSubcommand(s => s.setName('customize').setDescription('Change the bot profile for this server · Manage Server')
            .addStringOption(o => o.setName('nickname').setDescription('Server nickname').setMinLength(1).setMaxLength(32))
            .addAttachmentOption(o => o.setName('logo').setDescription('Square PNG, JPG or WebP up to 2 MB'))
            .addStringOption(o => o.setName('color').setDescription('Announcement accent, e.g. #697CFF').setMinLength(7).setMaxLength(7)))
        .addSubcommand(s => s.setName('announce').setDescription('Post a branded announcement in this channel without pings · Manage Server')
            .addStringOption(o => o.setName('title').setDescription('Headline').setRequired(true).setMaxLength(120))
            .addStringOption(o => o.setName('message').setDescription('Announcement text').setRequired(true).setMaxLength(1800)))
        .addSubcommand(s => s.setName('history').setDescription('See the last ten Aether+ changes in this server · Manage Server'))
        .addSubcommand(s => s.setName('reset').setDescription('Restore the default Aether+ nickname, avatar and color · Manage Server')),

    async execute(interaction) {
        if (!await InteractionHelper.safeDefer(interaction)) return;
        const description = await usePlus(interaction);
        await InteractionHelper.safeEditReply(interaction, {
            embeds: [createEmbed({ title: 'Aether+', description })], allowedMentions: { parse: [] },
        });
    },
};
