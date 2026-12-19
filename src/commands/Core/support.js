import { SlashCommandBuilder, MessageFlags } from 'discord.js';
import { InteractionHelper } from '../../utils/interactionHelper.js';
import { supportPanel } from '../../services/aetherSupport.js';

export default {
    data: new SlashCommandBuilder().setName('support').setDescription('Get the official support invite and Aether+ purchase instructions'),

    async execute(interaction) {
        return InteractionHelper.safeReply(interaction, {
            ...supportPanel(interaction.client), flags: MessageFlags.Ephemeral,
        });
    },
};
