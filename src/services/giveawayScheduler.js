// The database remains the source of truth. Keep only deadlines (not entries or
// winners) in memory, reconstruct them on boot and reconcile periodically. Idle
// giveaways require no per-minute SQL queries.
const RETRY_MS = 60_000;
const MAINTENANCE_MS = 15 * RETRY_MS;
const MAX_TIMEOUT_MS = 2_147_000_000;
const schedulers = new WeakMap();
export const giveawayDeadlineKey = (guildId, messageId) => JSON.stringify([String(guildId), String(messageId)]);

export function giveawayGuildLockKey(guildId) {
    return 'giveaways:guild:' + guildId;
}

function deadline(data) {
    if (!data || ((data.ended || data.isEnded) && !data.autoEndPending)) return null;
    const value = data.endsAt ?? data.endTime;
    if (value == null) return null;
    const at = Number(value);
    return Number.isFinite(at) && at > 0 ? at : null;
}

export function createGiveawayScheduler({ load, closeDue, onError = () => {}, now = Date.now,
    setTimer = setTimeout, clearTimer = clearTimeout }) {
    let deadlines = new Map();
    const retry = new Map();
    let duringRead = null;
    let timer = null;
    let reconciling = null;
    let retryAt = 0;
    let stopped = false;

    function mutate(key, at) {
        if (deadlines.get(key) !== at) retry.delete(key);
        if (at == null) deadlines.delete(key);
        else deadlines.set(key, at);
        duringRead?.set(key, at);
    }

    function arm() {
        if (timer !== null) clearTimer(timer);
        timer = null;
        if (stopped || reconciling) return;
        let earliest = Infinity;
        for (const [key, at] of deadlines) earliest = Math.min(earliest, Math.max(at, retry.get(key)?.at ?? 0));
        if (!Number.isFinite(earliest) && retryAt === 0) return;
        const wakeAt = retryAt || earliest;
        timer = setTimer(() => {
            timer = null;
            void reconcile();
        }, Math.min(MAX_TIMEOUT_MS, Math.max(0, wakeAt - now())));
        timer?.unref?.();
    }

    async function run() {
        // Reads may overlap a command writing a deadline. Replay those changes
        // over the durable snapshot so a stale read never loses a new giveaway.
        duringRead = new Map();
        try {
            let rows = await load();
            if (stopped) return;
            const replaceDeadlines = rows => {
                const before = deadlines;
                deadlines = new Map();
                for (const row of rows) {
                    const at = Number(new Date(row.ends_at));
                    if (Number.isFinite(at) && at > 0) deadlines.set(giveawayDeadlineKey(row.guild_id, row.message_id), at);
                }
                for (const [key, at] of duringRead) {
                    if (at == null) deadlines.delete(key);
                    else deadlines.set(key, at);
                }
                for (const key of retry.keys()) {
                    if (!deadlines.has(key) || deadlines.get(key) !== before.get(key)) retry.delete(key);
                }
            };
            replaceDeadlines(rows);
            const due = new Set([...deadlines].filter(([key, at]) =>
                Math.max(at, retry.get(key)?.at ?? 0) <= now()).map(([key]) => key));
            if (due.size) {
                await closeDue(due);
                if (stopped) return;
                rows = await load();
                if (stopped) return;
                replaceDeadlines(rows);
            }
            // Back off each stuck giveaway independently: a deleted message or
            // temporarily unavailable guild must not delay another deadline or
            // keep an otherwise idle database awake forever.
            for (const key of due) {
                if (deadlines.has(key) && deadlines.get(key) <= now()) {
                    const count = (retry.get(key)?.count ?? 0) + 1;
                    const at = count >= 5
                        ? (Math.floor(now() / MAINTENANCE_MS) + 1) * MAINTENANCE_MS
                        : now() + RETRY_MS * 2 ** (count - 1);
                    retry.set(key, { count, at });
                }
            }
            retryAt = 0;
        } catch (error) {
            retryAt = now() + RETRY_MS;
            onError(error);
        } finally {
            duringRead = null;
        }
    }

    function reconcile() {
        if (stopped) return Promise.resolve();
        if (reconciling) return reconciling;
        reconciling = Promise.resolve().then(run).finally(() => {
            reconciling = null;
            arm();
        });
        return reconciling;
    }

    return {
        reconcile,
        changed(guildId, messageId, data) {
            mutate(giveawayDeadlineKey(guildId, messageId), deadline(data));
            arm();
        },
        stop() {
            stopped = true;
            if (timer !== null) clearTimer(timer);
            timer = null;
        }
    };
}

export function attachGiveawayScheduler(client, scheduler) {
    schedulers.get(client)?.stop();
    schedulers.set(client, scheduler);
    return scheduler;
}

export function notifyGiveawayChanged(client, guildId, messageId, data) {
    schedulers.get(client)?.changed(guildId, messageId, data);
}
