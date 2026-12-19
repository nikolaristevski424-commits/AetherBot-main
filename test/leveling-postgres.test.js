import test from 'node:test';
import assert from 'node:assert/strict';
import { PostgreSQLDatabase } from '../src/utils/postgresDatabase.js';
import { getGuildConfigKey, getUserLevelKey } from '../src/utils/database/keys.js';
import { levelTimestampDate, levelTimestampMillis } from '../src/utils/database/levelTimestamp.js';
import { runKeyMigration } from '../src/utils/database/keyMigration.js';
import { addXp } from '../src/services/leveling/xpSystem.js';

const guildId = '123456789012345678', userId = '123456789012345679';
const loggedTimestamp = 1797712866341;

test('Postgres timestamp conversion keeps milliseconds and preserves the no-message sentinel', () => {
    const date = new Date(loggedTimestamp);
    for (const input of [loggedTimestamp, String(loggedTimestamp), date, date.toISOString()]) {
        assert.equal(levelTimestampDate(input).toISOString(), date.toISOString());
        assert.equal(levelTimestampMillis(input), loggedTimestamp);
    }
    for (const value of [0, null, undefined, NaN, Infinity, -1, {}, 'bad timestamp', 1e20]) {
        assert.equal(levelTimestampDate(value).toISOString(), '1970-01-01T00:00:00.000Z');
    }
});

test('awarding message XP persists a Date and reads the original epoch milliseconds back', async t => {
    t.mock.method(Date, 'now', () => loggedTimestamp);
    const db = new PostgreSQLDatabase();
    db.isConnected = true;
    let row;
    db.pool = { async query(sql, params) {
        if (/INSERT INTO .*user_levels/.test(sql)) {
            assert.ok(params[5] instanceof Date);
            assert.equal(params[5].getTime(), loggedTimestamp);
            row = { xp: params[2], level: params[3], total_xp: params[4], last_message: params[5], rank: params[6] };
        }
        if (/SELECT xp, level/.test(sql)) return { rows: row ? [row] : [] };
        return { rows: [] };
    } };
    const client = { db: {
        get: (key, ...args) => key === getGuildConfigKey(guildId)
            ? { leveling: { enabled: true, announceLevelUp: false } } : db.get(key, ...args),
        set: (...args) => db.set(...args),
    } };
    const result = await addXp(client, { id: guildId, name: 'Example' }, { user: { id: userId } }, 15);
    assert.equal(result.totalXp, 15);
    assert.equal((await db.get(getUserLevelKey(guildId, userId))).lastMessage, loggedTimestamp);
    assert.equal((await db.get(getUserLevelKey(guildId, userId))).xp, 15);
});

test('legacy level migration also writes a valid PostgreSQL timestamp', async t => {
    const write = t.mock.fn(async (sql, params) => {
        if (/SELECT key, value/.test(sql)) return { rows: [
            { key: guildId + ':leveling:users:' + userId, value: { xp: 15, last_message: String(loggedTimestamp) } },
        ] };
        if (/INSERT INTO .*user_levels/.test(sql)) {
            assert.ok(params[5] instanceof Date);
            assert.equal(params[5].getTime(), loggedTimestamp);
        }
        return { rows: [] };
    });
    const result = await runKeyMigration({
        pool: { connect: async () => ({ query: write, release() {} }) },
        logger: { info() {}, error(...args) { assert.fail(args.join(' ')); } },
    });
    assert.deepEqual(result, { migrated: 1, skipped: 0, errors: 0 });
});

test('a failed XP save cannot grant a reward role or announce a level-up', async t => {
    const reward = t.mock.fn();
    const announce = t.mock.fn();
    const roleId = '123456789012345680';
    const guild = { id: guildId, name: 'Example', roles: { cache: new Map([[roleId, { id: roleId }]]) },
        channels: { cache: new Map([['notice', { send: announce }]]) } };
    const member = { user: { id: userId }, roles: { cache: new Map(), add: reward } };
    const client = { db: {
        get: async key => key === getGuildConfigKey(guildId)
            ? { leveling: { enabled: true, announceLevelUp: true, levelUpChannel: 'notice', roleRewards: { 1: roleId } } } : null,
        set: async () => false,
    } };
    await assert.rejects(addXp(client, guild, member, 1000), /Could not persist XP/);
    assert.equal(reward.mock.callCount(), 0);
    assert.equal(announce.mock.callCount(), 0);
});
