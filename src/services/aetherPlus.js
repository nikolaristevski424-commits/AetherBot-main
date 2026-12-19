import { Routes, PermissionFlagsBits as P, escapeMarkdown } from 'discord.js';
import sharp from 'sharp';
import { db } from '../utils/database.js';
import { Mutex } from '../utils/mutex.js';
import { isBotOwner } from '../config/bot.js';
import { AetherError, ErrorTypes } from '../utils/errorHandler.js';
import { createEmbed } from '../utils/embeds.js';
import { asPanel } from '../utils/panels.js';

const limit = 2 * 1024 * 1024;
const key = id => 'aetherPlus:' + id;
const invalid = message => { throw new AetherError('Aether+ request rejected', ErrorTypes.VALIDATION, message); };
const deny = message => { throw new AetherError('Aether+ access denied', ErrorTypes.PERMISSION, message); };
const profilePath = id => Routes.guildMember(id);
const initial = () => ({ active: false, history: [], templates: [] });
const templateLimit = 12;

function templateName(options) {
    const name = options.getString('name', true).trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(name)) invalid('Use up to 32 letters, numbers, or hyphens. Start with a letter or number.');
    return name;
}

function announcementDraft(options) {
    const title = options.getString('title', true).trim();
    const description = options.getString('message', true).trim();
    if (!title || !description || title.length > 120 || description.length > 1800) {
        invalid('Use a headline up to 120 characters and a message up to 1,800 characters.');
    }
    return { title, description };
}

function announcementPayload(interaction, state, draft, preview) {
    const card = createEmbed({
        title: escapeMarkdown(draft.title).slice(0, 240),
        description: draft.description,
        color: state.color || 'primary',
        thumbnail: interaction.guild.members.me.displayAvatarURL(),
        footer: interaction.guild.name + (preview ? ' · Private preview · Not posted' : ' · Posted by ' + interaction.user.username),
    });
    return asPanel({ embeds: [card], allowedMentions: { parse: [] } });
}

export async function prepareLogo(file, request = fetch) {
    let url;
    try { url = new URL(file.url); } catch { invalid('Choose a Discord image attachment.'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !['cdn.discordapp.com', 'media.discordapp.net'].includes(url.hostname) ||
        !/^\/attachments\/\d+\/\d+\/[^/]+$/.test(url.pathname) ||
        !['image/png', 'image/jpeg', 'image/webp'].includes(file.contentType) ||
        !Number.isInteger(file.size) || file.size < 1 || file.size > limit) {
        invalid('Attach a PNG, JPG or WebP image up to 2 MB.');
    }
    try {
        const res = await request(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
        if (!res.ok || !res.body || Number(res.headers.get('content-length')) > limit) throw Error();
        const chunks = [];
        let size = 0;
        for await (const chunk of res.body) {
            size += chunk.length;
            if (size > limit) throw Error();
            chunks.push(chunk);
        }
        const source = sharp(Buffer.concat(chunks), { limitInputPixels: 16_777_216 });
        const meta = await source.metadata();
        if (!['png', 'jpeg', 'webp'].includes(meta.format) || meta.pages > 1) throw Error();
        const bytes = await source.rotate().resize(256, 256, { fit: 'cover' }).png().toBuffer();
        return 'data:image/png;base64,' + bytes.toString('base64');
    } catch {
        invalid('Could not read that logo. Try a smaller, still PNG, JPG or WebP.');
    }
}

async function save(id, state, actor, action) {
    const record = { actor, action, at: Date.now() };
    const history = [record, ...state.history].slice(0, 50);
    const next = { ...state, history };
    if (await db.set(key(id), next) === false) throw Error('Could not save Aether+ changes');
    db.flush();
    return next;
}

function throttle(state, action, ms) {
    const recent = state.history.find(event => action.includes(event.action));
    if (recent && recent.at + ms > Date.now()) invalid('Please wait a few seconds before changing this again.');
}

async function patchProfile(client, id, body, actor) {
    try {
        return await client.rest.patch(profilePath(id), { body, reason: 'Aether+ server profile managed by ' + actor });
    } catch {
        // Discord errors may include the uploaded image in requestBody. Never log them.
        return null;
    }
}

async function currentProfile(client, id) {
    try { return await client.rest.get(profilePath(id)); }
    catch { invalid('Discord could not verify the bot profile in this server. Try again.'); }
}

export async function managePlus(client, actor, id, action) {
    if (!isBotOwner(actor)) deny('Only Aether developers can change access.');
    if (!/^\d{17,20}$/.test(id) || !['grant', 'revoke', 'status'].includes(action)) invalid('Check the server ID and action.');
    const guild = client.guilds.cache.get(id);
    if (!guild?.available) invalid('Aether must be connected to that server.');
    return Mutex.runExclusive(key(id), async () => {
        let state = await db.get(key(id), null, { throwOnError: true }) ?? initial();
        const label = escapeMarkdown(guild.name) + ' (' + id + ')';
        if (action === 'status') return label + (state.active ? ' has Aether+.' : ' uses Aether.');
        if (db.useFallback) invalid('Persistent storage is unavailable. No change was made.');
        if (action === 'grant') {
            if (state.active) return label + ' already has Aether+.';
            if (state.appliedAvatar || state.appliedNick) invalid('Retry revoke to finish restoring this profile before granting access again.');
            const member = await currentProfile(client, id);
            state = await save(id, { active: true, previousNick: member.nick ?? null,
                grantedAt: Date.now(), history: state.history, templates: state.templates ?? [] }, actor, 'grant');
            const updated = await patchProfile(client, id, { nick: 'Aether+' }, actor);
            if (updated) await save(id, { ...state, appliedNick: 'Aether+' }, actor, 'nickname');
            return 'Enabled Aether+ for ' + label + (updated ? '. Nickname set to Aether+.'
                : '. Discord declined the nickname. Allow Change Nickname and use /plus reset in this server.');
        }
        if (!state.active && !state.appliedNick && !state.appliedAvatar) return label + ' already uses Aether.';
        // Remove access even if Discord is temporarily unable to restore the profile.
        state = await save(id, { ...state, active: false }, actor, 'revoke');
        const member = await currentProfile(client, id).catch(() => null);
        const restore = {};
        if (state.appliedNick && member?.nick === state.appliedNick) restore.nick = state.previousNick ?? null;
        if (state.appliedAvatar && member?.avatar === state.appliedAvatar) restore.avatar = null;
        if (!member || (Object.keys(restore).length && !await patchProfile(client, id, restore, actor))) {
            return 'Revoked Aether+ for ' + label + '. Profile cleanup pending. Retry revoke to restore the profile.';
        }
        await save(id, { ...initial(), history: state.history, templates: state.templates ?? [] }, actor, 'cleanup');
        return 'Revoked Aether+ for ' + label + '.';
    });
}

export async function usePlus(interaction) {
    const { client, guild, user, options } = interaction;
    if (!guild || !guild.available) invalid('Run this command in a Discord server.');
    const id = guild.id;
    const action = options.getSubcommand();
    return Mutex.runExclusive(key(id), async () => {
        const state = await db.get(key(id), null, { throwOnError: true }) ?? initial();
        if (action === 'status') return state.active
            ? 'Aether+ is active in **' + escapeMarkdown(guild.name) + '**. Server managers can customize branding, preview announcements, and save reusable templates with /plus.'
            : 'This server uses Aether. Aether+ adds a custom server profile, branded announcements, and reusable templates. Access is granted by the Aether team.';
        if (!state.active) deny('This server needs Aether+ to use that command.');
        if (!interaction.memberPermissions?.has(P.ManageGuild)) deny('You need Manage Server to use this command.');
        if (action === 'history') return state.history.slice(0, 10)
            .map(h => '<t:' + Math.floor(h.at / 1000) + ':R> · ' + h.action + ' · <@' + h.actor + '>').join('\n') || 'No changes yet.';
        if (db.useFallback) invalid('Persistent storage is unavailable. Try again later.');
        const templates = Array.isArray(state.templates) ? state.templates : [];
        if (action === 'template-list') {
            if (!templates.length) return 'No templates yet. Use /plus template-save to create one.';
            return templates.map(item => '`' + item.name + '` · ' + escapeMarkdown(item.title).slice(0, 240)).join('\n')
                + '\n\nUse /plus template-preview to review one before posting.';
        }
        if (action === 'template-save') {
            const name = templateName(options), draft = announcementDraft(options);
            const exists = templates.some(item => item.name === name);
            const replace = options.getBoolean('replace') === true;
            if (exists && !replace) invalid('That name already exists. Set replace to true to update it.');
            if (!exists && templates.length >= templateLimit) invalid('This server can save up to 12 templates. Delete one or replace an existing one.');
            await save(id, { ...state, templates: [...templates.filter(item => item.name !== name), { name, ...draft }] },
                user.id, exists ? 'template updated' : 'template saved');
            return (exists ? 'Updated `' : 'Saved `') + name + '`. Nothing was posted.';
        }
        if (action === 'template-delete') {
            const name = templateName(options);
            const remaining = templates.filter(item => item.name !== name);
            if (remaining.length === templates.length) invalid('That template no longer exists. Use /plus template-list.');
            await save(id, { ...state, templates: remaining }, user.id, 'template deleted');
            return 'Deleted `' + name + '` from this server.';
        }
        if (['announce', 'preview', 'template-post', 'template-preview'].includes(action)) {
            const name = action.startsWith('template-') ? templateName(options) : null;
            const draft = name ? templates.find(item => item.name === name) : announcementDraft(options);
            if (!draft) invalid('That template doesn’t exist in this server. Use /plus template-list.');
            const preview = action === 'preview' || action === 'template-preview';
            const payload = announcementPayload(interaction, state, draft, preview);
            if (preview) return payload;

            const channel = interaction.channel;
            const required = [P.ViewChannel, P.SendMessages];
            if (channel?.guildId !== id || !channel.isSendable() || channel.isThread() ||
                !channel.permissionsFor(interaction.member)?.has(required) || !channel.permissionsFor(guild.members.me)?.has(required)) {
                deny('Use a server text channel where both you and Aether can send messages.');
            }
            // Both one-off and template posts share the same channel rules and cooldown.
            throttle(state, ['announce'], 30_000);
            const sent = await channel.send(payload);
            await save(id, state, user.id, 'announce');
            return '[Open announcement](' + sent.url + ')';
        }
        if (!['customize', 'reset'].includes(action)) invalid('Unknown Aether+ option.');
        throttle(state, ['customize', 'reset'], 10_000);
        const reset = action === 'reset';
        const nick = reset ? 'Aether+' : options.getString('nickname')?.trim();
        const file = reset ? null : options.getAttachment('logo');
        const color = reset ? null : options.getString('color');
        if (!nick && !file && !color) invalid('Choose a nickname, logo or accent color.');
        if (nick && (nick.length > 32 || /[\p{Cc}\p{Cf}@]/u.test(nick))) invalid('Use a nickname up to 32 characters without @ or control characters.');
        if (color && !/^#[0-9a-f]{6}$/i.test(color)) invalid('Use a hex color such as #697CFF.');
        const body = {};
        if (nick) body.nick = nick;
        if (file || (reset && state.appliedAvatar)) {
            const member = await currentProfile(client, id);
            if (member.avatar && member.avatar !== state.appliedAvatar) invalid('A custom server avatar already exists. Clear it before replacing it.');
            body.avatar = file ? await prepareLogo(file) : null;
        }
        const next = { ...state, color: reset ? null : color || state.color };
        if (Object.keys(body).length) {
            const result = await patchProfile(client, id, body, user.id);
            if (!result) invalid('Discord declined this change. Check Change Nickname and the image, then retry.');
            if (nick) next.appliedNick = result.nick;
            if ('avatar' in body) next.appliedAvatar = result.avatar ?? null;
        }
        await save(id, next, user.id, action);
        return reset ? 'Restored the Aether+ profile for this server.' : 'Saved this server’s Aether+ profile.';
    });
}
