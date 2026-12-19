import { rateLimit } from 'express-rate-limit';
import { ControlError } from '../services/siteControlService.js';
import { listApplicationsForReview, listOwnApplications, submitApplication, updateApplicationReview } from '../services/siteApplicationService.js';

const limit = max => rateLimit({
    windowMs: 60_000, limit: max, keyGenerator: req => req.siteUserId, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: 'Please wait before trying again.' },
});

export function mountApplicationRoutes(router, { canReview }) {
    const ownReads = limit(30);
    const submits = limit(6);
    const reviewReads = limit(30);
    const reviewWrites = limit(20);
    const json = (res, body, code = 200) => res.status(code).set('Cache-Control', 'no-store').json(body);
    async function requireReviewer(req, _res, next) {
        if (await canReview(req.siteUserId) !== true) throw new ControlError(403, 'Application review access is required.');
        next();
    }
    router.get('/applications/mine', ownReads, async (req, res) => {
        return json(res, { applications: await listOwnApplications(req.siteUserId) });
    });
    router.post('/applications/mine', submits, async (req, res) => {
        const result = await submitApplication(req.siteUserId, req.siteBody);
        return json(res, result, result.duplicate ? 200 : 201);
    });
    router.get('/applications/review', reviewReads, requireReviewer, async (_req, res) => {
        return json(res, { applications: await listApplicationsForReview() });
    });
    router.post('/applications/review', reviewWrites, requireReviewer, async (req, res) => {
        return json(res, { application: await updateApplicationReview(req.siteUserId, req.siteBody) });
    });
}
