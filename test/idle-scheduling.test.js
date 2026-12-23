import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGiveawayScheduler, giveawayDeadlineKey, attachGiveawayScheduler } from '../src/services/giveawayScheduler.js';
import { createCadConfigCache, nextCadConfigRefreshAt } from '../src/services/cad/cadConfigCache.js';
import { resolvePostgresPoolConfig } from '../src/config/database/postgres.js';

function harness(rows = []) {
    let time = 1_000_000, sequence = 0, loads = 0;
    const timers = new Map(), finished = [];
    const scheduler = createGiveawayScheduler({
        now: () => time,
        setTimer: (fn, delay) => { const id = ++sequence; timers.set(id, { fn, at: time + delay }); return id; },
        clearTimer: id => timers.delete(id),
        load: async () => { loads++; return rows.map(row => ({ ...row })); },
        closeDue: async due => {
            for (const key of due) finished.push(key);
            rows = rows.filter(row => row.stuck || !due.has(giveawayDeadlineKey(row.guild_id, row.message_id)));
        },
    });
    const tick = async at => {
        time = at;
        for (const [id, timer] of [...timers]) {
            if (timer.at <= time) { timers.delete(id); timer.fn(); await scheduler.reconcile(); }
        }
    };
    const row = (message_id, ends_at, stuck = false) => ({ guild_id: 'g', message_id, ends_at, stuck });
    return { scheduler, tick, row, timers, finished, loads: () => loads, add: r => rows.push(r), remove: id => { rows = rows.filter(r => r.message_id !== id); } };
}

test('empty database does no per-minute polling; next real giveaway wakes exactly at deadline', async () => {
    const h = harness();
    await h.scheduler.reconcile();
    await h.tick(1_120_000);
    assert.equal(h.loads(), 1);
    assert.equal(h.timers.size, 0);
    h.add(h.row('a', 1_150_000));
    h.scheduler.changed('g', 'a', { endsAt: 1_150_000 });
    await h.tick(1_149_999);
    assert.deepEqual(h.finished, []);
    assert.equal(h.loads(), 1);
    await h.tick(1_150_000);
    assert.deepEqual(h.finished, [giveawayDeadlineKey('g', 'a')]);
    assert.equal(h.timers.size, 0);
    assert.equal(h.loads(), 3); // due check reconciliation and post-close snapshot
});

test('restart catches overdue records; deletes and manual endings cancel deadlines', async () => {
    const h = harness([{ guild_id: 'g', message_id: 'old', ends_at: 900_000 },
        { guild_id: 'g', message_id: 'future', ends_at: 1_100_000 }]);
    await h.scheduler.reconcile();
    assert.deepEqual(h.finished, [giveawayDeadlineKey('g', 'old')]);
    h.remove('future');
    h.scheduler.changed('g', 'future', { ended: true, endsAt: 1_100_000 });
    assert.equal(h.timers.size, 0);
    h.add(h.row('new', 1_150_000));
    h.scheduler.changed('g', 'new', { endsAt: 1_150_000 });
    h.remove('new');
    h.scheduler.changed('g', 'new', null);
    assert.equal(h.timers.size, 0);
    h.scheduler.stop();
    assert.equal(h.timers.size, 0);
});

test('an overdue stuck record cannot delay an unrelated future giveaway', async () => {
    const h = harness([{ guild_id: 'g', message_id: 'stuck', ends_at: 900_000, stuck: true }]);
    await h.scheduler.reconcile();
    assert.deepEqual(h.finished, [giveawayDeadlineKey('g', 'stuck')]);
    h.add(h.row('new', 1_010_000));
    h.scheduler.changed('g', 'new', { endsAt: 1_010_000 });
    await h.tick(1_010_000);
    assert.deepEqual(h.finished, ['stuck','new'].map(id => giveawayDeadlineKey('g', id)));
    await h.tick(1_060_000);
    assert.deepEqual(h.finished, ['stuck','new','stuck'].map(id => giveawayDeadlineKey('g', id)));
    assert.equal([...h.timers.values()][0].at, 1_180_000);
});

test('a write during a DB snapshot is retained, and long timers are clamped', async () => {
    let resolve, wake;
    const scheduler = createGiveawayScheduler({
        load: () => new Promise(r => { resolve = r; }), closeDue: async () => {},
        now: () => 1_000_000, setTimer: (_, delay) => { wake = delay; return 1; }, clearTimer: () => {}
    });
    const load = scheduler.reconcile();
    await Promise.resolve();
    scheduler.changed('g', 'new', { endsAt: 1_030_000 });
    resolve([]);
    await load;
    assert.equal(wake, 30_000);
    scheduler.changed('g', 'new', { endsAt: 1_000_000 + 30 * 86400_000 });
    assert.equal(wake, 2_147_000_000);
});

test('failed startup read retries rather than assuming zero giveaways', async () => {
    let failures = 0, wake;
    const scheduler = createGiveawayScheduler({
        load: async () => { throw new Error('DB unavailable'); }, closeDue: async () => {},
        onError: () => { failures++; }, now: () => 1_000_000,
        setTimer: (_, delay) => { wake = delay; return 1; }, clearTimer: () => {}
    });
    await scheduler.reconcile();
    assert.equal(failures, 1);
    assert.equal(wake, 60_000);
});

test('CAD caches missing and present configs, invalidates on setup, and never caches read errors', async () => {
    let time = 0, reads = 0, config = null;
    const cache = createCadConfigCache({ ttl: 900_000, now: () => time });
    const read = async () => { reads++; return config; };
    for (let i = 0; i < 40; i++) {
        time += 15_000;
        assert.equal(await cache.get('g', read), null);
    }
    assert.equal(reads, 1);
    config = { serverKey: 'fake-test-key' };
    cache.invalidate('g');
    assert.equal((await cache.get('g', read)).serverKey, 'fake-test-key');
    assert.equal(reads, 2);
    time += 900_000;
    assert.equal(await cache.get('g', read), config);
    assert.equal(reads, 3);
    cache.invalidate('g');
    await assert.rejects(cache.get('g', async () => { throw new Error('DB unavailable'); }));
    assert.equal(await cache.get('g', read), config);
    assert.equal(reads, 4);
});

test('production CAD refresh aligns to quarter-hour maintenance boundaries', () => {
    assert.equal(nextCadConfigRefreshAt(12345), 900_000);
    assert.equal(nextCadConfigRefreshAt(900_000), 1_800_000);
});

test('CAD cache coalesces reads and cannot overwrite a concurrent setup with stale data', async () => {
    const cache = createCadConfigCache();
    let finish, reads = 0, current = null;
    const read = () => {
        reads++;
        if (reads === 1) return new Promise(r => { finish = r; });
        return Promise.resolve(current);
    };
    const first = cache.get('g', read), second = cache.get('g', read);
    assert.equal(reads, 1);
    current = { serverKey: 'updated-fake-key' };
    cache.invalidate('g');
    finish(null);
    assert.equal(await first, current);
    assert.equal(await second, current);
    assert.equal(reads, 2);
});

test('PostgreSQL pool honors zero minimum, defaults to zero, retains explicit nonnegative settings', () => {
    const original = process.env.POSTGRES_MIN_CONNECTIONS;
    try {
        delete process.env.POSTGRES_MIN_CONNECTIONS;
        assert.equal(resolvePostgresPoolConfig().min, 0);
        process.env.POSTGRES_MIN_CONNECTIONS = '0';
        assert.equal(resolvePostgresPoolConfig().min, 0);
        process.env.POSTGRES_MIN_CONNECTIONS = '3';
        assert.equal(resolvePostgresPoolConfig().min, 3);
    } finally {
        if (original === undefined) delete process.env.POSTGRES_MIN_CONNECTIONS;
        else process.env.POSTGRES_MIN_CONNECTIONS = original;
    }
});

test('KV automatic ending persists one winner set, resumes failed edits, never pings twice', async () => {
    const { checkGiveaways } = await import('../src/services/giveawayService.js');
    const { getScheduledGiveaways } = await import('../src/utils/database.js');
    const guildId = '123456789012345678', messageId = '223456789012345678', channelId = '323456789012345678';
    const row = { messageId, channelId, guildId, prize: 'Test', hostId: '423456789012345678',
        endsAt: Date.now() - 1000, winnerCount: 1, participants: ['523456789012345678','623456789012345678'] };
    let records = { [messageId]: row }, edits = 0, pings = 0, failWrite = true, failEdit = true;
    const key = 'guild:' + guildId + ':giveaways';
    const db = {
        connectionType: 'file',
        get: async (k, d) => k === key ? structuredClone(records) : d,
        set: async (k, v) => { assert.equal(k,key); if (failWrite) return false; records = structuredClone(v); return true; },
        list: async () => [key],
    };
    const message = { edit: async () => { edits++; if (failEdit) throw new Error('discord down'); } };
    const channel = { id: channelId, messages: { fetch: async () => message }, send: async () => { pings++; return { id: 'ping' }; } };
    const guild = { channels: { fetch: async () => channel } };
    const client = { db, guilds: { cache: new Map([[guildId, guild]]) } };
    await checkGiveaways(client);
    assert.equal(edits, 0); // DB failure never shows an uncommitted winner
    assert.equal(pings, 0);
    failWrite = false;
    await checkGiveaways(client);
    const frozen = records[messageId].winnerIds;
    assert.equal(frozen.length, 1);
    assert.equal(records[messageId].autoEndPending, true);
    assert.equal((await getScheduledGiveaways(client)).length, 1); // boot retry
    assert.equal(pings, 0);
    failEdit = false;
    await Promise.all([checkGiveaways(client), checkGiveaways(client)]);
    assert.deepEqual(records[messageId].winnerIds, frozen);
    assert.equal(records[messageId].autoEndPending, false);
    assert.equal(pings, 1);
    assert.equal((await getScheduledGiveaways(client)).length, 0);
    await checkGiveaways(client);
    assert.equal(pings, 1);
});

test('scheduler receives successful save/delete notifications, not rejected writes', async () => {
    const { saveGiveaway, deleteGiveaway } = await import('../src/utils/giveaways.js');
    const notifications = [];
    let value = {}, rejected = true;
    const client = { db: { get: async () => structuredClone(value), set: async (k,v) => {
        if (rejected) return false;
        value = structuredClone(v); return true;
    } } };
    attachGiveawayScheduler(client, { changed: (...args) => notifications.push(args), stop: () => {} });
    const item = { messageId: 'm', guildId: 'g', endsAt: Date.now()+10000 };
    assert.equal(await saveGiveaway(client,'g',item), false);
    assert.equal(notifications.length,0);
    rejected = false;
    assert.equal(await saveGiveaway(client,'g',item),true);
    assert.deepEqual(notifications[0],['g','m',item]);
    assert.equal(await deleteGiveaway(client,'g','m'),true);
    assert.deepEqual(notifications[1],['g','m',null]);
});

test('PostgreSQL closing uses stable message identity, conditional claim and explicit row count', async () => {
    const { markGiveawayEnded, getScheduledGiveaways } = await import('../src/utils/database.js');
    let rowCount = 0, seen = [];
    const client = { db: { connectionType: 'postgresql', get: async () => null,
        db: { isAvailable: () => true, pool: { query: async (sql, params) => { seen.push({ sql, params }); return { rowCount, rows: [] }; } } }
    } };
    const data = { guildId: 'g', messageId: 'm', winnerIds: ['w'], ended: true, autoEndPending: true };
    assert.equal(await markGiveawayEnded(client, 'obsolete-row-id', data, { onlyIfActive: true }), false);
    assert.match(seen[0].sql, /WHERE guild_id = \$2 AND message_id = \$3/);
    assert.match(seen[0].sql, /COALESCE\(\(data->>'ended'\)/);
    assert.deepEqual(seen[0].params, [data, 'g', 'm']);
    rowCount = 1;
    assert.equal(await markGiveawayEnded(client, 'old-row-id', data, { onlyIfActive: true }), true);
    await getScheduledGiveaways(client);
    assert.match(seen[2].sql, /autoEndPending/);
    assert.match(seen[2].sql, /ends_at IS NOT NULL/);
});

test('slash giveaway commands acknowledge before waiting behind an active scheduled close', async () => {
    const { default: command } = await import('../src/commands/Giveaway/gcreate.js');
    const { Mutex } = await import('../src/utils/mutex.js');
    const { giveawayGuildLockKey } = await import('../src/services/giveawayScheduler.js');
    let release, acquired;
    const locked = new Promise(resolve => { acquired = resolve; });
    const held = Mutex.runExclusive(giveawayGuildLockKey('g'), async () => {
        await new Promise(resolve => { release = resolve; acquired(); });
    });
    await locked;
    let acknowledged = false;
    const interaction = { id: 'test-id', guildId: 'g', user: {id: 'user'},
        deferReply: async () => { acknowledged = true; interaction.deferred = true; },
        inGuild: () => false
    };
    const commandResult = assert.rejects(command.execute(interaction));
    await Promise.resolve();
    assert.equal(acknowledged, true);
    release();
    await held;
    await commandResult;
});

test('PostgreSQL strict giveaway read errors cannot be mistaken for an empty guild', async () => {
    const { PostgreSQLDatabase } = await import('../src/utils/postgresDatabase.js');
    const { saveGiveaway } = await import('../src/utils/giveaways.js');
    const db = new PostgreSQLDatabase();
    db.isConnected = true;
    let writes = 0;
    db.pool = { query: async sql => {
        if (sql.includes('SELECT data FROM')) throw new Error('read outage');
        writes++;
        return { rows: [] };
    } };
    const guildId = '123456789012345678';
    const key = 'guild:' + guildId + ':giveaways';
    await assert.rejects(db.get(key, {}, { throwOnError: true }), /read outage/);
    assert.deepEqual(await db.get(key, {}), {});
    const client = { db: { get: (...args) => db.get(...args), set: (...args) => db.set(...args) } };
    assert.equal(await saveGiveaway(client, guildId, { messageId: 'm' }), false);
    assert.equal(writes, 0);
});
