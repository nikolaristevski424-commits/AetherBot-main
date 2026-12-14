/* Public demo only. Coordinates trace the square fall postal image, in thousandths.
   The two viewports share one overlay so a zoom never restarts a patrol. */
(() => {
  'use strict';
  const surface = document.querySelector('.patrol-surface');
  const image = surface.querySelector('img');
  const viewer = document.querySelector('#postalViewer');
  const sheet = viewer.querySelector('.postal-sheet');
  const buttons = [...document.querySelectorAll('.patrol-toggle')];
  const hide = viewer.querySelector('#mapPins');
  const roster = document.querySelector('.patrol-roster');
  const units = [...roster.querySelectorAll('button')];
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const overlay = document.createElement('div');
  overlay.className = 'patrol-layer';
  overlay.setAttribute('aria-hidden', 'true');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 1000 1000');
  svg.setAttribute('preserveAspectRatio', 'none');
  overlay.append(svg);
  surface.append(overlay);
  const tracks = [
    // Highway 2, Highway 55 and the bridges across River City.
    ['M280 376 C329 385 370 379 412 407 L489 458 Q509 472 524 498 L471 553 Q458 565 458 593 L458 698 Q458 711 444 711 L296 711 Q279 711 279 695 L279 646 Q279 635 265 635 L207 635 Q192 635 192 620 L192 529 Q192 514 208 497 L231 472 Q241 460 231 439 L184 325 Q235 363 280 376Z', 33, 0.13],
    // Independence Parkway and the eastern end of Freedom Avenue.
    ['M478 636 L665 636 Q684 636 684 652 L684 699 Q684 711 668 711 L492 711 Q478 711 478 697Z', 20, 0.46],
    // Springfield and the northern section of Highway 55.
    ['M582 447 L682 349 Q707 326 707 289 L707 257 Q707 248 698 248 L641 248 Q627 248 627 233 L627 222 L530 222 Q514 222 514 238 L514 314 Q551 315 563 346 Q570 360 568 383 L568 432 Q569 451 582 447Z', 24, 0.54],
  ];
  const routes = tracks.map(([d, duration, start], index) => {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', d);
    path.setAttribute('fill', 'none');
    svg.append(path);
    const length = path.getTotalLength();
    // Dash distances must scale with the viewBox at every zoom level.
    path.style.strokeDasharray = '95 ' + (length - 95);
    const marker = document.createElement('span');
    marker.className = 'patrol-marker';
    const label = document.createElement('b');
    label.textContent = units[index].querySelector('b').textContent;
    const arrow = document.createElement('i');
    marker.append(label, arrow);
    overlay.append(marker);
    return { path, marker, arrow, length, start, duration };
  });

  let frame, elapsed = 0, previous = 0, selected = 0;
  let visible = false, paused = false, ready = false;
  function paint() {
    for (const [i, route] of routes.entries()) {
      const { path, marker, arrow, length, start, duration } = route;
      const distance = (start + elapsed / duration) % 1 * length;
      const here = path.getPointAtLength(distance);
      const next = path.getPointAtLength((distance + 6) % length);
      marker.style.left = here.x / 10 + '%';
      marker.style.top = here.y / 10 + '%';
      arrow.style.transform = 'rotate(' + Math.atan2(next.y - here.y, next.x - here.x) + 'rad)';
      if (i === selected) path.style.strokeDashoffset = 95 - distance;
    }
  }
  function tick(now) {
    frame = requestAnimationFrame(tick);
    if (previous && now - previous < 30) return;
    elapsed += previous ? Math.min(now - previous, 100) / 1000 : 0;
    previous = now;
    paint();
  }
  function sync() {
    cancelAnimationFrame(frame);
    previous = 0;
    const expanded = viewer.open;
    const target = expanded ? sheet : surface;
    if (overlay.parentElement !== target) target.append(overlay);
    const available = ready && (!expanded || sheet.querySelector('img').naturalWidth > 0);
    hide.hidden = !available;
    overlay.hidden = !available || (expanded && hide.getAttribute('aria-pressed') === 'false');
    roster.hidden = !ready;
    buttons.forEach(btn => {
      btn.hidden = overlay.hidden || motion.matches;
      btn.textContent = paused ? 'Play demo' : 'Pause demo';
    });
    overlay.classList.toggle('moving', !overlay.hidden && !paused && !motion.matches && !document.hidden && (expanded || visible));
    if (available) paint();
    if (overlay.classList.contains('moving')) frame = requestAnimationFrame(tick);
  }
  function choose(index) {
    selected = index;
    routes.forEach(({ marker, path }, i) => {
      units[i].setAttribute('aria-pressed', String(i === index));
      marker.classList.toggle('highlight', i === index);
      path.classList.toggle('highlight', i === index);
    });
    paint();
  }
  units.forEach((button, i) => button.addEventListener('click', () => choose(i)));
  buttons.forEach(button => button.addEventListener('click', () => {
    paused = !paused;
    sync();
  }));
  hide.addEventListener('click', () => {
    hide.setAttribute('aria-pressed', String(hide.getAttribute('aria-pressed') !== 'true'));
    sync();
  });
  function checkImage() {
    ready = image.naturalWidth > 0 && image.naturalWidth === image.naturalHeight &&
      !image.src.endsWith('liberty-dusk-small.webp');
    document.querySelector('.patrol-instructions').hidden = !ready;
    sync();
  }
  image.addEventListener('load', checkImage);
  image.addEventListener('error', () => { ready = false; sync(); });
  sheet.querySelector('img').addEventListener('load', sync);
  viewer.addEventListener('mapopen', sync);
  viewer.addEventListener('close', sync);
  motion.addEventListener('change', sync);
  document.addEventListener('visibilitychange', sync);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    }).observe(surface);
  } else visible = true;
  choose(0);
  checkImage();
})();