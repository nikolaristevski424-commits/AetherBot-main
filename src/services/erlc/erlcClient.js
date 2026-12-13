// erlcClient.js
//
// Low-level HTTP client for the ER:LC (Emergency Response: Liberty County)
// Private Server API, run by PRC (Police Roleplay Community).
//
// Reference: https://apidocs.erlc.gg  (v2, OpenAPI spec at
// https://api.erlc.gg/internal/docs/apispec.v2.json, checked directly
// against the source before writing this).
//
// Key behavioral rules from the docs this client exists to respect:
// - Auth is a per-server "server-key" header, one key per ER:LC private
//   server (i.e. per Discord guild, in our case).
// - POST /v2/server/command is limited to 1 request per 5 seconds per
//   server-key — enforced here client-side so we never even send a request
//   that we know will be rejected.
// - On 429, the docs are explicit: stop sending immediately and wait the
//   full Retry-After duration. Ignoring that risks an infrastructure-level
//   IP block that needs a manual support ticket to lift — so this client
//   hard-fails closed rather than retrying past a 429.
// - Repeated requests with a bad server-key risk an IP ban. After a small
//   number of consecutive auth failures for a given key, this client stops
//   trying that key entirely until the caller explicitly resets it (e.g.
//   after the user re-runs /erlc setup with a new key).

import { logger } from '../../utils/logger.js';

const BASE_URL = process.env.ERLC_API_BASE_URL || 'https://api.erlc.gg';
const COMMAND_COOLDOWN_MS = 5000; // 1 request / 5s per server-key, per the docs
const MAX_CONSECUTIVE_AUTH_FAILURES = 3;

// Error codes from https://apidocs.erlc.gg/error-codes.md
const AUTH_ERROR_CODES = new Set([2000, 2001, 2002, 2004]);
const APPLICATION_ERROR_CODES = new Set([2003, 2005]);
const SERVER_OFFLINE_CODES = new Set([3002]);
const RESTRICTED_CODES = new Set([4000, 4002, 4003, 9998]);
const OUTDATED_MODULE_CODE = 9999;

class ErlcApiError extends Error {
    constructor(message, { code = null, httpStatus = null, retryAfterMs = null, kind = 'unknown' } = {}) {
        super(message);
        this.name = 'ErlcApiError';
        this.code = code;
        this.httpStatus = httpStatus;
        this.retryAfterMs = retryAfterMs;
        // kind is one of: 'auth' | 'offline' | 'outdated_module' | 'rate_limited' | 'blocked' | 'network' | 'unknown'
        this.kind = kind;
    }
}

// Tracks per-server-key state (command cooldown + consecutive auth failures)
// across calls without the caller needing to manage it themselves.
class KeyState {
    constructor() {
        this.lastCommandAt = 0;
        this.commandInFlight = false;
        this.consecutiveAuthFailures = 0;
        this.blockedUntil = 0; // epoch ms; set after a 429 until Retry-After elapses
        this.applicationBlock = null;
    }
}

class ErlcClient {
    constructor() {
        this.globalBlockedUntil = 0;
        this.keyStates = new Map(); // serverKey -> KeyState
    }

    _stateFor(serverKey) {
        if (!this.keyStates.has(serverKey)) {
            this.keyStates.set(serverKey, new KeyState());
        }
        return this.keyStates.get(serverKey);
    }

    // Call after a server key is known-bad (setup rejected, or removed) so
    // stale state doesn't linger.
    forgetKey(serverKey) {
        this.keyStates.delete(serverKey);
    }

    isKeyBlocked(serverKey) {
        if (this.globalBlockedUntil > Date.now()) return true;
        const state = this.keyStates.get(serverKey);
        if (!state) return false;
        const appBlock = state.applicationBlock;
        if (appBlock && appBlock.key === process.env.ERLC_APPLICATION_KEY?.trim() && appBlock.retryAt > Date.now()) return true;
        if (state.consecutiveAuthFailures >= MAX_CONSECUTIVE_AUTH_FAILURES) return true;
        if (state.blockedUntil && Date.now() < state.blockedUntil) return true;
        return false;
    }

    async _request(method, path, { serverKey, query = null, body = null, isCommand = false } = {}) {
        if (!serverKey) {
            throw new ErlcApiError('No server key provided.', { kind: 'auth' });
        }

        const state = this._stateFor(serverKey);
        const applicationKey = process.env.ERLC_APPLICATION_KEY?.trim();
        const appBlock = state.applicationBlock;
        if (appBlock && appBlock.key === applicationKey && appBlock.retryAt > Date.now()) {
            throw new ErlcApiError('Check the PRC application authorization on the bot host.', {
                kind: 'application_required', code: appBlock.code, retryAfterMs: appBlock.retryAt - Date.now(),
            });
        }

        if (state.consecutiveAuthFailures >= MAX_CONSECUTIVE_AUTH_FAILURES) {
            throw new ErlcApiError(
                'This server key has failed authentication repeatedly and has been paused to avoid an IP ban. Re-run setup with a fresh key.',
                { kind: 'auth' },
            );
        }

        const blockedUntil = Math.max(state.blockedUntil, this.globalBlockedUntil);
        if (Date.now() < blockedUntil) {
            throw new ErlcApiError(
                `Rate limited — try again in ${Math.ceil((blockedUntil - Date.now()) / 1000)}s.`,
                { kind: 'rate_limited', retryAfterMs: blockedUntil - Date.now() },
            );
        }

        if (isCommand) {
            const sinceLast = Date.now() - state.lastCommandAt;
            if (state.commandInFlight || sinceLast < COMMAND_COOLDOWN_MS) {
                const retryAfterMs = Math.max(state.commandInFlight ? 1000 : 0, COMMAND_COOLDOWN_MS - sinceLast);
                throw new ErlcApiError(
                    'ER:LC allows one in-game command every five seconds per server.',
                    { kind: 'rate_limited', retryAfterMs },
                );
            }
        }

        const url = new URL(path, BASE_URL);
        if (query) {
            for (const [key, value] of Object.entries(query)) {
                if (value !== undefined && value !== null) {
                    url.searchParams.set(key, String(value));
                }
            }
        }

        const headers = { 'server-key': serverKey, Accept: 'application/json' };
        if (applicationKey) headers.Authorization = applicationKey;
        if (body) headers['Content-Type'] = 'application/json';

        let response;
        if (isCommand) {
            state.lastCommandAt = Date.now();
            state.commandInFlight = true;
        }
        try {
            response = await fetch(url, {
                method,
                headers,
                redirect: 'error',
                signal: AbortSignal.timeout(6500),
                body: body ? JSON.stringify(body) : undefined,
            });
        } catch (networkError) {
            logger.error(`[ERLC] Network error calling ${method} ${path}: ${networkError.message}`);
            throw new ErlcApiError(`Could not reach the ER:LC API: ${networkError.message}`, { kind: 'network' });
        } finally {
            if (isCommand) state.commandInFlight = false;
        }

        if (response.status === 429) {
            const now = Date.now();
            const header = response.headers.get('Retry-After');
            const seconds = Number(header);
            let retryAfterMs;
            if (header && Number.isFinite(seconds) && seconds >= 0) retryAfterMs = Math.max(1000, seconds * 1000);
            else if (header && Number.isFinite(Date.parse(header))) retryAfterMs = Math.max(1000, Date.parse(header) - now);
            if (!retryAfterMs) {
                // Pause other calls while checking the PRC body for a missing header.
                this.globalBlockedUntil = Math.max(this.globalBlockedUntil, now + 10_000);
                const payload = await response.json().catch(() => null);
                const delay = Number(payload?.retry_after);
                retryAfterMs = Number.isFinite(delay) ? Math.max(10_000, delay * 1000) : 10_000;
            }
            state.blockedUntil = Math.max(state.blockedUntil, now + retryAfterMs);
            this.globalBlockedUntil = Math.max(this.globalBlockedUntil, state.blockedUntil);
            logger.warn(`[ERLC] Rate limited on ${path} — backing off ${retryAfterMs}ms per Retry-After.`);
            throw new ErlcApiError('Rate limited by the ER:LC API.', {
                kind: 'rate_limited', httpStatus: 429, retryAfterMs: this.globalBlockedUntil - now,
            });
        }

        let payload = null;
        try {
            const text = await response.text();
            payload = text ? JSON.parse(text) : null;
        } catch {
            // Non-JSON body — fall through with payload = null; handled below per status.
        }

        const code = /^\d+$/.test(String(payload?.code)) ? Number(payload.code) : null;
        const errorInfo = { code, httpStatus: response.status };
        if (!response.ok && APPLICATION_ERROR_CODES.has(code)) {
            const retryAfterMs = 15 * 60_000;
            state.applicationBlock = { key: applicationKey, code, retryAt: Date.now() + retryAfterMs };
            throw new ErlcApiError('Check the PRC application authorization on the bot host.', {
                ...errorInfo, kind: 'application_required', retryAfterMs,
            });
        }
        if (!response.ok && RESTRICTED_CODES.has(code)) {
            throw new ErlcApiError('PRC does not allow this operation.', { ...errorInfo, kind: 'restricted' });
        }
        if (!response.ok && code === 3001) {
            throw new ErlcApiError('PRC rejected the command syntax.', { ...errorInfo, kind: 'invalid_command' });
        }
        if (response.status === 401 || response.status === 403) {
            state.consecutiveAuthFailures += 1;
            throw new ErlcApiError(
                AUTH_ERROR_CODES.has(code)
                    ? 'This server key is invalid, expired, or banned from the API.'
                    : 'Unauthorized.',
                { ...errorInfo, kind: 'auth' },
            );
        }

        if (response.ok) {
            if (method === 'GET' && !payload) throw new ErlcApiError('PRC returned no usable snapshot.', { kind: 'invalid_snapshot' });
            state.consecutiveAuthFailures = 0;
            return payload;
        }

        logger.warn(`[ERLC] ${method} ${path} failed: HTTP ${response.status}, code=${code}`);

        if (SERVER_OFFLINE_CODES.has(code)) {
            throw new ErlcApiError('The private server is currently offline (no players in-game).', {
                ...errorInfo, kind: 'offline',
            });
        }

        if (code === OUTDATED_MODULE_CODE) {
            throw new ErlcApiError(
                'The ER:LC in-game module is out of date. Ask staff to have everyone leave and rejoin the private server, then try again.',
                { ...errorInfo, kind: 'outdated_module' },
            );
        }

        throw new ErlcApiError(`ER:LC API returned HTTP ${response.status}`, errorInfo);
    }

    /**
     * Fetch server status. `include` is an array of any of:
     * Players, Staff, JoinLogs, Queue, KillLogs, CommandLogs, ModCalls,
     * EmergencyCalls, Vehicles
     */
    async getServer(serverKey, include = []) {
        const query = {};
        for (const field of include) {
            query[field] = 'true';
        }
        return this._request('GET', '/v2/server', { serverKey, query });
    }

    /** Run an in-game command as virtual server management. */
    async runCommand(serverKey, command) {
        if (!command || typeof command !== 'string') {
            throw new ErlcApiError('A command string is required.', { kind: 'unknown' });
        }
        return this._request('POST', '/v2/server/command', {
            serverKey,
            body: { command },
            isCommand: true,
        });
    }
}

export const erlcClient = new ErlcClient();
export { ErlcClient, ErlcApiError };
