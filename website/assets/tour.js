/* Local examples only. No guild data, command execution or autoplaying audio. */
(() => {
  'use strict';
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const pointer = matchMedia('(pointer: fine)');
  const tour = document.querySelector('.command-tour');
  const layout = tour.querySelector('.tour-layout');
  const tabs = tour.querySelector('.tour-tabs');
  const panels = [...tour.querySelectorAll('.tour-panel')];
  const player = tour.querySelector('.tour-play');
  const duration = 9000;
  let active = 0, elapsed = 0, previous = 0, rotation = 0;
  let visible = false, stopped = false, hovering = false;

  const chat = layout.querySelector('.tour-chat');
  const command = chat.querySelector('.tour-invoke code');
  const typed = chat.querySelector('.tour-input');
  const suggestion = chat.querySelector('.tour-suggest b');
  const description = chat.querySelector('.tour-suggest span');
  const meter = chat.querySelector('#song .tour-meter i');
  const elapsedText = chat.querySelector('#tourElapsed');
  // Reuse one clock for typing, the response and automatic tab changes. A
  // manually chosen tab still plays its own introduction, then stays put.
  let introducing = false, sample = false;
  function renderScene() {
    const entry = panels[active].dataset;
    const typing = introducing && elapsed < 980;
    const waiting = introducing && elapsed >= 980 && elapsed < 1520;
    chat.classList.toggle('is-typing', typing);
    chat.classList.toggle('is-waiting', waiting);
    if (typing) {
      const fragment = entry.command.slice(0, 1 + Math.floor(elapsed / 780 * entry.command.length));
      if (typed.textContent !== fragment) typed.textContent = fragment;
    }
    if (panels[active].id === 'song') {
      const position = 76 + Math.max(0, elapsed - 1520) / 1000;
      const time = '1:' + (Math.floor(position) - 60);
      if (elapsedText.textContent !== time) elapsedText.textContent = time;
      meter.style.width = (position / 208 * 100).toFixed(2) + '%';
    }
  }
  function finishIntro() {
    introducing = false;
    renderScene();
  }

  // Links to the command guide remain usable without JavaScript.
  const buttons = [...tabs.querySelectorAll('a')].map((link, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = link.id;
    button.append(...link.childNodes);
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', panels[index].id);
    panels[index].setAttribute('aria-labelledby', button.id);
    panels[index].setAttribute('role', 'tabpanel');
    link.replaceWith(button);
    button.addEventListener('click', () => select(index, true));
    return button;
  });
  tabs.setAttribute('role', 'tablist');
  const mobile = matchMedia('(max-width: 800px)');
  const orientation = () => tabs.setAttribute('aria-orientation', mobile.matches ? 'horizontal' : 'vertical');
  orientation();
  mobile.addEventListener('change', orientation);

  function select(index, manual = false) {
    active = (index + panels.length) % panels.length;
    elapsed = previous = 0;
    const entry = panels[active].dataset;
    suggestion.textContent = command.textContent = entry.command;
    description.textContent = entry.description;
    introducing = !motion.matches && 'IntersectionObserver' in window;
    renderScene();
    buttons.forEach((button, i) => {
      button.setAttribute('aria-selected', String(i === active));
      button.tabIndex = i === active ? 0 : -1;
      panels[i].hidden = i !== active;
    });
    tour.style.setProperty('--reading', '0');
    sample = manual && introducing && panels[active].id === 'song';
    if (manual) {
      stopped = true;
      buttons[active].focus({ preventScroll: true });
      schedule();
    }
  }
  tabs.addEventListener('keydown', event => {
    const keys = { Home: 0, End: panels.length - 1, ArrowRight: active + 1, ArrowLeft: active - 1 };
    if (!mobile.matches) Object.assign(keys, { ArrowUp: active - 1, ArrowDown: active + 1 });
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    select(keys[event.key], true);
  });
  function advance(now) {
    elapsed += previous ? Math.min(now - previous, 100) : 0;
    previous = now;
    if (elapsed >= 1520 && introducing) finishIntro();
    if (elapsed >= duration) select(active + 1);
    if (sample && elapsed >= 6200) {
      sample = false;
      tour.classList.remove('is-sampling');
    }
    if (introducing || panels[active].id === 'song') renderScene();
    if (!introducing && !sample && !tour.classList.contains('is-playing')) return;
    tour.style.setProperty('--reading', (elapsed / duration).toFixed(4));
    rotation = requestAnimationFrame(advance);
  }
  function schedule() {
    cancelAnimationFrame(rotation);
    if (motion.matches) { sample = false; finishIntro(); }
    const canMove = visible && !motion.matches && !document.hidden;
    const play = canMove && !stopped && !hovering && !layout.contains(document.activeElement);
    player.hidden = motion.matches || !('IntersectionObserver' in window);
    player.textContent = stopped ? 'Play previews' : 'Pause previews';
    tour.classList.toggle('is-playing', play);
    tour.classList.toggle('is-sampling', sample && canMove);
    previous = 0;
    if (play || (canMove && (introducing || sample))) rotation = requestAnimationFrame(advance);
  }
  select(0);
  player.addEventListener('click', () => { stopped = !stopped; sample = false; if (stopped) finishIntro(); schedule(); });
  layout.addEventListener('focusin', e => { if (e.target.closest('.tour-panel')) finishIntro(); schedule(); });
  layout.addEventListener('focusout', () => queueMicrotask(schedule));
  layout.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') { hovering = true; schedule(); } });
  layout.addEventListener('pointerleave', () => { hovering = false; schedule(); });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) layout.classList.add('in-view');
      schedule();
    }, { threshold: 0 }).observe(chat);
  }
  document.addEventListener('visibilitychange', schedule);
  motion.addEventListener('change', schedule);
  schedule();

  const hero = document.querySelector('.front-hero');
  const canvas = hero.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx || !('IntersectionObserver' in window)) return;
  const toggle = hero.querySelector('.sky-toggle');
  let width = 0, height = 0, stars = [], clock = 0, last = 0, frame = 0;
  let onScreen = false, paused = false, targetX = 0, targetY = 0, x = 0, y = 0;
  function resize() {
    width = hero.clientWidth;
    height = hero.clientHeight;
    const scale = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    stars = Array.from({ length: Math.min(115, Math.round(width / 10)) }, () => ({
      x: Math.random() * width, y: Math.random() * height * .54,
      depth: .15 + Math.random() ** 2, phase: Math.random() * 6.28,
    }));
    if (paused && !motion.matches) paint();
  }
  function paint() {
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#f1ebff';
    for (const star of stars) {
      const px = ((star.x + clock * .003 * star.depth) % width) + x * star.depth * 2;
      const py = star.y + y * star.depth;
      ctx.globalAlpha = Math.max(0, 1 - py / (height * .54)) * (.57 + .3 * Math.sin(clock * .0015 + star.phase));
      ctx.beginPath();
      ctx.arc(px, py, .28 + star.depth, 0, Math.PI * 2);
      ctx.fill();
    }
    const phase = ((clock + 3100) % 6800) / 1450;
    if (phase < 1) {
      const sx = width * (.96 - phase * .43);
      const sy = height * (.045 + phase * .25);
      const tail = Math.min(width * .23, 155);
      const trail = ctx.createLinearGradient(sx, sy, sx + tail, sy - tail * .33);
      trail.addColorStop(0, '#fff');
      trail.addColorStop(.18, '#b4caffb3');
      trail.addColorStop(1, '#a282ff00');
      ctx.globalAlpha = Math.sin(phase * Math.PI) * .9;
      ctx.strokeStyle = trail;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + tail, sy - tail * .33);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  function draw(now) {
    frame = requestAnimationFrame(draw);
    if (last && now - last < 31) return;
    clock += last ? Math.min(now - last, 80) : 0;
    last = now;
    x += (targetX - x) * .105;
    y += (targetY - y) * .105;
    const scroll = Math.min(12, Math.max(0, -hero.getBoundingClientRect().top * .04));
    hero.style.setProperty('--sky-x', x.toFixed(2) + 'px');
    hero.style.setProperty('--sky-y', y.toFixed(2) + 'px');
    hero.style.setProperty('--sky-scroll', scroll.toFixed(1) + 'px');
    paint();
  }
  function scheduleSky() {
    cancelAnimationFrame(frame);
    last = 0;
    toggle.hidden = motion.matches;
    if (motion.matches) ctx.clearRect(0, 0, width, height);
    if (!motion.matches && onScreen && !document.hidden && !paused) frame = requestAnimationFrame(draw);
  }
  toggle.addEventListener('click', () => {
    paused = !paused;
    toggle.querySelector('span').textContent = paused ? 'Play sky' : 'Pause sky';
    toggle.querySelector('path').setAttribute('d', paused ? 'M4 2l10 6-10 6z' : 'M4 2h3v12H4zm5 0h3v12H9z');
    scheduleSky();
  });
  hero.addEventListener('pointermove', e => {
    if (!pointer.matches || paused || motion.matches) return;
    const bounds = hero.getBoundingClientRect();
    targetX = ((e.clientX - bounds.left) / width - .5) * 22;
    targetY = ((e.clientY - bounds.top) / height - .5) * 12;
  }, { passive: true });
  hero.addEventListener('pointerleave', () => { targetX = targetY = 0; });
  new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; scheduleSky(); }).observe(hero);
  motion.addEventListener('change', scheduleSky);
  document.addEventListener('visibilitychange', scheduleSky);
  if ('ResizeObserver' in window) new ResizeObserver(resize).observe(hero);
  else window.addEventListener('resize', resize);
  resize();
  scheduleSky();
})();
