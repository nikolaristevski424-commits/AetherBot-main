import { db } from '../../utils/database.js';
import { getSecurityJoinsKey, getSecurityActionsKey } from '../../utils/database/keys.js';
import { Mutex } from '../../utils/mutex.js';

const maxEntries = 200;

export function trackWindow(previous, event, now, windowSeconds, threshold, cooldown) {
    const cutoff = now - windowSeconds * 1000;
    // Older releases used an array of timestamps. Preserve the remaining window.
    const current = Array.isArray(previous)
        ? { events: previous.map(at => ({ at })), respondedAt: null }
        : previous || { events: [], respondedAt: null };
    const events = current.events.filter(item => item.at > cutoff && item.at <= now + 5000);
    const total = items => items.reduce((count, item) => count + (item.weight ?? 1), 0);
    if (!Number.isFinite(event.at) || event.at <= cutoff || event.at > now + 5000 ||
        (event.id && events.some(item => item.id === event.id))) {
        return { state: { ...current, events }, count: total(events), breached: false, ignored: true };
    }
    events.push(event);
    const count = total(events.slice(-maxEntries));
    const breached = count >= threshold && (!cooldown || current.respondedAt === null || current.respondedAt <= cutoff);
    const state = { events: events.slice(-maxEntries), respondedAt: breached && cooldown ? now : current.respondedAt };
    return { state, count, breached };
}

function record(key, event, windowSeconds, threshold, cooldown) {
    return Mutex.runExclusive(key, async () => {
        const now = Date.now();
        const result = trackWindow(await db.get(key), event, now, windowSeconds, threshold, cooldown);
        await db.set(key, result.state, windowSeconds + 65);
        return result;
    });
}

export function recordJoinAndCheck(guildId, windowSeconds, threshold, member) {
    // One account repeatedly leaving and joining must not trigger a mass-join response.
    return record(getSecurityJoinsKey(guildId), { id: member.id, at: member.joinedTimestamp ?? Date.now() }, windowSeconds, threshold, false);
}

export function recordActionAndCheck(guildId, category, executorId, windowSeconds, threshold, event) {
    return record(getSecurityActionsKey(guildId, category, executorId), event, windowSeconds, threshold, true);
}

export function recordMentionAndCheck(guildId, authorId, windowSeconds, threshold, messageId, mentions) {
    return record(getSecurityActionsKey(guildId, 'mentionBurst', authorId),
        { id: messageId, at: Date.now(), weight: Math.min(mentions, 100) }, windowSeconds, threshold, true);
}
