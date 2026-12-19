import { draftApplication } from './applications.js';

const form = document.querySelector('form.application-form[data-role]');
if (form) {
    const button = form.querySelector('[data-send-application]');
    const feedback = form.querySelector('[data-intake-feedback]');
    const draft = form.querySelector('[data-draft]');
    const section = document.querySelector('#application-submissions');
    const list = document.querySelector('#applicationMine');
    const statuses = Object.freeze({ submitted:'Submitted', 'under-review':'Under review', 'needs-follow-up':'Needs follow-up', accepted:'Accepted', declined:'Declined' });
    const roles = Object.freeze({ staff:'Staff', moderator:'Moderator', developer:'Developer' });
    const label = (map, key) => Object.hasOwn(map,key) ? map[key] : 'Unknown';
    function showHistory(items) {
        list.replaceChildren();
        for (const item of items.slice(0,12)) {
            const row = document.createElement('article');
            const summary = document.createElement('strong');
            summary.textContent = label(roles,item.role) + ' • ' + label(statuses,item.status);
            row.append(summary);
            if (item.reviewNote || item.note) {
                const note = document.createElement('p');
                note.textContent = item.reviewNote || item.note;
                row.append(note);
            }
            list.append(row);
        }
        section.hidden = !items.length;
    }
    async function request(data) {
        const res = await fetch('/api/gateway?route=applications%2Fmine', {
            cache:'no-store', ...(data && { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data) }),
        });
        const value = await res.json().catch(()=>({}));
        if (!res.ok) throw new Error(res.status === 404 ? 'Online submissions aren’t available yet. Use a private Discord ticket.' : value.error || 'Online submission is unavailable right now. Use a private Discord ticket.');
        return value;
    }
    async function refresh() {
        const result = await request();
        if (!Array.isArray(result.applications)) throw new Error('Online submissions aren’t available right now.');
        showHistory(result.applications);
        button.hidden = false;
    }
    void refresh().catch(() => {
        button.hidden = true;
        feedback.textContent = 'Online submissions aren’t available right now. You can copy this draft into a private Discord ticket.';
    });
    button.addEventListener('click', async () => {
        if (!form.reportValidity() || !draft.value) return;
        const answers = Object.fromEntries(Array.from(form.querySelectorAll('[data-field]'), entry => [entry.dataset.field, entry.value]));
        let prepared;
        try { prepared = draftApplication(form.dataset.role, answers); }
        catch (error) { feedback.textContent = error.message; return; }
        if (draft.value !== prepared) { feedback.textContent = 'Prepare a new preview before submitting.'; return; }
        if (!window.confirm('Submit this application privately to the Aether review team?')) return;
        button.disabled = true;
        try {
            const { application, duplicate } = await request({
                role: form.dataset.role, timezone:answers.timezone, experience:answers.experience, scenario:answers.scenario, portfolio:answers.portfolio,
            });
            if (!application?.id) throw new Error('Aether did not confirm a submission. Check your application status before retrying.');
            showHistory([application]);
            form.reset();
            form.querySelector('[data-preview]').hidden = true;
            const notice = form.querySelector('[data-feedback]');
            notice.textContent = duplicate ? 'You already have an application in the queue for this role. Check its status on this page.' : 'Application submitted. Your status is available on this page.';
            await refresh().catch(()=>{});
        } catch (error) { feedback.textContent = error.message; }
        finally { button.disabled = false; }
    });
}
