import { randomUUID } from 'node:crypto';
import { db } from '../utils/database.js';
import { Mutex } from '../utils/mutex.js';
import { checkedText, ControlError, discordId } from './siteControlService.js';

export const APPLICATION_KEY = 'site:applications';
const roles = new Set(['staff', 'moderator', 'developer']);
const open = new Set(['submitted', 'under-review', 'needs-follow-up']);
const closed = new Set(['accepted', 'declined']);
const decision = new Set(['under-review', 'needs-follow-up', ...closed]);
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hour = 3_600_000;
const maxItems = 250;
const retentionMs = 90 * 24 * hour;
const storageFailure = () => new ControlError(503, 'Application storage is unavailable. Try again later.');

function applicantView(record) {
    const { id, role, status, createdAt, updatedAt, note, revision } = record;
    return { id, role, status, createdAt, updatedAt, revision, reviewNote: note };
}

function reviewerView(record) {
    const { id, applicantId, role, status, createdAt, updatedAt, timezone, experience, scenario, portfolio, note, revision } = record;
    return { id, applicantId, role, status, createdAt, updatedAt, timezone, experience, scenario, portfolio, note, revision };
}

function principal(userId) {
    if (typeof userId !== 'string' || !discordId.test(userId)) throw new ControlError(403, 'A Discord account is required.');
}

function formatPortfolio(value) {
    if (value === undefined || value === '') return '';
    if (typeof value !== 'string') throw new ControlError(400, 'Use a public HTTPS portfolio link or leave it blank.');
    const clean = checkedText(value, 240, 0);
    if (!clean) return '';
    let url;
    try { url = new URL(clean); } catch { throw new ControlError(400, 'Use a public HTTPS portfolio link or leave it blank.'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 240) {
        throw new ControlError(400, 'Use a public HTTPS portfolio link or leave it blank.');
    }
    return url.href;
}

function validKeys(body, allowed) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !allowed.includes(key))) {
        throw new ControlError(400, 'Use the supported application fields.');
    }
}

function prepareApplication(body) {
    validKeys(body, ['role', 'timezone', 'experience', 'scenario', 'portfolio']);
    if (!roles.has(body.role)) throw new ControlError(400, 'Choose an available application role.');
    if (body.role !== 'developer' && body.portfolio !== undefined && body.portfolio !== '') {
        throw new ControlError(400, 'Only Developer applications use a portfolio link.');
    }
    return {
        role: body.role,
        timezone: checkedText(body.timezone, 120),
        experience: checkedText(body.experience, 500),
        scenario: checkedText(body.scenario, 500),
        portfolio: formatPortfolio(body.portfolio),
    };
}

async function load() {
    if (!db.isAvailable()) throw storageFailure();
    let saved;
    try { saved = await db.get(APPLICATION_KEY, null, { throwOnError: true }); }
    catch { throw storageFailure(); }
    if (saved === null) return [];
    if (saved?.version !== 1 || !Array.isArray(saved.records) || saved.records.length > maxItems) throw storageFailure();
    if (saved.records.some(r => !r || !idPattern.test(r.id ?? '') || !discordId.test(r.applicantId ?? '') ||
        !roles.has(r.role) || !(open.has(r.status) || closed.has(r.status)) ||
        !Number.isSafeInteger(r.revision) || r.revision < 0 ||
        !Number.isFinite(Date.parse(r.createdAt)) || !Number.isFinite(Date.parse(r.updatedAt)))) throw storageFailure();
    return saved.records;
}

function retained(records, now) {
    return records.filter(r => !closed.has(r.status) || now - Date.parse(r.updatedAt) < retentionMs);
}

async function save(records) {
    try {
        if (await db.setDurably(APPLICATION_KEY, { version: 1, records }) !== true) throw storageFailure();
    } catch { throw storageFailure(); }
}

export async function listOwnApplications(userId) {
    principal(userId);
    return retained(await load(), Date.now()).filter(record => record.applicantId === userId).map(applicantView);
}

export async function submitApplication(userId, body) {
    principal(userId);
    const fields = prepareApplication(body);
    return Mutex.runExclusive(APPLICATION_KEY, async () => {
        const now = Date.now();
        const records = retained(await load(), now);
        const pending = records.find(r => r.applicantId === userId && r.role === fields.role && open.has(r.status));
        if (pending) return { application: applicantView(pending), duplicate: true };
        if (records.some(r => r.applicantId === userId && r.role === fields.role && now - Date.parse(r.updatedAt) < 24 * hour)) {
            throw new ControlError(429, 'Wait 24 hours after a decision before reapplying for the same role.');
        }
        if (records.length >= maxItems) throw new ControlError(503, 'The application queue is full. Try again later.');
        const at = new Date(now).toISOString();
        const record = { id: randomUUID(), applicantId: userId, ...fields, status: 'submitted', createdAt: at, updatedAt: at,
            note: '', revision: 0, reviewerId: null };
        await save([record, ...records]);
        return { application: applicantView(record), duplicate: false };
    });
}

export async function listApplicationsForReview() {
    return retained(await load(), Date.now()).map(reviewerView);
}

export async function updateApplicationReview(userId, body) {
    principal(userId);
    validKeys(body, ['id', 'status', 'note', 'revision']);
    if (typeof body.id !== 'string' || !idPattern.test(body.id) || !decision.has(body.status) ||
        ('revision' in body && (!Number.isSafeInteger(body.revision) || body.revision < 0))) {
        throw new ControlError(400, 'Choose a valid application and review status.');
    }
    if ('note' in body && typeof body.note !== 'string') throw new ControlError(400, 'Enter a short applicant-visible note.');
    const note = checkedText(body.note ?? '', 500, 0);
    return Mutex.runExclusive(APPLICATION_KEY, async () => {
        const now = Date.now();
        const records = retained(await load(), now);
        const index = records.findIndex(r => r.id === body.id);
        if (index === -1) throw new ControlError(404, 'This application could not be found.');
        const saved = records[index];
        if (saved.applicantId === userId) throw new ControlError(403, 'Review another applicant’s submission.');
        if (saved.status === body.status && saved.note === note) return reviewerView(saved);
        if ('revision' in body && body.revision !== saved.revision) throw new ControlError(409, 'This application changed. Reload the review queue.');
        const record = { ...saved, status: body.status, note, reviewerId: userId, revision: saved.revision + 1,
            updatedAt: new Date(now).toISOString() };
        const next = [...records];
        next[index] = record;
        await save(next);
        return reviewerView(record);
    });
}
