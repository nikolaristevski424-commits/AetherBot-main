import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const path = p => new URL('../' + p, import.meta.url);
const script = readFileSync(path('assets/login.js'), 'utf8');
async function entry(search, authenticated = false) {
  const elements = {
    '#loginNotice': { hidden: true },
    '#loginDestination': { hidden: true },
    '#discordSignIn': {},
    '#authTroubleshoot': { setAttribute() {} },
  };
  await runInNewContext(script, {
    document: { querySelector: id => elements[id] },
    location: { search },
    URLSearchParams,
    fetch: async url => Response.json(url === '/api/config' ? { oauthConfigured: true } : { authenticated }),
  });
  return elements;
}

test('Companion deep link stays on the Companion after sign-in', async () => {
  const search = '?next=%2Fcompanion%2F';
  const publicView = await entry(search);
  assert.equal(publicView['#discordSignIn'].href, '/api/auth/login?next=%2Fcompanion%2F');
  assert.equal(publicView['#loginDestination'].hidden, false);
  assert.match(publicView['#loginDestination'].textContent, /ER:LC Companion/);
  const signedIn = await entry(search, true);
  assert.equal(signedIn['#discordSignIn'].href, '/companion/');
  assert.equal(signedIn['#discordSignIn'].textContent, 'Open ER:LC Companion');
  assert.match(readFileSync(path('companion/companion.js'), 'utf8'), /href='\/login\/\?next=%2Fcompanion%2F'/);
});

test('CAD handoff still returns through the website and unknown destinations fall back to Dashboard', async () => {
  const cad = await entry('?next=%2Fapi%2Fauth%2Fcad%2F', true);
  assert.equal(cad['#discordSignIn'].href, '/api/auth/cad/');
  assert.match(cad['#loginDestination'].textContent, /Continue to CAD/);
  const invalid = await entry('?next=https%3A%2F%2Fexample.org');
  assert.equal(invalid['#discordSignIn'].href, '/api/auth/login?next=%2Fdashboard%2F');
  assert.equal(invalid['#loginDestination'].hidden, true);
});


test('sign-in retains each application role instead of sending applicants to the dashboard', async () => {
 for (const role of ['staff','moderator','developer']) {
  const next='/apply/'+role+'/', query=new URLSearchParams({next});
  const guest=await entry('?'+query);
  assert.equal(guest['#discordSignIn'].href,'/api/auth/login?'+query);
  assert.match(guest['#loginDestination'].textContent,/application/);
  const signed=await entry('?'+query,true);
  assert.equal(signed['#discordSignIn'].href,next);
 }
});
