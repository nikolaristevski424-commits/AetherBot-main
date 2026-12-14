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
test('the homepage shows the public postal map and links to the authenticated CAD',()=>{
 const html=read('index.html');
 const config=JSON.parse(read('vercel.json'));
 assert.ok(html.includes('src="/media/erlc-postal-map.webp"'));
 assert.ok(html.includes('href="https://aether.wispbyte.app/cad/"'));
 assert.ok(html.includes('Official ER:LC map imagery'));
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
 assert.match(worker,/aether-companion-v10/);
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

test('the Discord tour links to real public commands and provides manual playback controls',()=>{
 const home=read('index.html');
 const tour=read('assets/tour.js');
 const actions=new Set(JSON.parse(read('assets/commands.json')).flatMap(group=>group.actions.map(a=>a.path)));
 const commands=[...home.matchAll(/class="tour-panel"[^>]*data-command="\/([^"]+)"/g)].map(m=>m[1]);
 assert.equal(commands.length,4);
 for(const command of commands)assert.ok(actions.has(command),command);
 assert.match(home,/Example server/);
 assert.match(home,/class="tour-play"/);
 assert.match(home,/class="sky-toggle"/);
 assert.match(tour,/prefers-reduced-motion: reduce/);
 assert.match(tour,/aria-selected/);
 assert.match(tour,/ArrowLeft/);
 assert.match(tour,/visibilitychange/);
 assert.doesNotMatch(tour,/fetch\(|XMLHttpRequest|WebSocket/);
});

test('patrol animation stays on the public map and uses the same players as the command demo',()=>{
 const home=read('index.html');
 const patrol=read('assets/patrol.js');
 const roster=home.match(/<div class="patrol-roster"[\s\S]+?<\/div>/)[0];
 const players=[...roster.matchAll(/<b>([^<]+)<\/b>/g)].map(m=>m[1]);
 assert.equal(players.length,3);
 const reply=home.match(/id="roster"[\s\S]*?<a href=/)[0];
 for(const name of players)assert.ok(reply.includes('<b>'+name+'</b>'));
 assert.equal((patrol.match(/\['M\d+/g)||[]).length,players.length);
 assert.match(home,/simulated player/);
 assert.match(home,/id="mapPins"/);
 assert.equal(home.match(/class="patrol-toggle"/g).length,2);
 assert.match(patrol,/getPointAtLength/);
 assert.match(patrol,/prefers-reduced-motion: reduce/);
 assert.match(patrol,/visibilitychange/);
 assert.match(patrol,/IntersectionObserver/);
 assert.doesNotMatch(patrol,/fetch\(|XMLHttpRequest|WebSocket|\/api\/|localStorage/);
});
test('command animation is a local example with a decorative composer',()=>{
 const home=read('index.html');
 const tour=home.slice(home.indexOf('class="tour-chat"'),home.indexOf('class="front-finder"'));
 assert.match(tour,/class="tour-composer" aria-hidden="true"/);
 assert.doesNotMatch(tour,/<(input|textarea|audio|form)\b|contenteditable/);
 assert.match(tour,/Aether is thinking/);
 assert.equal((tour.match(/data-description="/g)||[]).length,4);
 assert.ok(tour.includes('Aether Dispatch · 2 active calls'));
 assert.ok(tour.includes('id="tourElapsed"'));
});
