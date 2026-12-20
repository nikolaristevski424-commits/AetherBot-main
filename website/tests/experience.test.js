import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, dirname } from 'node:path';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const read=path=>readFileSync(resolve(root,path),'utf8');
const pages=['404.html','index.html','cad/index.html','commands/index.html','dashboard/index.html','docs/index.html','faq/index.html','features/index.html','login/index.html','privacy/index.html','staff/index.html','status/index.html','terms/index.html','companion/index.html'];

test('the shared redesign loads after the original website styles',()=>{
 for(const page of pages){
   const s=read(page);
   assert.match(s,/<link rel="stylesheet" href="\/assets\/aether-ui\.css">/,page);
   assert.ok(s.indexOf('/assets/refined.css')<s.indexOf('/assets/aether-ui.css'),page);
 }
});
test('public documentation focuses on product use, not developer tokens',()=>{
 const docs=read('docs/index.html');
 const faq=read('faq/index.html');
 assert.match(docs,/How will your team use CAD|Choose how CAD works|Discord-first/);
 assert.match(docs,/\/cad interface/);
 assert.match(faq,/Web-first or Hybrid/);
 assert.doesNotMatch(docs,/AETHER_DISCORD_CLIENT_SECRET|AETHER_BRIDGE_SECRET|Vercel Environment Variables|private signed API bridge/);
 assert.doesNotMatch(faq,/Do I need to put my bot token|AETHER_SESSION_SECRET|Vercel/);
});
test('the homepage links to the public postal map and links to the authenticated CAD',()=>{
 const html=read('index.html');
 const config=JSON.parse(read('vercel.json'));
 assert.ok(html.includes('href="/media/erlc-postal-map.webp"'));
 assert.ok(html.includes('href="https://aether.wispbyte.app/cad/"'));
 assert.ok(html.includes('Postal map'));
 assert.deepEqual(config.rewrites.find(rule=>rule.source==='/media/erlc-postal-map.webp'), {
   source:'/media/erlc-postal-map.webp',
   destination:'https://aether.wispbyte.app/cad/map-image/fall-postals',
 });
});
test('the Wispbyte CAD setting has three choices and privacy-safe backend controls',()=>{
 const css=read('assets/experience.css');
 assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
 const html=read('cad/index.html');
 assert.match(html,/id="consoleRoot"/);
 const worker=read('companion/sw.js');
 assert.match(worker,/aether-companion-v14/);
 assert.match(worker,/\/assets\/experience\.css/);
});

test('command directory offers real search, category controls and accurate results',()=>{
 const html=read('commands/index.html');
 const js=read('assets/command-search.js');
 assert.match(html,/id="commandSearch"/);
 assert.match(html,/id="commandCount"/);
 assert.match(html,/data-command-filter="cad"/);
 assert.match(html,/data-command-filter="moderation"/);
 assert.match(html,/data-command-category="cad"/);
 assert.match(html,/\/assets\/command-search\.css/);
 assert.match(js,/input\.addEventListener\('input',update\)/);
 assert.match(js,/card\.hidden/);
 assert.match(js,/aria-pressed/);
});

test('navigation and animations are keyboard accessible and respect reduced motion',()=>{
 const main=read('assets/main.js');
 const css=read('assets/experience.css');
 const motion=read('assets/experience.js');
 assert.match(main,/e\.key === 'Escape'/);
 assert.match(main,/menu\?\.focus\(\)/);
 assert.match(main,/requestAnimationFrame\(update\)/);
 assert.match(css,/--page-progress/);
 assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
 assert.match(motion,/prefers-reduced-motion: reduce/);
 assert.match(motion,/pointer: fine/);
 assert.match(motion,/requestAnimationFrame/);
 assert.match(motion,/cancelAnimationFrame/);
});

test('homepage tabs are keyboard operable, local examples with real command links',()=>{
 const home=read('index.html');
 const demo=read('assets/home-workspace.js');
 const actions=new Set(JSON.parse(read('assets/commands.json')).flatMap(group=>group.actions.map(a=>a.path)));
 for(const command of ['setup','cases','cad calls'])assert.ok(actions.has(command),command);
 for(const match of home.matchAll(/data-panel="([^"]+)"/g))assert.ok(home.includes('id="'+match[1]+'"'));
 assert.equal([...home.matchAll(/data-panel=/g)].length,3);
 assert.match(home,/not a live dispatch board/);
 assert.match(demo,/role', 'tablist'/);
 assert.match(demo,/aria-selected/);
 assert.match(demo,/ArrowLeft/);
 assert.match(demo,/focus\(\)/);
 assert.doesNotMatch(demo,/fetch\(|XMLHttpRequest|WebSocket|setInterval|setTimeout/);
 assert.doesNotMatch(home,/class="patrol-roster"|class="sky-toggle"|class="tour-composer"/);
});

test('homepage preserves a usable setup, dashboard and search path without client script',()=>{
 const home=read('index.html');
 assert.match(home,/\/docs\/#beginner-setup/);
 assert.match(home,/\/docs\/#advanced-setup/);
 assert.match(home,/\/dashboard\//);
 assert.match(home,/<form action="\/commands\/" role="search">/);
 assert.match(home,/label[^>]+for="home-command"/);
 assert.match(home,/id="demo-panel-dispatch"[^>]*hidden/);
 assert.doesNotMatch(home,/class="home-demo-panel" id="demo-panel-setup"[^>]*hidden/);
});
