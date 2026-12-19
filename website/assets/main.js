/* Aether public-site interaction layer: accessible motion, no fake metrics. */
(() => {
  document.documentElement.classList.add('js');
  document.querySelectorAll('[data-year]').forEach(el => { el.textContent = new Date().getFullYear(); });
  const menu = document.querySelector('#menuToggle');
  const nav = document.querySelector('#siteNav');
  menu?.addEventListener('click', () => {
    const open = nav?.classList.toggle('open'); menu.setAttribute('aria-expanded', String(!!open));
  });
  const closeMenu = () => {
    nav?.classList.remove('open');
    menu?.setAttribute('aria-expanded', 'false');
  };
  document.addEventListener('click', e => {
    if (!nav?.contains(e.target) && !menu?.contains(e.target)) closeMenu();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && nav?.classList.contains('open')) {
      closeMenu();
      menu?.focus();
    }
  });
  nav?.addEventListener('click', e => {
    if (e.target.closest('a')) closeMenu();
  });
  function enablePostalViewer(source) {
    const dialog = document.querySelector('#postalViewer');
    const open = document.querySelector('#expandMap');
    if (!dialog?.showModal || !open) return;
    const viewport = dialog.querySelector('.postal-scroll');
    const image = viewport.querySelector('img');
    const sheet = viewport.querySelector('.postal-sheet');
    const levels = [1, 1.5, 2, 3, 4, 6];
    let step = 0;
    function syncButton() {
      open.hidden = !source.naturalWidth || source.src.endsWith('liberty-dusk-small.webp');
    }
    source.addEventListener('load', syncButton);
    syncButton();

    function zoom(direction) {
      const previous = levels[step];
      const next = direction ? Math.min(levels.length - 1, Math.max(0, step + direction)) : 0;
      const x = (viewport.scrollLeft + viewport.clientWidth / 2 - sheet.offsetLeft) / previous;
      const y = (viewport.scrollTop + viewport.clientHeight / 2 - sheet.offsetTop) / previous;
      step = next;
      sheet.style.width = levels[step] * 100 + '%';
      sheet.style.height = levels[step] * 100 + '%';
      viewport.scrollLeft = x * levels[step] + sheet.offsetLeft - viewport.clientWidth / 2;
      viewport.scrollTop = y * levels[step] + sheet.offsetTop - viewport.clientHeight / 2;
      viewport.classList.toggle('zoomed', step > 0);
      dialog.querySelector('[data-zoom="-1"]').disabled = step === 0;
      dialog.querySelector('[data-zoom="1"]').disabled = step === levels.length - 1;
      dialog.querySelector('#mapScale').textContent = Math.round(levels[step] * 100) + '%';
    }
    open.addEventListener('click', () => {
      image.src = source.currentSrc || source.src;
      dialog.showModal();
      zoom(0);
      dialog.dispatchEvent(new Event('mapopen'));
      dialog.querySelector('#closeMap').focus();
    });
    dialog.querySelector('#closeMap').addEventListener('click', () => dialog.close());
    for (const btn of dialog.querySelectorAll('[data-zoom]')) {
      btn.addEventListener('click', () => zoom(Number(btn.dataset.zoom)));
    }
    dialog.addEventListener('keydown', event => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (['+', '=', '-', '0'].includes(event.key)) {
        event.preventDefault();
        zoom(event.key === '-' ? -1 : event.key === '0' ? 0 : 1);
      }
    });
    let drag;
    viewport.addEventListener('pointerdown', event => {
      if (!step || event.pointerType !== 'mouse' || event.button !== 0) return;
      viewport.setPointerCapture(event.pointerId);
      drag = {x: event.clientX + viewport.scrollLeft, y: event.clientY + viewport.scrollTop};
    });
    viewport.addEventListener('pointermove', event => {
      if (!drag || !viewport.hasPointerCapture(event.pointerId)) return;
      viewport.scrollLeft = drag.x - event.clientX;
      viewport.scrollTop = drag.y - event.clientY;
    });
    viewport.addEventListener('lostpointercapture', () => { drag = null; });
    dialog.addEventListener('close', () => { drag = null; open.focus(); });
  }

  // The public page remains useful when the bot's image proxy is stopped.
  const map = document.querySelector('.front-map img');
  if (map) {
    enablePostalViewer(map);
    let attemptedOfficial = false;
    function recoverMap() {
      if (!attemptedOfficial) {
        attemptedOfficial = true;
        map.src = 'https://api.erlc.gg/maps/fall_postals.png';
        return;
      }
      map.removeEventListener('error', recoverMap);
      map.closest('figure').querySelector('figcaption').textContent = 'Postal map temporarily unavailable';
      const expand = document.querySelector('#expandMap');
      if (expand) expand.hidden = true;
      map.alt = '';
      map.src = '/assets/liberty-dusk-small.webp';
    }
    map.addEventListener('error', recoverMap);
    if (map.complete && !map.naturalWidth) recoverMap();
  }
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const stagger = '.front-feature, .feature-routes > a, .guide-step, .guide-choice, .front-setup, .plus-strip > *, .service-row';
  document.querySelectorAll(stagger).forEach(element => {
    const index = [...element.parentElement.children].indexOf(element);
    element.style.setProperty('--aether-enter-delay', Math.min(index, 5) * 65 + 'ms');
    element.classList.add('reveal');
  });
  const showAll = () => document.querySelectorAll('.reveal').forEach(el => el.classList.add('visible'));
  if (!motion.matches && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.isIntersecting) { entry.target.classList.add('visible'); io.unobserve(entry.target); }
    }, { threshold: 0, rootMargin: '0px 0px -8px 0px' });
    document.querySelectorAll('.reveal').forEach(el => io.observe(el));
    motion.addEventListener('change', () => {
      if (motion.matches) { io.disconnect(); showAll(); }
    });
    document.addEventListener('focusin', e => {
      for (let node = e.target; node; node = node.parentElement) {
        if (node.classList.contains('reveal')) node.classList.add('visible');
      }
    });
  } else showAll();
  const header = document.querySelector('#siteHeader');
  if (header) {
    let frame = 0;
    const update = () => {
      frame = 0;
      header.classList.toggle('sticky', window.scrollY > 20);
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      header.style.setProperty('--page-progress', (Math.max(0,Math.min(1,window.scrollY / maxScroll)) * 100).toFixed(2) + '%');
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    window.addEventListener('scroll', schedule, { passive:true });
    window.addEventListener('resize', schedule, { passive:true });
    update();
  }
  // Give existing content reveals a subtle editorial rhythm without timers or
  // repeated animations. The visibility observer respects reduced-motion.
  document.querySelectorAll('.feature-card,.timeline .step,.status-panel').forEach((card,index)=>{
    card.style.setProperty('--aether-enter-delay',Math.min(index%6*65,325)+'ms');
  });
  fetch('/api/config',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(config=>{
    if(!config)return;
    if(config.supportUrl){
      for(const a of document.querySelectorAll('[data-support-link]')){
        a.href=config.supportUrl;a.hidden=false;
      }
    }
    for(const a of document.querySelectorAll('[data-invite]')){
      if(config.inviteUrl){a.href=config.inviteUrl;a.target='_blank';a.rel='noopener noreferrer';} else {a.href='/docs/';a.title='Bot invite URL will be available when its application ID is configured';}
    }
  }).catch(()=>{});
})();
