// Cache both configured and unconfigured guilds so a 15-second tracking loop
// does not continually wake PostgreSQL simply to ask whether a key exists.
export const CAD_CONFIG_CACHE_MS = 15 * 60_000;

export const nextCadConfigRefreshAt = at => (Math.floor(at / CAD_CONFIG_CACHE_MS) + 1) * CAD_CONFIG_CACHE_MS;

export function createCadConfigCache({ now = Date.now, ttl = CAD_CONFIG_CACHE_MS, expiresAt = at => at + ttl } = {}) {
    const entries = new Map();
    const revisions = new Map();
    const pending = new Map();

    const revision = guildId => revisions.get(guildId) ?? 0;
    function invalidate(guildId) {
        entries.delete(guildId);
        revisions.set(guildId, revision(guildId) + 1);
        pending.delete(guildId);
    }
    async function get(guildId, read) {
        const cached = entries.get(guildId);
        if (cached && cached.expires > now()) return cached.value;
        if (pending.has(guildId)) return pending.get(guildId);
        const version = revision(guildId);
        const promise = (async () => {
            const value = await read(guildId);
            // A setup/reset raced the read. Never cache the old configuration.
            if (revision(guildId) !== version) return get(guildId, read);
            entries.set(guildId, { value, expires: expiresAt(now()) });
            return value;
        })();
        pending.set(guildId, promise);
        try { return await promise; }
        finally { if (pending.get(guildId) === promise) pending.delete(guildId); }
    }
    function retain(guildIds) {
        for (const guildId of new Set([...entries.keys(), ...revisions.keys(), ...pending.keys()])) {
            if (!guildIds.has(guildId)) {
                // Let a pending read settle; the next tracking tick can drop it.
                // Resetting its revision while it runs would race invalidation.
                if (!pending.has(guildId)) {
                    entries.delete(guildId);
                    revisions.delete(guildId);
                }
            }
        }
    }
    return { get, revision, invalidate, retain };
}

export const cadConfigCache = createCadConfigCache({ expiresAt: nextCadConfigRefreshAt });
