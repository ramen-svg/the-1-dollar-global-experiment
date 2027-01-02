// Keep the original caption and photographer links next to every frame, even without JS.
(() => {
  const el = id => document.getElementById(id);
  const strip = el('photoStrip');
  const frames = Array.from(strip.querySelectorAll('figure'));
  const hills = Array.from(document.querySelectorAll('#highlands figure'));
  let active = frames;
  const panel = el('album');
  const photo = el('albumPhoto');
  const n = frames.length;
  const count = (i, total=n) => [i + 1, total].map(v => String(v).padStart(2,'0')).join(' / ');
  const handset = matchMedia('(max-width: 720px)');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let selected = 0, nearest = 0;
  const images = [...frames,...hills].map(f => f.querySelector('img'));
  const labels = Array.from(document.querySelectorAll('[data-label-vi]'));
  images.forEach(img => img.dataset.altEn = img.alt);
  labels.forEach(btn => btn.dataset.labelEn = btn.getAttribute('aria-label'));

  function language() {
    const vi = document.documentElement.lang === 'vi';
    images.forEach(img => img.alt = vi ? img.dataset.altVi : img.dataset.altEn);
    labels.forEach(b => b.setAttribute('aria-label', vi ? b.dataset.labelVi : b.dataset.labelEn));
    if (panel.open) render(selected);
  }
  function render(i) {
    const size = active.length;
    selected = (i + size) % size;
    const frame = active[selected];
    const img = frame.querySelector('img');
    const vi = document.documentElement.lang === 'vi';
    el('albumContext').textContent = active === hills
      ? (vi ? 'Một câu hỏi dành cho bạn' : 'A question for you')
      : (vi ? 'Câu hỏi gửi bếp ăn' : 'A question for the kitchen');
    photo.src = img.src;
    photo.alt = img.alt;
    photo.classList.toggle('tall',+img.getAttribute('height') > +img.getAttribute('width'));
    el('albumPlace').textContent = frame.querySelector('.eyebrow').textContent;
    el('albumTitle').textContent = frame.querySelector('.photoTitle').textContent;
    el('albumCaption').textContent = frame.querySelector('.frameNote').textContent;
    el('albumAsk').textContent = frame.querySelector('.frameAsk').textContent;
    el('albumBy').replaceChildren(...Array.from(frame.querySelectorAll('.photoBy a'), a => a.cloneNode(true)));
    el('albumCount').textContent = count(selected, size);
    panel.scrollTop = 0;
  }
  function open(i, group=frames) {
    active = group;
    render(i);
    panel.showModal();
  }
  frames.forEach((frame,i) => frame.querySelector('button').onclick = () => open(i));
  hills.forEach((frame,i) => frame.querySelector('button').onclick = () => open(i, hills));
  el('viewHills').onclick = () => open(0, hills);
  el('seeAlbum').onclick = () => open(0);
  el('photoPrev').onclick = () => render(selected - 1);
  el('photoNext').onclick = () => render(selected + 1);
  panel.addEventListener('keydown', e => {
    if(e.altKey || e.metaKey || e.ctrlKey) return;
    const keys = {ArrowLeft:selected-1, ArrowRight:selected+1, Home:0, End:active.length-1};
    if(Object.hasOwn(keys,e.key)) {
      e.preventDefault();
      render(keys[e.key]);
    }
  });
  let touch;
  photo.addEventListener('touchstart', e => {
    touch = e.touches.length === 1 ? e.touches[0] : null;
  }, {passive:true});
  photo.addEventListener('touchcancel', () => touch = null);
  photo.addEventListener('touchend', e => {
    if(!touch || e.touches.length) return;
    const end = e.changedTouches[0];
    const dx = end.clientX - touch.clientX, dy = end.clientY - touch.clientY;
    touch = null;
    if(Math.abs(dx) >= 42 && Math.abs(dx) > 1.6 * Math.abs(dy)) render(selected + (dx < 0 ? 1 : -1));
  }, {passive:true});

  function center(node) {
    const box = node.getBoundingClientRect();
    return box.left + box.width / 2;
  }
  function updateStrip() {
    if(!handset.matches) return;
    const mid = center(strip);
    const dist = frames.map(f => Math.abs(center(f) - mid));
    nearest = dist.indexOf(Math.min(...dist));
    el('stripPrev').disabled = nearest === 0;
    el('stripNext').disabled = nearest === n-1;
    const position = count(nearest);
    if(el('stripCount').textContent !== position) el('stripCount').textContent = position;
  }
  function seek(i) {
    if(!frames[i]) return;
    strip.scrollBy({left:center(frames[i])-center(strip),behavior:reduced.matches?'instant':'smooth'});
  }
  el('stripPrev').onclick = () => seek(nearest-1);
  el('stripNext').onclick = () => seek(nearest+1);
  strip.addEventListener('scroll',updateStrip,{passive:true});
  window.addEventListener('resize',updateStrip);
  window.addEventListener('essayvisible',updateStrip);
  el('lang').addEventListener('click',language);
  language();
  updateStrip();
})();
