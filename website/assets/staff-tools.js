const byId = id => document.getElementById(id);
const area = document.body.dataset.staffTool;
const notice = byId('staffToolNotice');
const root = byId('staffToolRoot');
const roles = { staff: 'Staff', moderator: 'Moderator', developer: 'Developer' };
const statuses = { submitted: 'Submitted', 'under-review': 'Under review', 'needs-follow-up': 'Needs follow-up', accepted: 'Accepted', declined: 'Declined' };
const pages = { all: 'Entire public website', apply: 'Applications', blog: 'Public blog', docs: 'Setup guide', cad: 'CAD gateway', 'team-panel': 'Staff workspace' };
const title = (names, key) => Object.hasOwn(names, key) ? names[key] : String(key || 'Unknown');
const time = value => { const date = new Date(value); return Number.isFinite(date.valueOf()) ? date.toLocaleString() : 'Unknown date'; };
function node(tag, text, cls) {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (cls) n.className = cls;
    return n;
}
function button(text, fn) {
    const b = node('button', text, 'btn btn-ghost btn-small');
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
}
async function gate(route, body) {
    const response = await fetch('/api/gateway?' + new URLSearchParams({ route }), {
        cache: 'no-store', ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(response.status === 404 ? 'This tool is not available on the connected bot yet.' : data.error || 'Could not complete the request.');
    return data;
}
const show = message => { notice.textContent = message; };
const fail = error => show(error?.message || 'Could not complete the request.');
function submitWith(form, action) {
    form.addEventListener('submit', async event => {
        event.preventDefault();
        const buttons = [...form.querySelectorAll('button[type=submit]')];
        if (buttons.some(b => b.disabled)) return;
        buttons.forEach(b => { b.disabled = true; });
        try { await action(event.submitter); } catch (error) { fail(error); }
        finally { buttons.forEach(b => { b.disabled = false; }); }
    });
}
const field = (form, name) => form.elements.namedItem(name);

async function reviews() {
    const queue = byId('applicationQueue'), roleFilter = byId('reviewRole'), statusFilter = byId('reviewStatus');
    const details = byId('applicationDetails'), heading = byId('selectedApplication'), form = byId('reviewApplication');
    let all = [], active = null;
    function paintDetails() {
        const item = all.find(app => app.id === active);
        if (!item) {
            heading.textContent = 'Select an application';
            details.replaceChildren(node('p', 'Choose a submission to read it and record a decision.'));
            form.hidden = true;
            return;
        }
        heading.textContent = title(roles, item.role) + ' application';
        const list = node('dl', undefined, 'staff-tool-answers');
        const entries = [
            ['Discord user ID', item.applicantId], ['Received', time(item.createdAt)], ['Current status', title(statuses, item.status)],
            ['Availability', item.timezone], ['Relevant experience', item.experience], ['Scenario response', item.scenario],
            ...(item.portfolio ? [['Portfolio URL', item.portfolio]] : []),
        ];
        for (const [label, value] of entries) list.append(node('dt', label), node('dd', value || 'Not provided'));
        details.replaceChildren(list);
        field(form, 'status').value = item.status === 'submitted' ? 'under-review' : item.status;
        field(form, 'note').value = item.note || '';
        form.hidden = false;
    }
    function paintQueue() {
        const filtered = all.filter(item => (!roleFilter.value || roleFilter.value === item.role) && (!statusFilter.value || statusFilter.value === item.status));
        queue.replaceChildren(...filtered.map(item => {
            const b = button(title(roles, item.role) + ' • ' + title(statuses, item.status) + ' • ' + time(item.createdAt), () => {
                active = item.id; paintQueue(); paintDetails();
                heading.tabIndex = -1; heading.focus();
            });
            b.setAttribute('aria-pressed', String(item.id === active));
            return b;
        }));
        if (!filtered.length) queue.append(node('p', all.length ? 'No applications match these filters.' : 'No applications have been submitted yet.'));
    }
    async function refresh() {
        const data = await gate('applications/review');
        if (!Array.isArray(data.applications)) throw new Error('The connected bot returned an invalid queue.');
        all = data.applications;
        paintQueue(); paintDetails();
        root.hidden = false;
        show(all.length ? all.length + ' application' + (all.length === 1 ? ' in the queue.' : 's in the queue.') : 'Queue is up to date.');
    }
    for (const filter of [roleFilter,statusFilter]) filter.addEventListener('change', paintQueue);
    byId('refreshApplications').addEventListener('click', () => { void refresh().catch(fail); });
    submitWith(form, async () => {
        const item = all.find(app => app.id === active);
        if (!item) return;
        const status = field(form, 'status').value;
        if (['accepted','declined'].includes(status) && !window.confirm('Save ' + title(statuses, status).toLowerCase() + ' as the decision? The applicant can see your note.')) return;
        await gate('applications/review', { id: item.id, status, note: field(form,'note').value, revision: item.revision });
        await refresh();
        show('Decision saved. Staff access was not changed.');
    });
    await refresh();
}

async function publishing() {
    const articleForm = byId('staffArticle'), availability = byId('staffAvailability');
    const library = byId('staffArticleList'), pausedList = byId('staffPausedPages');
    let current;
    function edit(item) {
        articleForm.reset();
        if (item) for (const name of ['id','revision','title','summary','category','text']) field(articleForm,name).value = item[name] ?? '';
        field(articleForm,'title').focus();
    }
    function selectPage(page) {
        field(availability,'page').value = page;
        field(availability,'message').value = current.maintenance?.[page]?.message ?? '';
    }
    async function refresh(announce = true) {
        current = await gate('site/publishing');
        const publish = current.permissions?.publishing === true, maintenance = current.permissions?.maintenance === true;
        if (!publish && !maintenance) throw new Error('Publishing access has not been granted to this account.');
        byId('authoringTools').hidden = !publish;
        byId('availabilityTools').hidden = !maintenance;
        if (publish) {
            const articles = current.articles || [];
            library.replaceChildren(...articles.map(item => button(item.title + (item.published ? ' • Published' : ' • Draft'), () => edit(item))));
            if (!articles.length) library.append(node('p','No articles have been saved.'));
        }
        if (maintenance) {
            const select = field(availability,'page'), before = select.value;
            select.replaceChildren(new Option('Choose a page',''), ...(current.pages || []).map(key => new Option(title(pages,key),key)));
            selectPage((current.pages||[]).includes(before) ? before : '');
            const paused = Object.keys(current.maintenance || {});
            pausedList.replaceChildren(...paused.map(page => button(title(pages,page), () => { selectPage(page); select.focus(); })));
            if (!paused.length) pausedList.append(node('p','No pages in this workspace are paused.'));
        }
        root.hidden = false;
        if (announce) show('Workspace is up to date.');
    }
    byId('newStaffArticle').addEventListener('click', () => edit());
    field(availability,'page').addEventListener('change', event => selectPage(event.target.value));
    submitWith(articleForm, async (button) => {
        const fields = Object.fromEntries(new FormData(articleForm));
        const published = button?.value === 'publish';
        const existing = current.articles?.find(item => item.id === fields.id);
        const question = published ? 'Publish this article to the public blog?' : existing?.published ? 'Move this public article back to draft?' : '';
        if (question && !window.confirm(question)) return;
        await gate('site/publishing', { ...fields, action:'article', id: fields.id || null, revision: Number(fields.revision || 0), published });
        articleForm.reset();
        await refresh(false);
        show(published ? 'Article published.' : 'Draft saved.');
    });
    submitWith(availability, async (button) => {
        if (!button || !['pause','reopen'].includes(button.value)) return;
        const page = field(availability,'page').value;
        const pause = button.value === 'pause';
        if (!window.confirm((pause ? 'Pause ' : 'Reopen ') + title(pages,page) + '? This changes the public site.')) return;
        await gate('site/publishing', { action:'maintenance', page, enabled:pause, message:field(availability,'message').value });
        await refresh(false);
        show(title(pages,page) + (pause ? ' paused.' : ' reopened.'));
    });
    await refresh();
}
if (area === 'reviews') void reviews().catch(fail);
if (area === 'publishing') void publishing().catch(fail);
