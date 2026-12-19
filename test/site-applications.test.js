import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import express from 'express';

const one = '51000000000000021';
const two = '51000000000000022';
const reviewer = '51000000000000023';
const genericStaff = '51000000000000024';
const access = new Set([reviewer]);
const fields = { role: 'staff', timezone: 'UTC', experience: 'A private answer', scenario: 'No contact details' };
let server, origin, directory, db, ApplicationKey, FileStorage;

before(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'aether-application-test-'));
    process.env.DATA_DIR = directory;
    for (const env of ['POSTGRES_URL', 'DATABASE_URL', 'POSTGRES_HOST']) delete process.env[env];
    ({ FileStorage } = await import('../src/utils/fileStorage.js'));
    ({ db } = await import('../src/utils/database.js'));
    ({ APPLICATION_KEY: ApplicationKey } = await import('../src/services/siteApplicationService.js'));
    await db.initialize();
    const { mountApplicationRoutes } = await import('../src/web/siteApplicationRoutes.js');
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        // Harness sets a fake principal where the real signed bridge supplies req.siteUserId.
        const user = req.get('x-test-user');
        if (!/^\d{17,20}$/.test(user || '')) return res.sendStatus(401);
        req.siteUserId = user;
        req.siteBody = req.body || {};
        next();
    });
    mountApplicationRoutes(app, { canReview: async user => access.has(user) });
    app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
    await new Promise(resolve => { server = app.listen(0, '127.0.0.1', resolve); });
    origin = 'http://127.0.0.1:' + server.address().port;
});
after(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    db?.flush();
    if (directory) await rm(directory, { recursive: true, force: true });
});
function send(user, route, body) {
    return fetch(origin + '/applications/' + route, {
        method: body ? 'POST' : 'GET',
        headers: { ...(user && { 'x-test-user': user }), ...(body && { 'Content-Type': 'application/json' }) },
        ...(body && { body: JSON.stringify(body) }),
    });
}

test('authenticated submission is durable and duplicate-safe; only the owning applicant can read its status', async () => {
    assert.equal((await send(null, 'mine')).status, 401);
    assert.equal((await send(one, 'mine', { ...fields, applicantId: two })).status, 400);
    const concurrent = await Promise.all([send(one, 'mine', fields), send(one, 'mine', fields)]);
    assert.deepEqual(concurrent.map(res => res.status).sort(), [200, 201]);
    const payloads = await Promise.all(concurrent.map(res => res.json()));
    const id = payloads[0].application.id;
    assert.equal(payloads[1].application.id, id);
    assert.deepEqual(payloads.map(x => x.duplicate).sort(), [false, true]);
    assert.equal(payloads[0].application.status, 'submitted');
    assert.equal(payloads[0].application.reviewNote, '');
    assert.equal(payloads[0].application.experience, undefined);
    const separateReader = new FileStorage(directory);
    const saved = await separateReader.get(ApplicationKey, null, { throwOnError: true });
    assert.equal(saved.records[0].id, id);
    assert.equal(saved.records[0].applicantId, one);
    assert.equal((await stat(path.join(directory, '_site_applications.json'))).mode & 0o777, 0o600);
    const other = await send(two, 'mine');
    assert.equal(other.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await other.json(), { applications: [] });
    assert.equal((await (await send(one, 'mine')).json()).applications[0].id, id);
});

test('only explicitly authorized reviewers can see answers and make decisions without granting site access', async () => {
    for (const user of [one, two, genericStaff]) {
        assert.equal((await send(user, 'review')).status, 403);
        assert.equal((await send(user, 'review', { id: 'forged', status: 'accepted' })).status, 403);
    }
    const review = await send(reviewer, 'review');
    assert.equal(review.headers.get('cache-control'), 'no-store');
    const [application] = (await review.json()).applications;
    assert.equal(application.applicantId, one);
    assert.equal(application.experience, fields.experience);
    assert.equal(application.revision, 0);
    const tried = await send(reviewer, 'review', { id: application.id, status: 'submitted' });
    assert.equal(tried.status, 400);
    const next = await send(reviewer, 'review', { id: application.id, status: 'needs-follow-up', note: 'Please share more context.', revision: 0 });
    assert.equal(next.status, 200);
    const { application: changed } = await next.json();
    assert.equal(changed.revision, 1);
    assert.equal(changed.note, 'Please share more context.');
    assert.equal(changed.reviewerId, undefined);
    assert.equal((await send(reviewer, 'review', { id: application.id, status: 'accepted', revision: 0 })).status, 409);
    const accepted = await send(reviewer, 'review', { id: application.id, status: 'accepted', note: 'Accepted.', revision: 1 });
    assert.equal(accepted.status, 200);
    const mine = (await (await send(one, 'mine')).json()).applications;
    assert.equal(mine[0].status, 'accepted');
    assert.equal(mine[0].reviewNote, 'Accepted.');
    assert.equal(mine[0].applicantId, undefined);
    assert.equal(mine[0].experience, undefined);
    assert.equal((await send(one, 'mine', fields)).status, 429);
    assert.equal((await send(one, 'review')).status, 403);
    assert.equal(await db.get('site:control'), null);
    access.delete(reviewer);
    assert.equal((await send(reviewer, 'review')).status, 403);
    access.add(reviewer);
});

test('invalid or oversized answers do not write and unavailable storage fails closed', async t => {
    const bad = [
        { ...fields, role: '__proto__' },
        { ...fields, timezone: 'A'.repeat(121) },
        { ...fields, experience: ' ' },
        { ...fields, scenario: 'A'.repeat(501) },
        { ...fields, role: 'developer', portfolio: 'javascript:alert(1)' },
        { ...fields, portfolio: 'https://example.org/somewhere' },
    ];
    for (const item of bad) assert.equal((await send(two, 'mine', item)).status, 400);
    await t.test('storage availability is checked for reads', async t2 => {
        t2.mock.method(db, 'isAvailable', () => false);
        assert.equal((await send(two, 'mine')).status, 503);
        assert.equal((await send(reviewer, 'review')).status, 503);
    });
    await t.test('disk failure never acknowledges an application', async t2 => {
        t2.mock.method(db, 'setDurably', async () => { throw new Error('sensitive path not returned'); });
        const three = '51000000000000025';
        const fail = await send(three, 'mine', fields);
        assert.equal(fail.status, 503);
        assert.doesNotMatch(JSON.stringify(await fail.json()), /sensitive path/);
        assert.deepEqual((await (await send(three, 'mine')).json()).applications, []);
    });
});

test('a broken persistent shard fails closed without exposing or replacing its contents', async () => {
    const badDir = await mkdtemp(path.join(os.tmpdir(), 'aether-applications-corrupt-'));
    try {
        const file = path.join(badDir, '_site_applications.json');
        await writeFile(file, 'broken shard', { mode: 0o600 });
        const storage = new FileStorage(badDir);
        await assert.rejects(storage.get(ApplicationKey, null, { throwOnError: true }));
        await assert.rejects(storage.setDurably(ApplicationKey, { version: 1, records: [] }));
        assert.equal((await stat(file)).size, 'broken shard'.length);

        const failedDir = path.join(badDir, 'write-failure');
        const failStorage = new FileStorage(failedDir);
        assert.equal(await failStorage.setDurably(ApplicationKey, { version: 1, records: [] }), true);
        const failFile = path.join(failedDir, '_site_applications.json');
        await rm(failFile);
        await mkdir(failFile);
        await assert.rejects(failStorage.setDurably(ApplicationKey, { version: 1, records: ['improper'] }));
        assert.deepEqual(await failStorage.get(ApplicationKey), { version: 1, records: [] });
    } finally {
        await rm(badDir, { recursive: true, force: true });
    }
});
