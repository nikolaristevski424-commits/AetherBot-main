/* Aether theme preference: no cookies, server state or secrets involved. */
(() => {
  'use strict';
  const key='aether_theme_v1';
  let saved=null;
  try { saved=localStorage.getItem(key); } catch {}
  const prefersDark=window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const theme=saved==='dark'||saved==='light'?saved:(prefersDark?'dark':'light');
  function apply(value,persist=false){
    document.documentElement.dataset.theme=value;
    document.documentElement.style.colorScheme=value;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',document.body?.classList.contains('aether-refresh')?(value==='dark'?'#101524':'#f5f6fc'):(value==='dark'?'#131020':'#f4f0fa'));
    const button=document.getElementById('themeToggle');
    if(button){button.title=value==='dark'?'Switch to light mode':'Switch to dark mode';button.innerHTML=value==='dark'?'<svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></svg>':'<svg aria-hidden="true" viewBox="0 0 24 24" width="19" height="19" stroke="currentColor" stroke-width="1.8" fill="none"><path d="M20.7 14a9 9 0 0 1-10.8-11A9.1 9.1 0 1 0 20.7 14Z"/></svg>';button.setAttribute('aria-label',value==='dark'?'Switch to light mode':'Switch to dark mode');button.setAttribute('aria-pressed',String(value==='dark'));}
    if(persist)try{localStorage.setItem(key,value)}catch{}
  }
  apply(theme);
  const ready=()=>{
    if(document.getElementById('themeToggle'))return;
    const btn=document.createElement('button');
    btn.type='button';btn.id='themeToggle';btn.className='aether-theme-toggle';
    btn.addEventListener('click',()=>apply(document.documentElement.dataset.theme==='dark'?'light':'dark',true));
    const nav=document.querySelector('.nav-actions')||document.querySelector('.comp-top')||document.querySelector('.comp-head');
    if(nav)nav.prepend(btn);
    else if(document.querySelector('.control-nav'))document.querySelector('.control-nav').append(btn);
    else{btn.classList.add('aether-theme-floating');document.body.append(btn);}
    apply(document.documentElement.dataset.theme);
  };
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ready,{once:true});else ready();
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change',event=>{
    let setting=null;try{setting=localStorage.getItem(key)}catch{}
    if(setting!=='dark'&&setting!=='light')apply(event.matches?'dark':'light');
  });
})();
