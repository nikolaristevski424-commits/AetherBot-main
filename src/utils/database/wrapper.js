import { pgDb } from '../postgresDatabase.js';
import { MemoryStorage } from '../memoryStorage.js';
import { FileStorage } from '../fileStorage.js';
import { logger } from '../logger.js';
import { validateGuildConfigOrThrow } from '../schemas.js';

class DatabaseWrapper {
    constructor() {
        this.initialized = false;
        this.db = null;
        this.useFallback = false;
        this.connectionType = 'none';
        this.degradedModeWarningShown = false;
        this.degradedReason = null;
    }

    async initialize() {
        if (this.initialized) {
            return;
        }

        // Postgres is opt-in: only attempted if connection details are actually
        // configured. Hosts without a managed Postgres (Wispbyte and similar
        // Node-only panels) skip straight to file-based storage below.
        const postgresConfigured = Boolean(
            process.env.POSTGRES_URL || process.env.DATABASE_URL || process.env.POSTGRES_HOST,
        );

        if (postgresConfigured) {
            try {
                logger.info('PostgreSQL configuration detected — attempting to connect...');
                const pgConnected = await pgDb.connect();
                if (pgConnected) {
                    this.db = pgDb;
                    this.connectionType = 'postgresql';
                    this.degradedReason = null;
                    logger.info('✅ PostgreSQL Database initialized - using persistent database');
                    this.initialized = true;
                    return;
                }

                const pgFailure = pgDb.getLastFailure?.();
                if (pgFailure?.reason === 'SCHEMA_VERSION_MISMATCH') {
                    const schemaError = new Error(
                        `Schema version mismatch detected (${pgFailure.message}). Run migrations before startup.`,
                    );
                    schemaError.code = 'SCHEMA_VERSION_MISMATCH';
                    throw schemaError;
                }

                logger.warn('PostgreSQL configured but connection failed — falling back to file-based storage.');
            } catch (error) {
                if (error.code === 'SCHEMA_VERSION_MISMATCH') {
                    throw error;
                }
                logger.warn('PostgreSQL connection failed:', error.message);
            }
        }

        try {
            this.db = new FileStorage();
            this.connectionType = 'file';
            this.degradedReason = null;
            this.useFallback = false;
            const info = this.db.getInfo();
            logger.info(`✅ File-based storage initialized - data dir: ${info.dataDir}`);
            this.initialized = true;
            return;
        } catch (error) {
            logger.error('File-based storage failed to initialize:', error.message);
        }

        this.db = new MemoryStorage();
        this.useFallback = true;
        this.connectionType = 'memory';
        this.degradedReason = 'FILE_STORAGE_UNAVAILABLE';
        logger.warn('⚠️ DATABASE DEGRADED MODE ENABLED - Using in-memory storage (data will be lost on restart)');
        logger.warn('⚠️ Check disk permissions for the data directory and restart the bot when fixed');
        this.initialized = true;
        this.degradedModeWarningShown = true;
    }

    // Flush any pending file-storage writes. Safe to call regardless of which
    // backend is active — a no-op for Postgres/memory.
    flush() {
        if (typeof this.db?.flushAll === 'function') {
            this.db.flushAll();
        }
    }

    async set(key, value, ttl = null) {
        if (this.useFallback) {
            logger.debug(`[DEGRADED] Writing to memory: ${key}`);
        }

        if (typeof key === 'string' && /^guild:[^:]+:config$/.test(key)) {
            const guildId = key.split(':')[1];
            validateGuildConfigOrThrow(value, {
                guildId,
                errorCode: 'VALIDATION_FAILED',
            });
        }

        return this.db.set(key, value, ttl);
    }

    // Refuse to confirm a write backed by degraded/in-memory storage.
    async setDurably(key, value) {
        if (!this.isAvailable()) return false;
        if (typeof this.db.setDurably === 'function') {
            if (typeof key === 'string' && /^guild:[^:]+:config$/.test(key)) {
                validateGuildConfigOrThrow(value, { guildId: key.split(':')[1], errorCode: 'VALIDATION_FAILED' });
            }
            return this.db.setDurably(key, value);
        }
        if (this.connectionType === 'postgresql') return this.set(key, value);
        return false;
    }

    async get(key, defaultValue = null, options) {
        return this.db.get(key, defaultValue, options);
    }

    async delete(key) {
        if (this.useFallback) {
            logger.debug(`[DEGRADED] Deleting from memory: ${key}`);
        }
        return this.db.delete(key);
    }

    async list(prefix) {
        return this.db.list(prefix);
    }

    async exists(key) {
        if (this.db.exists) {
            return this.db.exists(key);
        }
        const value = await this.db.get(key);
        return value !== null;
    }

    async increment(key, amount = 1) {
        if (this.useFallback) {
            logger.debug(`[DEGRADED] Incrementing in memory: ${key}`);
        }
        if (this.db.increment) {
            return this.db.increment(key, amount);
        }
        const current = await this.db.get(key, 0);
        const newValue = current + amount;
        await this.db.set(key, newValue);
        return newValue;
    }

    async decrement(key, amount = 1) {
        if (this.useFallback) {
            logger.debug(`[DEGRADED] Decrementing in memory: ${key}`);
        }
        if (this.db.decrement) {
            return this.db.decrement(key, amount);
        }
        const current = await this.db.get(key, 0);
        const newValue = current - amount;
        await this.db.set(key, newValue);
        return newValue;
    }

    isDegraded() {
        return this.useFallback;
    }

    isAvailable() {
        return this.db && !this.useFallback;
    }

    getStatus() {
        return {
            initialized: this.initialized,
            connectionType: this.connectionType,
            isDegraded: this.useFallback,
            isAvailable: this.isAvailable(),
            degradedReason: this.degradedReason,
        };
    }

    getConnectionType() {
        return this.connectionType;
    }
}

export const db = new DatabaseWrapper();

// Last-resort safety net: flush pending file-storage writes on any process
// exit path, including ones that don't go through the bot's graceful
// shutdown() (e.g. a supervisor sending SIGKILL's cousin signals aside,
// this at least covers normal process.exit() calls elsewhere in the app).
process.on('exit', () => db.flush());

export async function initializeDatabase() {
    try {
        logger.info('Initializing Database (PostgreSQL if configured > File-based > Memory fallback)...');
        await db.initialize();
        logger.info('✅ Database initialized');
        return { db };
    } catch (error) {
        logger.error('❌ Database Initialization Error:', error);

        if (error.code === 'SCHEMA_VERSION_MISMATCH') {
            throw error;
        }

        return { db };
    }
}

export async function getFromDb(key, defaultValue = null) {
    try {
        const value = await db.get(key);
        return value === null ? defaultValue : value;
    } catch (error) {
        logger.error(`Error getting value for key ${key}:`, error);
        return defaultValue;
    }
}

export async function setInDb(key, value, ttl = null) {
    try {
        await db.set(key, value, ttl);
        return true;
    } catch (error) {
        logger.error(`Error setting value for key ${key}:`, error);
        return false;
    }
}

export async function deleteFromDb(key) {
    try {
        await db.delete(key);
        return true;
    } catch (error) {
        logger.error(`Error deleting key ${key}:`, error);
        return false;
    }
}
