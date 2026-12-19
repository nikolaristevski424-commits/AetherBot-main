/* Aether public-site interaction layer: accessible motion, no fake metrics. */
(() => {
  document.documentElement.classList.add('js');
  document.querySelectorAll('[data-year]').forEach(el => { el.textContent = new Date().getFullYear(); });
  // Keep the guest link usable immediately, even when the session check fails.
  const authLinks = [...document.querySelectorAll('a[data-auth-link], .site-header .nav-actions a[href^="/login/"]')].map(link => ({
    link, children: [...link.childNodes], href: link.getAttribute('href'), label: link.getAttribute('aria-label'), title: link.getAttribute('title'),
  }));
  function showGuest({ link, children, href, label, title }) {
    link.classList.remove('header-profile');
    if (title === null) link.removeAttribute('title'); else link.setAttribute('title', title);
    link.setAttribute('href', href || '/login/');
    if (label === null) link.removeAttribute('aria-label'); else link.setAttribute('aria-label', label);
    link.replaceChildren(...children);
  }
  function showProfile({ link }, user) {
    const username = typeof user?.username === 'string'
      ? user.username.replace(/[\p{Cc}\p{Cf}]/gu, '').trim() : '';
    const displayName = Array.from(username).slice(0, 40).join('');
    const fallback = document.createElement('span');
    fallback.className = 'header-profile-initial';
    fallback.textContent = Array.from(displayName)[0]?.toUpperCase() || '•';
    const avatar = document.createElement('span');
    avatar.className = 'header-profile-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.append(fallback);
    const avatarMatch = typeof user?.avatar === 'string' && /^https:\/\/cdn\.discordapp\.com\/avatars\/(\d{17,20})\/[a-z0-9_]{1,96}\.(?:png|webp|jpe?g|gif)(?:\?size=(?:16|32|64|128|256|512|1024|2048|4096))?$/i.exec(user.avatar);
    if (avatarMatch && avatarMatch[1] === user.id) {
      const image = document.createElement('img');
      image.alt = '';
      image.referrerPolicy = 'no-referrer';
      image.width = image.height = 22;
      image.addEventListener('error', () => image.remove(), { once: true });
      image.src = user.avatar;
      avatar.append(image);
    }
    const label = document.createElement('span');
    label.className = 'header-profile-label';
    label.textContent = displayName || 'Your profile';
    link.classList.add('header-profile');
    link.setAttribute('href', '/profile/');
    link.setAttribute('aria-label', displayName ? 'Your profile: ' + displayName : 'Your profile');
    link.title = 'Your profile';
    link.replaceChildren(avatar, label);
  }
  let authRequest;
  const readSession = () => authRequest ??= fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' })
    .then(response => response.ok ? response.json() : null).catch(() => null);
  // Community pages already need the same account for their forms. Share this page’s request.
  window.aetherWebsiteSession = readSession;
  const capabilityNodes = [...document.querySelectorAll('[data-aether-capability]')];
  let staffFooterNav, staffFooterShell;
  function clearStaffFooter() {
    staffFooterNav?.remove();
    staffFooterShell?.remove();
    staffFooterNav = staffFooterShell = undefined;
    for (const node of capabilityNodes) node.hidden = true;
  }
  function showStaffFooter(access) {
    if (!['staff', 'owner'].includes(access?.access) || !document.body) return;
    const capabilities = {
      handbook: true,
      reviews: access.permissions?.reviews === true,
      publishing: access.permissions?.publishing === true || access.permissions?.maintenance === true,
      owner: access.access === 'owner' && access.primaryOwner === true,
    };
    for (const node of capabilityNodes) node.hidden = !Object.hasOwn(capabilities, node.dataset.aetherCapability) || !capabilities[node.dataset.aetherCapability];
    const links = [['/team/panel/', 'Staff hub'], ['/staffhandbook/', 'Staff handbook']];
    if (capabilities.reviews) links.push(['/team/applications/', 'Application review']);
    if (capabilities.publishing) links.push(['/team/publishing/', 'Publishing / page controls']);
    if (capabilities.owner) links.push(['/owner/', 'Owner console']);
    const nav = document.createElement('nav');
    nav.className = 'staff-footer-nav';
    nav.setAttribute('aria-label', 'Aether staff tools');
    const title = document.createElement('p');
    title.className = 'staff-footer-title';
    title.textContent = 'Staff tools';
    const list = document.createElement('ul');
    for (const [href, label] of links) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.setAttribute('href', href);
      link.textContent = label;
      if (window.location?.pathname === href) link.setAttribute('aria-current', 'page');
      item.append(link);
      list.append(item);
    }
    nav.append(title, list);
    let footer = document.querySelector('footer.footer, footer');
    if (!footer) {
      footer = document.createElement('footer');
      footer.className = 'footer staff-footer-shell';
      const wrapper = document.createElement('div');
      wrapper.className = 'container';
      footer.append(wrapper);
      document.body.append(footer);
      staffFooterShell = footer;
    }
    const wrapper = footer.querySelector('.container') ?? footer;
    const bottom = wrapper.querySelector('.footer-bottom');
    if (bottom?.parentElement === wrapper) wrapper.insertBefore(nav, bottom);
    else wrapper.append(nav);
    staffFooterNav = nav;
  }
  function refreshAccount() {
    if (!authLinks.length && !document.body) return;
    const request = readSession();
    void request.then(async session => {
      if (request !== authRequest) return;
      if (session?.authenticated === true && session.user && typeof session.user === 'object') {
        authLinks.forEach(link => showProfile(link, session.user));
        if (!document.body) return;
        const access = await fetch('/api/gateway?route=site%2Faccess', { credentials: 'same-origin', cache: 'no-store' })
          .then(response => response.ok ? response.json() : null).catch(() => null);
        if (request === authRequest) showStaffFooter(access);
      }
    });
  }
  clearStaffFooter();
  refreshAccount();
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    // A restored page can predate sign-out. Don’t show a stale identity while checking again.
    authRequest = undefined;
    authLinks.forEach(showGuest);
    clearStaffFooter();
    refreshAccount();
  });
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
