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
const initial = () => ({ active: false, history: [] });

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
                grantedAt: Date.now(), history: state.history }, actor, 'grant');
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
        await save(id, { ...initial(), history: state.history }, actor, 'cleanup');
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
            ? 'Aether+ is active in **' + escapeMarkdown(guild.name) + '**. Server managers can use /plus customize, /plus announce and /plus history.'
            : 'This server uses Aether. Aether+ adds a custom server profile and branded announcements. Access is granted by the Aether team.';
        if (!state.active) deny('This server needs Aether+ to use that command.');
        if (!interaction.memberPermissions?.has(P.ManageGuild)) deny('You need Manage Server to use this command.');
        if (action === 'history') return state.history.slice(0, 10)
            .map(h => '<t:' + Math.floor(h.at / 1000) + ':R> · ' + h.action + ' · <@' + h.actor + '>').join('\n') || 'No changes yet.';
        if (db.useFallback) invalid('Persistent storage is unavailable. Try again later.');
        if (action === 'announce') {
            const channel = interaction.channel;
            const required = [P.ViewChannel, P.SendMessages];
            if (channel?.guildId !== id || !channel.isSendable() || channel.isThread() ||
                !channel.permissionsFor(interaction.member)?.has(required) || !channel.permissionsFor(guild.members.me)?.has(required)) {
                deny('Use a server text channel where both you and Aether can send messages.');
            }
            throttle(state, ['announce'], 30_000);
            const title = options.getString('title', true).trim();
            const description = options.getString('message', true).trim();
            if (!title || !description) invalid('Give the announcement a title and a message.');
            const card = createEmbed({ title: escapeMarkdown(title), description, color: state.color || 'primary',
                thumbnail: guild.members.me.displayAvatarURL(), footer: guild.name + ' · Posted by ' + user.username });
            const payload = asPanel({ embeds: [card], allowedMentions: { parse: [] } });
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
