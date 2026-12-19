import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { createEmbed } from '../utils/embeds.js';

export function getSupportInvite(raw) {
    if (typeof raw !== 'string') return null;
    try {
        const url = new URL(raw.trim());
        if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
        const pattern = url.hostname === 'discord.gg' ? /^\/[A-Za-z0-9-]+\/?$/ : /^\/invite\/[A-Za-z0-9-]+\/?$/;
        return ['discord.gg', 'discord.com', 'discordapp.com'].includes(url.hostname) && pattern.test(url.pathname)
            ? url.href : null;
    } catch { return null; }
}

export function supportPanel(client, purchase = false) {
    const invite = getSupportInvite(client?.config?.links?.supportServer);
    const ticket = 'Join the official Aether support server and open a ticket for **Aether+**. Include the Discord server name or ID you want to upgrade. Staff will confirm the price and payment steps in the ticket.';
    const unavailable = 'The official support invite isn’t configured in the bot yet. Ask Aether staff for the official invite; don’t send payment through an unofficial link.';
    const description = purchase
        ? [ticket, !invite && unavailable].filter(Boolean).join('\n\n')
        : [invite ? 'Join our support server for setup help, bug reports, and feature requests.' : unavailable, ticket,
            '[Setup guide](https://aetherbot-hq.vercel.app/docs/) · [Service status](https://aetherbot-hq.vercel.app/status/)'].join('\n\n');
    const components = invite ? [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setLabel('Join Aether Support').setStyle(ButtonStyle.Link).setURL(invite))] : [];
    return { embeds: [createEmbed({ title: purchase ? 'How to get Aether+' : 'Aether support', description })],
        components, allowedMentions: { parse: [] } };
}
