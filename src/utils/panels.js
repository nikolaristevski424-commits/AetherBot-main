import { MessageFlags, ComponentType as T } from 'discord.js';

const text = content => ({ type: T.TextDisplay, content });
const json = component => component?.toJSON?.() ?? component;
const isPanel = payload => Boolean(payload?.flags & MessageFlags.IsComponentsV2);
const media = url => /^https?:\/\//i.test(url || '') && url.length <= 2048;

// Keep existing builders usable at the call site. Convert the finished message once,
// before discord.js serializes it. Legacy messages and panels can coexist.
export function asPanel(payload, { editing = false } = {}) {
    if (!payload?.embeds?.length || isPanel(payload) || payload.poll || payload.files?.length ||
        payload.attachments?.length || payload.stickers?.length || payload.tts || payload.content ||
        payload.allowedMentions?.parse?.length || payload.allowedMentions?.users?.length ||
        payload.allowedMentions?.roles?.length) return payload;

    const { embeds, content, components = [], flags = 0, ...rest } = payload;
    if (!Number.isInteger(flags) || !Array.isArray(components)) return payload;
    let count = 0, length = 0;
    const panels = [];
    for (const builder of embeds) {
        const e = json(builder);
        if (!e || e.video || e.provider || e.thumbnail && !media(e.thumbnail.url) ||
            e.image && !media(e.image.url)) return payload;
        const parts = [];
        const title = e.title && (e.url ? '[' + e.title + '](' + e.url + ')' : e.title);
        const header = [e.author?.name && '-# ' + e.author.name, title && '### ' + title, e.description]
            .filter(Boolean).join('\n');
        if (header) {
            length += header.length;
            if (e.thumbnail) {
                parts.push({ type: T.Section, components: [text(header)],
                    accessory: { type: T.Thumbnail, media: { url: e.thumbnail.url } } });
                count += 2;
            } else parts.push(text(header));
        } else if (e.thumbnail) return payload;

        const fields = e.fields?.map(f => '**' + f.name + '**\n' + f.value).join('\n\n');
        if (fields) {
            length += fields.length;
            if (header) parts.push({ type: T.Separator, spacing: 1 });
            parts.push(text(fields));
        }
        if (e.image) parts.push({ type: T.MediaGallery, items: [{ media: { url: e.image.url } }] });
        if (e.footer?.text || e.timestamp) {
            const time = Date.parse(e.timestamp);
            const footer = '-# ' + [e.footer?.text, Number.isFinite(time) && '<t:' + Math.floor(time / 1000) + ':t>']
                .filter(Boolean).join(' · ');
            length += footer.length;
            parts.push(text(footer));
        }
        if (!parts.length || parts.length > 10) return payload;
        count += 1 + parts.length;
        panels.push({ type: T.Container, accent_color: e.color ?? 0x7188ff, components: parts });
    }
    for (const row of components) {
        const data = json(row);
        if (data?.type !== T.ActionRow || !data.components?.length) return payload;
        count += 1 + data.components.length;
    }
    if (count > 40 || length > 4000) return payload;
    return {
        ...rest, flags: flags | MessageFlags.IsComponentsV2, components: [...panels, ...components],
        allowedMentions: { parse: [], repliedUser: false },
        ...(editing ? { content: null, embeds: [] } : {}),
    };
}

// Stateful tools such as tickets, giveaways and logging read their stored embeds
// or patch individual controls. Keep those messages in their original format.
export function presentReply(interaction, payload, editing = false) {
    if (isPanel(payload) || !payload || typeof payload !== 'object') return payload;
    const name = interaction.commandName;
    const interactive = name === 'help' || name === 'queue' || name === 'music' || name === 'aether' || name === 'support'
        || /^(help-|music_)/.test(interaction.customId || '');
    if (!interactive && (payload.components?.length || /^(countdown|ticket|reactroles|logging|giveaway|app-admin)$/.test(name))) {
        return payload;
    }
    if (editing && interaction.message && !interactive && !name) return payload;
    return asPanel(payload, { editing });
}
