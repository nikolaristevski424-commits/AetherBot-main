import { SlashCommandBuilder } from 'discord.js';
import { createEmbed } from '../../utils/embeds.js';
import { InteractionHelper } from '../../utils/interactionHelper.js';
import { handleInteractionError } from '../../utils/errorHandler.js';
import packageJson from '../../../package.json' with { type: 'json' };

export default {
    data: new SlashCommandBuilder()
        .setName('botinfo')
        .setDescription('See this server’s bot profile, version and quick links'),

    async execute(interaction) {
        try {
            await InteractionHelper.safeDefer(interaction);
            const client = interaction.client;

            const profile = interaction.guild?.members.me ?? client.user;
            const embed = createEmbed({
                title: profile.displayName || client.user.username,
                description: 'An all-in-one Discord bot for moderation, economy, ER:LC, Roblox verification, and server security.',
                color: 'primary',
                thumbnail: profile.displayAvatarURL(),
                fields: [
                    { name: 'Version', value: packageJson.version, inline: true },
                    { name: 'Resources', value: '[Dashboard](https://aetherbot-hq.vercel.app/dashboard/) · [Command guide](https://aetherbot-hq.vercel.app/commands/) · [Service status](https://aetherbot-hq.vercel.app/status/)' },
                ],
            });

            await InteractionHelper.safeReply(interaction, { embeds: [embed] });
        } catch (error) {
            await handleInteractionError(interaction, error, { command: 'botinfo' });
        }
    },
};
