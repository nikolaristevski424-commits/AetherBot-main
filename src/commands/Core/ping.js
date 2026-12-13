import { SlashCommandBuilder } from 'discord.js';
import { InteractionHelper } from '../../utils/interactionHelper.js';
import { asPanel } from '../../utils/panels.js';
import { createEmbed } from '../../utils/embeds.js';

export function latencyPanel(client, delay, editing = true) {
    const ws = client.ws.ping;
    const gateway = Number.isFinite(ws) && ws >= 0 ? Math.round(ws) + ' ms' : 'Measuring…';
    return asPanel({ embeds: [createEmbed({
        title: 'Pong!',
        description: '**' + Math.round(Math.max(0, delay)) + ' ms** response  ·  **' + gateway + '** Discord gateway',
        color: 'primary',
    })] }, { editing });
}

export default {
    data: new SlashCommandBuilder()
        .setName('ping')
        .setDescription('Measure response time and Discord gateway latency'),

    async prefixExecute(interaction) {
        const start = performance.now();
        const message = await interaction.reply({ content: 'Checking latency…' });
        await message.edit(latencyPanel(interaction.client, performance.now() - start));
    },

    async execute(interaction) {
        const start = performance.now();
        if (!await InteractionHelper.safeDefer(interaction)) return;
        await InteractionHelper.safeEditReply(interaction, latencyPanel(interaction.client, performance.now() - start));
    },
};
