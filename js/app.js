import { db, requestPersist } from './db.js';
import { ASPECTS, newProject, newClip, layout, activeAt, srcTimeAt, overlayActive, fmtTime, uid, clone, clipDuration } from './model.js';
import { importFile, thumbUrls, getMedia, deleteMediaIfUnused } from './media.js';
import { Player } from './player.js';
import { FILTERS, TRANSITIONS, FONTS, TEXT_ANIMS, TEXT_STYLES, TEXT_EFFECTS, IMAGE_SHAPES, filterCss, overlayBox } from './render.js';
import { TRACKS, renderTrack, wavBlob, trackLength, isTrackReady } from './music.js';
import { exportVideo, exportSupported } from './export.js';
import { icon } from './icons.js';

const app = document.getElementById('app');
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function h(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }

// ---------------------------------------------------------------- small UI kit
let toastTimer = null;
function toast(msg) {
  document.querySelectorAll('.toast').forEach((e) => e.remove());
  const el = h(`<div class="toast">${esc(msg)}</div>`);
  document.body.appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), 2000);
}

function modal({ title, text = '', input = null, ok = 'Гаразд', cancel = 'Скасувати', danger = false }) {
  return new Promise((resolve) => {
    const el = h(`<div class="modal-wrap"><div class="modal">
      <h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}
      ${input !== null ? `<input class="name" maxlength="60" value="${esc(input)}">` : ''}
      <div class="btns">${cancel ? `<button class="btn c">${esc(cancel)}</button>` : ''}<button class="btn ${danger ? 'danger' : 'primary'} o">${esc(ok)}</button></div>
    </div></div>`);
    const close = (v) => { el.remove(); resolve(v); };
    el.addEventListener('click', (e) => { if (e.target === el) close(null); });
    const c = $('.c', el); if (c) c.onclick = () => close(null);
    $('.o', el).onclick = () => close(input !== null ? $('.name', el).value.trim() : true);
    document.body.appendChild(el);
    const inp = $('.name', el);
    if (inp) { inp.focus(); inp.select(); inp.onkeydown = (e) => { if (e.key === 'Enter') $('.o', el).click(); }; }
  });
}

function popMenu(anchor, items) {
  const scrim = h('<div class="scrim"></div>');
  const m = h('<div class="menu"></div>');
  items.forEach((it) => {
    const b = h(`<button class="${it.danger ? 'danger' : ''}">${icon(it.icon)}<span>${esc(it.label)}</span></button>`);
    b.onclick = () => { close(); it.run(); };
    m.appendChild(b);
  });
  const close = () => { scrim.remove(); m.remove(); };
  scrim.onclick = close;
  document.body.append(scrim, m);
  const r = anchor.getBoundingClientRect();
  const mw = m.offsetWidth, mh = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(innerWidth - mw - 8, r.right - mw)) + 'px';
  m.style.top = (r.bottom + mh + 8 > innerHeight ? r.top - mh - 4 : r.bottom + 4) + 'px';
}

let openSheet = null;
function sheet(title, build, { dim = false, onClose } = {}) {
  closeSheet();
  const scrim = h(`<div class="scrim ${dim ? 'dim' : ''}"></div>`);
  const el = h(`<div class="sheet"><div class="sheet-head"><h3>${esc(title)}</h3><button class="done" aria-label="Готово">${icon('check')}</button></div><div class="body"></div></div>`);
  const s = { el, body: $('.body', el), close: () => { scrim.remove(); el.remove(); if (openSheet === s) openSheet = null; onClose && onClose(); } };
  $('.done', el).onclick = () => s.close();
  scrim.onclick = () => s.close();
  document.body.append(scrim, el);
  openSheet = s;
  build(s.body, s);
  return s;
}
function closeSheet() { if (openSheet) openSheet.close(); }

function slider(label, { min, max, step = 1, value, fmt = (v) => v, onInput }) {
  const el = h(`<div class="row"><label><span>${esc(label)}</span><b></b></label><input type="range" min="${min}" max="${max}" step="${step}"></div>`);
  const inp = $('input', el), out = $('b', el);
  inp.value = value;
  out.textContent = fmt(+value);
  inp.oninput = () => { out.textContent = fmt(+inp.value); onInput(+inp.value); };
  el.set = (v) => { inp.value = v; out.textContent = fmt(+v); };
  return el;
}

function chips(label, options, value, onPick, { scroll = false } = {}) {
  const el = h(`<div class="row">${label ? `<label><span>${esc(label)}</span></label>` : ''}<div class="chips ${scroll ? 'scroll' : ''}"></div></div>`);
  const wrap = $('.chips', el);
  options.forEach((o) => {
    const b = h(`<button class="chip ${o.id === value ? 'on' : ''}">${esc(o.name)}</button>`);
    b.onclick = () => { wrap.querySelectorAll('.chip').forEach((c) => c.classList.remove('on')); b.classList.add('on'); onPick(o.id); };
    wrap.appendChild(b);
  });
  return el;
}

function swatches(label, colors, value, onPick) {
  const el = h(`<div class="row"><label><span>${esc(label)}</span></label><div class="swatches"></div></div>`);
  const wrap = $('.swatches', el);
  colors.forEach((c) => {
    const b = h(`<button class="sw ${c === value ? 'on' : ''}" style="background:${c}" aria-label="${c}"></button>`);
    b.onclick = () => { wrap.querySelectorAll('.sw').forEach((x) => x.classList.remove('on')); b.classList.add('on'); onPick(c); };
    wrap.appendChild(b);
  });
  return el;
}

function toggleRow(label, on, onChange) {
  const el = h(`<div class="toggle"><span>${esc(label)}</span><button class="switch ${on ? 'on' : ''}" role="switch"></button></div>`);
  const sw = $('.switch', el);
  sw.onclick = () => { sw.classList.toggle('on'); onChange(sw.classList.contains('on')); };
  return el;
}

function progressModal(title) {
  const el = h(`<div class="modal-wrap"><div class="modal progress"><h3>${esc(title)}</h3><div class="pct">0%</div><div class="barw"><i></i></div><p class="st">…</p><button class="btn cancel">Скасувати</button></div></div>`);
  document.body.appendChild(el);
  return {
    el,
    set(p, txt) { $('.pct', el).textContent = Math.round(p * 100) + '%'; $('.barw i', el).style.width = p * 100 + '%'; if (txt) $('.st', el).textContent = txt; },
    onCancel(fn) { $('.cancel', el).onclick = fn; },
    hideCancel() { $('.cancel', el).style.display = 'none'; },
    close() { el.remove(); },
  };
}

function filePicker(accept, multiple, onFiles) {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = accept; inp.multiple = multiple;
  inp.onchange = () => { const f = [...inp.files]; if (f.length) onFiles(f); };
  inp.click();
}

// ---------------------------------------------------------------- home
let editorCtx = null;

async function showHome() {
  if (editorCtx) { editorCtx.destroy(); editorCtx = null; }
  closeSheet();
  const projects = (await db.all('projects')).sort((a, b) => b.updated - a.updated);
  app.innerHTML = '';
  const el = h(`<div class="home">
    <div class="brand"><div class="logo">${icon('film')}</div><div><h1>Кадр</h1><p>Короткі відео прямо в телефоні</p></div></div>
    <button class="new-btn"><span class="plus">${icon('plus')}</span><span>Новий проєкт<small>Вибрати відео та фото</small></span></button>
    <div class="section-title">Мої проєкти</div>
    <div class="list"></div>
    <div class="foot">Усе зберігається тільки на цьому пристрої</div>
  </div>`);
  app.appendChild(el);
  $('.new-btn', el).onclick = newProjectFlow;
  const list = $('.list', el);
  if (!projects.length) {
    list.appendChild(h(`<div class="empty">${icon('film')}<div>Тут з'являться ваші проєкти.<br>Натисніть «Новий проєкт», щоб почати.</div></div>`));
    return;
  }
  const grid = h('<div class="grid"></div>');
  list.appendChild(grid);
  for (const p of projects) {
    const lay = layout(p);
    const card = h(`<div class="card" role="button">
      <div class="th"><span class="dur">${fmtTime(lay.total)}</span></div>
      <div class="meta"><b>${esc(p.name)}</b><span>${new Date(p.updated).toLocaleDateString('uk-UA', { day: 'numeric', month: 'short' })} · ${p.clips.length} ${plural(p.clips.length, 'кліп', 'кліпи', 'кліпів')}</span></div>
      <button class="more" aria-label="Меню">${icon('more')}</button>
    </div>`);
    if (p.clips[0]) thumbUrls(p.clips[0].mediaId).then((u) => { if (u[0]) $('.th', card).style.backgroundImage = `url(${u[0]})`; });
    card.onclick = (e) => { if (!e.target.closest('.more')) openEditor(p); };
    $('.more', card).onclick = (e) => {
      e.stopPropagation();
      popMenu(e.currentTarget, [
        { icon: 'edit', label: 'Перейменувати', run: async () => { const n = await modal({ title: 'Назва проєкту', input: p.name, ok: 'Зберегти' }); if (n) { p.name = n; await db.put('projects', p); showHome(); } } },
        { icon: 'copy', label: 'Дублювати', run: async () => { const c = clone(p); c.id = uid(); c.name = p.name + ' (копія)'; c.updated = Date.now(); await db.put('projects', c); showHome(); } },
        { icon: 'trash', label: 'Видалити', danger: true, run: async () => {
          if (!(await modal({ title: 'Видалити проєкт?', text: `«${p.name}» буде видалено з телефону. Відео в галереї не зачіпаються.`, ok: 'Видалити', danger: true }))) return;
          await db.del('projects', p.id);
          const ids = [...p.clips.map((c) => c.mediaId), ...(p.overlays || []).map((o) => o.mediaId), p.music && p.music.mediaId].filter(Boolean);
          await deleteMediaIfUnused(ids, await db.all('projects'));
          showHome();
        } },
      ]);
    };
    grid.appendChild(card);
  }
}

function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

function aspectPicker(value, onPick) {
  const el = h('<div class="aspects"></div>');
  for (const [id, a] of Object.entries(ASPECTS)) {
    const k = 34 / Math.max(a.w, a.h);
    const b = h(`<button class="asp ${id === value ? 'on' : ''}"><div class="shape" style="width:${a.w * k}px;height:${a.h * k}px"></div><b>${id}</b>${esc(a.hint)}</button>`);
    b.onclick = () => { el.querySelectorAll('.asp').forEach((x) => x.classList.remove('on')); b.classList.add('on'); onPick(id); };
    el.appendChild(b);
  }
  return el;
}

function newProjectFlow() {
  let aspect = localStorage.getItem('kadr.aspect') || '9:16';
  sheet('Новий проєкт', (body, s) => {
    body.appendChild(h('<div class="note">Формат відео (можна змінити пізніше)</div>'));
    body.appendChild(aspectPicker(aspect, (a) => { aspect = a; }));
    const btn = h(`<label class="btn primary file-btn" style="margin-top:18px">${icon('image')}<span>Вибрати відео та фото</span><input type="file" accept="video/*,image/*" multiple></label>`);
    $('input', btn).onchange = async (e) => {
      const files = [...e.target.files];
      if (!files.length) return;
      localStorage.setItem('kadr.aspect', aspect);
      s.close();
      const p = newProject(aspect);
      const ok = await importInto(p, files, 0);
      if (!ok) return;
      await db.put('projects', p);
      openEditor(p);
    };
    body.appendChild(btn);
    const empty = h(`<button class="btn">Порожній проєкт</button>`);
    empty.onclick = async () => { s.close(); localStorage.setItem('kadr.aspect', aspect); const p = newProject(aspect); await db.put('projects', p); openEditor(p); };
    body.appendChild(empty);
  }, { dim: true });
}

// Import files and insert clips at index. Returns true if anything was added.
async function importInto(p, files, index) {
  requestPersist();
  const pm = progressModal('Додаємо файли');
  pm.hideCancel();
  const clips = [];
  for (let i = 0; i < files.length; i++) {
    const label = `Файл ${i + 1} з ${files.length}`;
    pm.set(i / files.length, label);
    try {
      const m = await importFile(files[i], (k) => pm.set((i + k) / files.length, label));
      if (m.type === 'audio') { toast('Аудіо додається через «Музика»'); continue; }
      clips.push(newClip(m));
    } catch (e) {
      console.error(e);
      toast(e.message || 'Не вдалося відкрити файл');
    }
  }
  pm.close();
  if (!clips.length) return false;
  p.clips.splice(index, 0, ...clips);
  return true;
}

// ---------------------------------------------------------------- editor
const STICKERS = ['❤️', '😍', '😂', '🥰', '😎', '🔥', '✨', '🎉', '🥳', '🎂', '🎁', '💐', '🌸', '🌹', '🌻', '🌞', '🌈', '⭐', '💫', '👍', '👏', '🙌', '💪', '🙏', '😘', '🤗', '😊', '😮', '😢', '🐶', '🐱', '🦋', '🌊', '🏖️', '⛰️', '🌲', '🍕', '☕', '🍰', '🎶', '📸', '✈️', '🚗', '🏠', '🍀', '❄️', '🎄', '🇺🇦', '💛', '💙', '➡️', '⬇️', '💯', '❗', '❓', '👀'];
const TEXT_COLORS = ['#ffffff', '#111111', '#ffc83d', '#ff5b5b', '#ff7ac6', '#a78bfa', '#3dc1ff', '#20d39a', '#c6ff4d'];
const BOX_COLORS = ['rgba(0,0,0,0.6)', '#ffffff', '#ffc83d', '#ff5b5b', '#7c5cff', '#20b486', '#1e40af'];
const BG_COLORS = ['#000000', '#ffffff', '#1b1d24', '#ffc83d', '#ffd9e1', '#cfe8ff', '#d7f5e3'];

function openEditor(project) {
  if (editorCtx) editorCtx.destroy();
  closeSheet();
  if (history.state?.v !== 'ed') history.pushState({ v: 'ed' }, '');
  editorCtx = new Editor(project);
}

class Editor {
  constructor(p) {
    this.p = p;
    this.sel = null; // {kind:'clip'|'overlay'|'music', id}
    this.pps = 56;
    this.hist = [];
    this.fut = [];
    this.clipEls = new Map();
    this.barEls = new Map();
    this.build();
    this.player = new Player(this.canvas, {
      onTime: (T) => { this.updateTime(); if (this.player.playing) this.scrollTo(T); },
      onEnd: () => { this.updatePlayBtn(); if (this.onEndHook) this.onEndHook(); },
    });
    const draw = this.player.draw.bind(this.player);
    this.player.draw = () => { draw(); this.updateSelBox(); };
    this.player.setProject(p);
    this.fitCanvas();
    this.refresh();
    this.scrollTo(0);
  }

  build() {
    app.innerHTML = '';
    const root = h(`<div class="editor">
      <div class="topbar">
        <button class="icon-btn home" aria-label="Назад">${icon('back')}</button>
        <button class="title-btn"></button>
        <button class="icon-btn undo" aria-label="Скасувати">${icon('undo')}</button>
        <button class="icon-btn redo" aria-label="Повторити">${icon('redo')}</button>
        <button class="export-btn">${icon('download')}Зберегти</button>
      </div>
      <div class="stage"><canvas></canvas><div class="selbox" hidden></div><div class="big-play">${icon('play')}</div><div class="stage-hint" hidden></div></div>
      <div class="transport">
        <div class="time"><b class="cur">0:00.0</b> / <span class="tot">0:00</span></div>
        <button class="play-btn" aria-label="Відтворити">${icon('play')}</button>
        <div class="zoom"><button class="icon-btn zo" aria-label="Зменшити">−</button><button class="icon-btn zi" aria-label="Збільшити">+</button></div>
      </div>
      <div class="timeline"><div class="tl-scroll"><div class="tl-inner">
        <div class="ruler"></div>
        <div class="track video"></div>
        <div class="lanes"></div>
        <div class="lane musiclane"></div>
      </div></div><div class="playhead"></div></div>
      <div class="toolbar"></div>
    </div>`);
    app.appendChild(root);
    this.root = root;
    this.canvas = $('canvas', root);
    this.stage = $('.stage', root);
    this.selbox = $('.selbox', root);
    this.scroller = $('.tl-scroll', root);
    this.inner = $('.tl-inner', root);
    this.track = $('.track', root);
    this.lanes = $('.lanes', root);
    this.musicLane = $('.musiclane', root);
    this.toolbar = $('.toolbar', root);

    $('.home', root).onclick = () => history.back();
    $('.title-btn', root).onclick = async () => {
      const n = await modal({ title: 'Назва проєкту', input: this.p.name, ok: 'Зберегти' });
      if (n) this.mutate((p) => { p.name = n; });
    };
    $('.undo', root).onclick = () => this.undo();
    $('.redo', root).onclick = () => this.redo();
    $('.export-btn', root).onclick = () => this.exportSheet();
    $('.play-btn', root).onclick = () => this.togglePlay();
    $('.zi', root).onclick = () => this.zoom(1.5);
    $('.zo', root).onclick = () => this.zoom(1 / 1.5);

    this.ro = new ResizeObserver(() => this.fitCanvas());
    this.ro.observe(this.stage);
    this.scroller.addEventListener('scroll', () => this.onScroll(), { passive: true });
    this.inner.addEventListener('click', (e) => { if (e.target === this.inner || e.target.classList.contains('track') || e.target.classList.contains('lane') || e.target.classList.contains('ruler')) this.select(null); });
    this.bindCanvas();
  }

  destroy() {
    this.player.destroy();
    this.ro.disconnect();
    this.saveNow();
  }

  // ------------------------------------------------ state & history
  get lay() { return this.player.lay; }
  clip(id) { return this.p.clips.find((c) => c.id === id); }
  overlay(id) { return this.p.overlays.find((o) => o.id === id); }

  mutate(fn, key = null) {
    const now = Date.now();
    if (!(key && key === this.lastKey && now - this.lastKeyT < 2000)) {
      this.hist.push(JSON.stringify(this.p));
      if (this.hist.length > 80) this.hist.shift();
      this.fut = [];
    }
    this.lastKey = key; this.lastKeyT = now;
    fn(this.p);
    this.p.updated = now;
    this.refresh();
    this.scheduleSave();
  }

  undo() {
    if (!this.hist.length) return;
    closeSheet();
    this.fut.push(JSON.stringify(this.p));
    this.restore(this.hist.pop());
    toast('Скасовано');
  }
  redo() {
    if (!this.fut.length) return;
    closeSheet();
    this.hist.push(JSON.stringify(this.p));
    this.restore(this.fut.pop());
  }
  restore(json) {
    this.p = JSON.parse(json);
    this.lastKey = null;
    if (this.sel && !(this.sel.kind === 'clip' ? this.clip(this.sel.id) : this.sel.kind === 'overlay' ? this.overlay(this.sel.id) : this.p.music)) this.sel = null;
    this.refresh();
    this.scheduleSave();
  }

  scheduleSave() { clearTimeout(this.saveT); this.saveT = setTimeout(() => this.saveNow(), 500); }
  saveNow() { clearTimeout(this.saveT); db.put('projects', this.p).catch((e) => console.error(e)); }

  refresh() {
    this.player.setProject(this.p);
    if (this.player.T > this.lay.total) this.player.seek(this.lay.total);
    this.renderTimeline();
    this.renderToolbar();
    this.updateTime();
    $('.title-btn', this.root).textContent = this.p.name;
    $('.undo', this.root).disabled = !this.hist.length;
    $('.redo', this.root).disabled = !this.fut.length;
    const hint = $('.stage-hint', this.root);
    hint.hidden = !!this.p.clips.length;
    hint.innerHTML = 'Додайте відео або фото<br>кнопкою «Медіа» внизу';
    this.fitCanvas();
  }

  // ------------------------------------------------ preview canvas
  fitCanvas() {
    if (!this.player) return;
    const a = ASPECTS[this.p.aspect];
    const r = this.stage.getBoundingClientRect();
    const aw = r.width - 24, ah = r.height - 8;
    if (aw <= 0 || ah <= 0) return;
    let w = aw, hgt = (aw * a.h) / a.w;
    if (hgt > ah) { hgt = ah; w = (ah * a.w) / a.h; }
    this.canvas.style.width = Math.round(w) + 'px';
    this.canvas.style.height = Math.round(hgt) + 'px';
    const dpr = Math.min(devicePixelRatio || 1, 2);
    let cw = Math.round(w * dpr), ch = Math.round(hgt * dpr);
    const short = Math.min(cw, ch);
    if (short > 720) { const k = 720 / short; cw = Math.round(cw * k); ch = Math.round(ch * k); }
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw; this.canvas.height = ch;
    }
    this.player.draw();
  }

  updateSelBox() {
    const sb = this.selbox;
    const o = this.sel && this.sel.kind === 'overlay' ? this.overlay(this.sel.id) : null;
    if (!o || !(overlayActive(o, this.player.T) || this.player.opts.forceOverlay === o.id)) { sb.hidden = true; return; }
    const W = this.canvas.width, H = this.canvas.height;
    const b = overlayBox(this.player.ctx, o, W, H);
    const cr = this.canvas.getBoundingClientRect(), sr = this.stage.getBoundingClientRect();
    const k = cr.width / W;
    sb.hidden = false;
    Object.assign(sb.style, { left: cr.left - sr.left + b.x * k + 'px', top: cr.top - sr.top + b.y * k + 'px', width: b.w * k + 'px', height: b.h * k + 'px', transform: o.rot ? `rotate(${o.rot}deg)` : '' });
  }

  bindCanvas() {
    const cv = this.canvas;
    const pts = new Map();
    let mode = null, start = null;
    const toCanvas = (e) => { const r = cv.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * cv.width, y: ((e.clientY - r.top) / r.height) * cv.height }; };
    const hit = (pt) => {
      const T = this.player.T;
      const list = this.p.overlays.filter((o) => overlayActive(o, T) || this.player.opts.forceOverlay === o.id);
      for (let i = list.length - 1; i >= 0; i--) {
        const b = overlayBox(this.player.ctx, list[i], cv.width, cv.height);
        const pad = 12;
        if (pt.x >= b.x - pad && pt.x <= b.x + b.w + pad && pt.y >= b.y - pad && pt.y <= b.y + b.h + pad) return list[i];
      }
      return null;
    };
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) {
        const o = hit(toCanvas(e));
        start = { x: e.clientX, y: e.clientY, t: Date.now(), moved: false };
        if (o) {
          if (this.player.playing) this.togglePlay();
          if (!this.sel || this.sel.id !== o.id) this.select({ kind: 'overlay', id: o.id }, false);
          mode = 'move';
          start.ox = o.x; start.oy = o.y; start.id = o.id;
        } else mode = 'tap';
      } else if (pts.size === 2 && this.sel && this.sel.kind === 'overlay') {
        const o = this.overlay(this.sel.id);
        const [a, b] = [...pts.values()];
        mode = 'pinch';
        start = { ...start, moved: true, dist: Math.hypot(a.x - b.x, a.y - b.y), ang: Math.atan2(b.y - a.y, b.x - a.x), size: o.size, rot: o.rot || 0, id: o.id };
      }
    });
    cv.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!start) return;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6) start.moved = true;
      const r = cv.getBoundingClientRect();
      if (mode === 'move' && start.moved) {
        let x = start.ox + (e.clientX - start.x) / r.width;
        let y = start.oy + (e.clientY - start.y) / r.height;
        if (Math.abs(x - 0.5) < 0.025) x = 0.5;
        if (Math.abs(y - 0.5) < 0.02) y = 0.5;
        this.mutate((p) => { const o = p.overlays.find((q) => q.id === start.id); o.x = Math.min(1, Math.max(0, x)); o.y = Math.min(1, Math.max(0, y)); }, 'drag:' + start.id + start.t);
      } else if (mode === 'pinch' && pts.size >= 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const ang = Math.atan2(b.y - a.y, b.x - a.x);
        let rot = start.rot + ((ang - start.ang) * 180) / Math.PI;
        rot = ((rot + 540) % 360) - 180;
        if (Math.abs(rot) < 4) rot = 0;
        this.mutate((p) => { const o = p.overlays.find((q) => q.id === start.id); o.size = Math.max(3, Math.min(100, (start.size * d) / start.dist)); o.rot = rot; }, 'pinch:' + start.id + start.t);
      }
    });
    const up = (e) => {
      pts.delete(e.pointerId);
      if (pts.size) return;
      if (mode === 'tap' && start && !start.moved && Date.now() - start.t < 500) {
        if (this.sel && this.sel.kind === 'overlay') this.select(null);
        else this.togglePlay();
      }
      mode = null; start = null;
    };
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
  }

  // ------------------------------------------------ transport
  togglePlay() {
    if (this.player.playing) this.player.pause();
    else { this.player.opts.forceOverlay = null; this.player.play(); }
    this.updatePlayBtn();
  }
  updatePlayBtn() {
    const pl = this.player.playing;
    $('.play-btn', this.root).innerHTML = icon(pl ? 'pause' : 'play');
    $('.big-play', this.root).style.opacity = pl || !this.p.clips.length || (this.sel && this.sel.kind === 'overlay') ? 0 : 1;
  }
  updateTime() {
    $('.cur', this.root).textContent = fmtTime(this.player.T, true);
    $('.tot', this.root).textContent = fmtTime(this.lay.total);
    this.updatePlayBtn();
  }
  scrollTo(T) {
    const x = Math.round(T * this.pps);
    this.lastScroll = x;
    this.scroller.scrollLeft = x;
  }
  onScroll() {
    const x = this.scroller.scrollLeft;
    if (Math.abs(x - this.lastScroll) <= 1) return;
    this.lastScroll = x;
    if (this.player.playing) { this.player.pause(); this.updatePlayBtn(); }
    this.player.seek(x / this.pps);
    this.updateTime();
  }
  seek(T) { this.player.seek(T); this.scrollTo(this.player.T); this.updateTime(); }
  zoom(k) {
    this.pps = Math.max(8, Math.min(400, this.pps * k));
    this.renderTimeline();
    this.scrollTo(this.player.T);
  }

  // ------------------------------------------------ timeline
  renderTimeline() {
    const lay = this.lay;
    const vw = this.scroller.clientWidth || innerWidth;
    const pad = vw / 2;
    const pps = this.pps;
    const X = (t) => pad + t * pps;
    this.inner.style.width = Math.ceil(lay.total * pps + vw) + 'px';

    // ruler
    const ruler = $('.ruler', this.inner);
    const stepS = [0.5, 1, 2, 5, 10, 15, 30, 60].find((s) => s * pps >= 60) || 60;
    let rh = '';
    for (let t = 0; t <= lay.total + 0.001; t += stepS) rh += `<span style="left:${X(t)}px">${fmtTime(t)}</span>`;
    for (let t = 0; t <= lay.total; t += stepS / 2) rh += `<i style="left:${X(t)}px"></i>`;
    ruler.innerHTML = rh;

    // clips (keyed so drag handles survive re-render)
    const seen = new Set();
    for (const it of lay.items) {
      const c = it.clip;
      seen.add(c.id);
      let el = this.clipEls.get(c.id);
      if (!el) {
        el = h(`<div class="clip"><div class="tiles"></div><div class="badge"></div><div class="handle l"></div><div class="handle r"></div></div>`);
        el.onclick = (e) => { if (this.clipDragged || e.target.classList.contains('handle')) return; this.select(this.sel && this.sel.id === c.id ? null : { kind: 'clip', id: c.id }); };
        this.bindClipDrag(el, c.id);
        this.bindTrim($('.handle.l', el), c.id, 'l');
        this.bindTrim($('.handle.r', el), c.id, 'r');
        this.clipEls.set(c.id, el);
        this.track.appendChild(el);
      }
      const w = Math.max(4, it.dur * pps - 2);
      el.style.left = X(it.start) + 1 + 'px';
      el.style.width = w + 'px';
      el.classList.toggle('sel', !!(this.sel && this.sel.id === c.id));
      const badge = [];
      if (c.type === 'video' && c.speed !== 1) badge.push(c.speed + 'x');
      if (c.type === 'video' && c.volume === 0) badge.push(icon('mute'));
      if (c.filter.preset !== 'none') badge.push('✦');
      badge.push(fmtTime(it.dur, true).replace(/^0:0?/, '') + 'с');
      $('.badge', el).innerHTML = badge.join(' ');
      this.fillTiles(el, it, w);
    }
    for (const [id, el] of this.clipEls) if (!seen.has(id)) { el.remove(); this.clipEls.delete(id); }

    // transition buttons + add button
    this.track.querySelectorAll('.tr-btn, .add-clip').forEach((e) => e.remove());
    lay.items.forEach((it, i) => {
      if (i === lay.items.length - 1) return;
      const tr = it.clip.transition;
      const on = tr && tr.type !== 'none';
      const b = h(`<button class="tr-btn ${on ? 'on' : ''}" aria-label="Перехід">${icon(on ? 'transition' : 'plus')}</button>`);
      b.style.left = X(it.end - it.overlapNext / 2) + 'px';
      b.onclick = (e) => { e.stopPropagation(); this.transitionSheet(it.clip.id); };
      this.track.appendChild(b);
    });
    const add = h(`<button class="add-clip" aria-label="Додати медіа">${icon('plus')}</button>`);
    add.style.left = X(lay.total) + 10 + 'px';
    add.onclick = (e) => { e.stopPropagation(); this.addMedia('end'); };
    this.track.appendChild(add);

    // overlay lanes
    const ovs = [...this.p.overlays].sort((a, b) => a.start - b.start);
    const laneEnd = [];
    const laneOf = new Map();
    for (const o of ovs) {
      let l = laneEnd.findIndex((e) => e <= o.start + 0.01);
      if (l === -1) { l = laneEnd.length; laneEnd.push(0); }
      if (l > 3) l = 3;
      laneEnd[l] = Math.max(laneEnd[l] || 0, o.start + o.dur);
      laneOf.set(o.id, l);
    }
    const nLanes = Math.max(1, Math.min(4, laneEnd.length));
    while (this.lanes.children.length < nLanes) this.lanes.appendChild(h('<div class="lane"></div>'));
    while (this.lanes.children.length > nLanes) this.lanes.lastElementChild.remove();
    const seenB = new Set();
    for (const o of ovs) {
      seenB.add(o.id);
      let el = this.barEls.get(o.id);
      if (!el) {
        el = h(`<div class="bar ${o.kind}"></div>`);
        el.onclick = (e) => { e.stopPropagation(); if (!this.barDragged) this.select(this.sel && this.sel.id === o.id ? null : { kind: 'overlay', id: o.id }); };
        this.bindBarDrag(el, o.id);
        this.barEls.set(o.id, el);
      }
      const lane = this.lanes.children[laneOf.get(o.id)];
      if (el.parentNode !== lane) lane.appendChild(el);
      el.style.left = X(o.start) + 'px';
      el.style.width = Math.max(18, o.dur * pps) + 'px';
      el.classList.toggle('sel', !!(this.sel && this.sel.id === o.id));
      el.innerHTML = o.kind === 'text' ? `${icon('text')}${esc(o.text.split('\n')[0] || 'Текст')}` : o.kind === 'image' ? `${icon('image')}Фото` : esc(o.text);
    }
    for (const [id, el] of this.barEls) if (!seenB.has(id)) { el.remove(); this.barEls.delete(id); }
    const firstLane = this.lanes.children[0];
    firstLane.querySelectorAll('.lane-hint').forEach((e) => e.remove());
    if (!ovs.length) {
      const hint = h(`<button class="lane-hint">${icon('text')}Додати текст або стікер</button>`);
      hint.style.left = pad + 'px';
      hint.onclick = (e) => { e.stopPropagation(); this.textSheet(null); };
      firstLane.appendChild(hint);
    }

    // music lane
    const m = this.p.music;
    this.musicLane.innerHTML = '';
    if (m) {
      const name = m.source === 'builtin' ? (TRACKS.find((t) => t.id === m.trackId) || {}).name : m.name;
      const el = h(`<div class="bar music ${this.sel && this.sel.kind === 'music' ? 'sel' : ''}">${icon('music')}${esc(name || 'Музика')}</div>`);
      el.style.left = pad + 'px';
      el.style.width = Math.max(40, lay.total * pps) + 'px';
      el.onclick = (e) => { e.stopPropagation(); this.musicSheet(); };
      this.musicLane.appendChild(el);
    } else {
      const hint = h(`<button class="lane-hint">${icon('music')}Додати музику</button>`);
      hint.style.left = pad + 'px';
      hint.onclick = (e) => { e.stopPropagation(); this.musicSheet(); };
      this.musicLane.appendChild(hint);
    }
  }

  async fillTiles(el, it, w) {
    const c = it.clip;
    const key = `${c.mediaId}|${c.in}|${c.out}|${c.speed}|${Math.round(w)}`;
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    const urls = await thumbUrls(c.mediaId);
    if (el.dataset.key !== key || !urls.length) return;
    const tileW = 40;
    const n = Math.max(1, Math.ceil(w / tileW));
    const m = await getMedia(c.mediaId);
    let html = '';
    for (let k = 0; k < n; k++) {
      let idx = 0;
      if (c.type === 'video') {
        const src = c.in + ((k + 0.5) / n) * (c.out - c.in);
        idx = Math.min(urls.length - 1, Math.floor((src / (m.duration || 1)) * urls.length));
      }
      html += `<div style="width:${tileW}px;background-image:url(${urls[idx]})"></div>`;
    }
    $('.tiles', el).innerHTML = html;
  }

  // Drag a selected clip along the track to put it anywhere in the sequence.
  bindClipDrag(el, clipId) {
    let st = null;
    const sc = this.scroller;
    const marker = () => this.dropMarker || (this.dropMarker = h('<div class="drop-marker"></div>'));
    const others = () => this.lay.items.filter((it) => it.clip.id !== clipId);
    const target = () => {
      // time position of the dragged clip's centre
      const it = this.lay.items.find((i) => i.clip.id === clipId);
      const dx = st.lastX - st.x + (sc.scrollLeft - st.scroll);
      const centre = it.start + it.dur / 2 + dx / this.pps;
      const os = others();
      let k = os.findIndex((o) => centre < o.start + o.dur / 2);
      if (k === -1) k = os.length;
      const gapT = k === 0 ? (os[0] ? os[0].start : 0) : os[k - 1].end;
      return { k, gapT, dx };
    };
    const update = () => {
      const { gapT, dx } = target();
      el.style.transform = `translateX(${dx}px) translateY(-6px)`;
      const m = marker();
      if (m.parentNode !== this.track) this.track.appendChild(m);
      m.style.left = (sc.clientWidth / 2) + gapT * this.pps + 'px';
    };
    const autoscroll = () => {
      if (!st) return;
      const r = sc.getBoundingClientRect();
      const edge = 48;
      let v = 0;
      if (st.lastX < r.left + edge) v = -Math.ceil((r.left + edge - st.lastX) / 4);
      else if (st.lastX > r.right - edge) v = Math.ceil((st.lastX - (r.right - edge)) / 4);
      if (v && st.moved) { sc.scrollLeft += v; update(); }
      st.raf = requestAnimationFrame(autoscroll);
    };
    el.addEventListener('pointerdown', (e) => {
      if (!el.classList.contains('sel') || e.target.classList.contains('handle')) return;
      el.setPointerCapture(e.pointerId);
      if (this.player.playing) this.togglePlay();
      st = { x: e.clientX, lastX: e.clientX, scroll: sc.scrollLeft, moved: false };
      st.raf = requestAnimationFrame(autoscroll);
      this.clipDragged = false;
    });
    el.addEventListener('pointermove', (e) => {
      if (!st) return;
      st.lastX = e.clientX;
      if (!st.moved && Math.abs(e.clientX - st.x) > 8) { st.moved = true; el.classList.add('dragging'); }
      if (st.moved) update();
    });
    const end = (commit) => {
      if (!st) return;
      cancelAnimationFrame(st.raf);
      const moved = st.moved;
      const t = moved ? target() : null;
      st = null;
      el.classList.remove('dragging');
      el.style.transform = '';
      if (this.dropMarker) this.dropMarker.remove();
      if (!moved) return;
      this.clipDragged = true;
      setTimeout(() => { this.clipDragged = false; }, 0);
      const from = this.p.clips.findIndex((c) => c.id === clipId);
      if (commit && t.k !== from) {
        this.mutate((p) => { const [c] = p.clips.splice(from, 1); p.clips.splice(t.k, 0, c); });
        toast('Кліп переміщено');
      } else this.renderTimeline();
      const it = this.lay.items.find((i) => i.clip.id === clipId);
      this.seek(it.start + 0.01);
    };
    el.addEventListener('pointerup', () => end(true));
    el.addEventListener('pointercancel', () => end(false));
  }

  bindTrim(handle, clipId, side) {
    let st = null;
    handle.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      handle.setPointerCapture(e.pointerId);
      const c = this.clip(clipId);
      if (this.player.playing) this.togglePlay();
      st = { x: e.clientX, in: c.in, out: c.out, t: Date.now() };
    });
    handle.addEventListener('pointermove', (e) => {
      if (!st) return;
      const dt = (e.clientX - st.x) / this.pps;
      this.mutate((p) => {
        const c = p.clips.find((q) => q.id === clipId);
        if (c.type === 'image') {
          const d = side === 'r' ? st.out + dt : st.out - dt;
          c.out = Math.max(0.5, Math.min(60, d));
          c.in = 0;
        } else if (side === 'l') {
          c.in = Math.max(0, Math.min(st.out - 0.2, st.in + dt * c.speed));
        } else {
          c.out = Math.min(c.srcDuration, Math.max(st.in + 0.2, st.out + dt * c.speed));
        }
      }, 'trim:' + clipId + st.t);
      const it = this.lay.items.find((i) => i.clip.id === clipId);
      this.player.seek(side === 'l' ? it.start + 0.001 : it.end - 0.02);
      this.updateTime();
    });
    const end = () => {
      if (!st) return;
      st = null;
      this.scrollTo(this.player.T);
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
    handle.addEventListener('click', (e) => e.stopPropagation());
  }

  bindBarDrag(el, id) {
    let st = null;
    el.addEventListener('pointerdown', (e) => {
      if (!el.classList.contains('sel')) return;
      e.stopPropagation();
      el.setPointerCapture(e.pointerId);
      const o = this.overlay(id);
      const r = el.getBoundingClientRect();
      st = { x: e.clientX, start: o.start, dur: o.dur, resize: e.clientX > r.right - 22, t: Date.now(), moved: false };
      this.barDragged = false;
    });
    el.addEventListener('pointermove', (e) => {
      if (!st) return;
      const dx = e.clientX - st.x;
      if (Math.abs(dx) > 4) st.moved = true;
      if (!st.moved) return;
      this.barDragged = true;
      const dt = dx / this.pps;
      const total = this.lay.total;
      this.mutate((p) => {
        const o = p.overlays.find((q) => q.id === id);
        if (st.resize) o.dur = Math.max(0.3, Math.min(total - o.start, st.dur + dt));
        else o.start = Math.max(0, Math.min(Math.max(0, total - 0.3), st.start + dt));
      }, 'bar:' + id + st.t);
      const o = this.overlay(id);
      this.player.seek(st.resize ? o.start + o.dur - 0.05 : o.start + 0.3);
      this.updateTime();
    });
    const end = () => {
      if (!st) return;
      const moved = st.moved;
      st = null;
      if (moved) this.scrollTo(this.player.T);
      setTimeout(() => { this.barDragged = false; }, 0);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  select(sel, seekTo = true) {
    this.sel = sel;
    if (sel && sel.kind === 'clip' && this.p.clips.length > 1 && (+localStorage.getItem('kadr.dragHint') || 0) < 3) {
      localStorage.setItem('kadr.dragHint', (+localStorage.getItem('kadr.dragHint') || 0) + 1);
      toast('Тягніть кліп пальцем, щоб перемістити');
    }
    if (sel && sel.kind === 'overlay' && seekTo) {
      const o = this.overlay(sel.id);
      const vis = o && o.start + Math.min(0.6, o.dur / 2);
      if (o && (this.player.T < vis || !overlayActive(o, this.player.T))) this.seek(vis);
    }
    this.renderTimeline();
    this.renderToolbar();
    this.updateSelBox();
    this.updatePlayBtn();
  }

  // ------------------------------------------------ toolbar
  renderToolbar() {
    const tb = this.toolbar;
    tb.innerHTML = '';
    const add = (ic, label, fn, cls = '') => {
      const b = h(`<button class="tool ${cls}">${icon(ic)}<span>${esc(label)}</span></button>`);
      b.onclick = fn;
      tb.appendChild(b);
      return b;
    };
    const sep = () => tb.appendChild(h('<div class="tool-sep"></div>'));
    const sel = this.sel;
    if (sel && sel.kind === 'clip') {
      const c = this.clip(sel.id);
      if (!c) { this.sel = null; return this.renderToolbar(); }
      add('back', 'Готово', () => this.select(null), 'back');
      sep();
      add('scissors', 'Розрізати', () => this.split());
      if (c.type === 'video') {
        add('trim', 'Обрізати', () => this.trimSheet(c.id));
        add('speed', 'Швидкість', () => this.speedSheet(c.id));
        add(c.volume === 0 ? 'mute' : 'volume', 'Звук', () => this.volumeSheet(c.id));
      } else {
        add('clock', 'Тривалість', () => this.durationSheet(c.id));
        add('motion', 'Рух', () => { this.mutate((p) => { const x = p.clips.find((q) => q.id === c.id); x.kenburns = !x.kenburns; }); toast(this.clip(c.id).kenburns ? 'Плавний наїзд увімкнено' : 'Рух вимкнено'); }, c.kenburns ? 'on' : '');
      }
      add('filter', 'Фільтр', () => this.filterSheet(c.id));
      add('fit', 'Кадрування', () => this.fitSheet(c.id));
      add('left', 'Раніше', () => this.moveClip(c.id, -1));
      add('right', 'Пізніше', () => this.moveClip(c.id, 1));
      add('copy', 'Копія', () => this.duplicateClip(c.id));
      add('trash', 'Видалити', () => this.deleteClip(c.id), 'danger');
    } else if (sel && sel.kind === 'overlay') {
      const o = this.overlay(sel.id);
      if (!o) { this.sel = null; return this.renderToolbar(); }
      add('back', 'Готово', () => this.select(null), 'back');
      sep();
      if (o.kind === 'text') add('edit', 'Змінити', () => this.textSheet(o.id));
      else if (o.kind === 'sticker') add('sticker', 'Замінити', () => this.stickerSheet(o.id));
      else add('image', 'Вигляд', () => this.imageStyleSheet(o.id));
      add('size', o.kind === 'text' ? 'Розмір' : 'Розмір, ефекти', () => this.sizeSheet(o.id));
      add('clock', 'Час', () => this.timingSheet(o.id));
      add('copy', 'Копія', () => this.mutate((p) => { const n = { ...clone(o), id: uid(), y: Math.min(0.9, o.y + 0.08) }; p.overlays.push(n); this.sel = { kind: 'overlay', id: n.id }; }));
      add('trash', 'Видалити', () => { this.mutate((p) => { p.overlays = p.overlays.filter((q) => q.id !== o.id); }); this.select(null); }, 'danger');
    } else {
      add('plus', 'Медіа', () => this.mediaSheet());
      add('text', 'Текст', () => this.textSheet(null));
      add('image', 'Фото поверх', () => this.addImageOverlay());
      add('sticker', 'Стікер', () => this.stickerSheet(null));
      add('music', 'Музика', () => this.musicSheet());
      if (this.p.clips.some((c) => c.type === 'video')) add('volume', 'Звук відео', () => this.videoSoundSheet());
      add('filter', 'Фільтр', () => { const it = activeAt(this.lay, this.player.T); if (it) this.filterSheet(it.a.clip.id); else toast('Спершу додайте кліп'); });
      add('aspect', 'Формат', () => this.formatSheet());
      add('scissors', 'Розрізати', () => this.split());
    }
  }

  // ------------------------------------------------ clip operations
  // Where new media goes in the sequence. If the white line is inside a clip, that clip is split there.
  insertPlan() {
    const T = this.player.T;
    const act = activeAt(this.lay, T);
    if (!act || T >= this.lay.total - 0.05) return { index: this.p.clips.length, split: null };
    const it = act.b ? (act.p > 0.5 ? act.b : act.a) : act.a;
    const local = T - it.start;
    if (local < 0.3) return { index: it.index, split: null };
    if (it.dur - local < 0.3) return { index: it.index + 1, split: null };
    return { index: it.index + 1, split: { it, T } };
  }

  splitClipIn(p, it, T) {
    const orig = p.clips.find((q) => q.id === it.clip.id);
    const local = T - it.start;
    const second = clone(orig);
    second.id = uid();
    if (orig.type === 'image') { second.in = 0; second.out = orig.out - local; orig.out = local; }
    else { const s = srcTimeAt(it, T); second.in = s; orig.out = s; }
    second.transition = clone(orig.transition);
    orig.transition = { type: 'none', dur: orig.transition.dur };
    p.clips.splice(p.clips.indexOf(orig) + 1, 0, second);
    return second;
  }

  mediaSheet() {
    if (this.player.playing) this.togglePlay();
    const plan = this.insertPlan();
    const where = !this.p.clips.length ? 'Стане першим кліпом.'
      : plan.split ? `Кліп розріжеться на білій лінії (${fmtTime(this.player.T, true)}), нове стане між частинами.`
      : plan.index >= this.p.clips.length ? 'Додасться в кінець ролика.' : 'Стане на місці білої лінії, між кліпами.';
    sheet('Додати', (b, s) => {
      const opt = (ic, title, sub, fn, primary) => {
        const el = h(`<button class="opt ${primary ? 'primary' : ''}"><span class="oi">${icon(ic)}</span><span><b>${esc(title)}</b><small>${esc(sub)}</small></span></button>`);
        el.onclick = () => { s.close(); fn(); };
        b.appendChild(el);
      };
      opt('film', 'Вставити в ролик тут', where, () => this.addMedia('here'), true);
      if (this.p.clips.length) opt('image', 'Накласти фото поверх відео', 'Як текст: можна рухати, збільшувати, зробити колом', () => this.addImageOverlay());
      if (this.p.clips.length) opt('right', 'Додати в кінець', 'Після останнього кліпу', () => this.addMedia('end'));
      b.appendChild(h('<div class="note">Порада: щоб вставити в середину, спершу поставте білу лінію в потрібне місце, прокручуючи таймлайн.</div>'));
    });
  }

  addMedia(mode) {
    filePicker('video/*,image/*', true, async (files) => {
      if (this.player.playing) this.togglePlay();
      const snapshot = JSON.stringify(this.p);
      let idx = this.p.clips.length;
      let didSplit = false;
      if (mode === 'here') {
        const plan = this.insertPlan();
        idx = plan.index;
        if (plan.split) { this.splitClipIn(this.p, plan.split.it, plan.split.T); didSplit = true; }
      }
      const ok = await importInto(this.p, files, idx);
      if (!ok) { if (didSplit) { this.p = JSON.parse(snapshot); this.refresh(); } return; }
      this.hist.push(snapshot); this.fut = [];
      this.p.updated = Date.now();
      this.sel = null;
      this.refresh();
      this.saveNow();
      const it = this.lay.items[idx];
      if (it) this.seek(it.start + 0.01);
      toast(didSplit ? 'Вставлено в середину кліпу' : files.length > 1 ? 'Файли додано' : 'Додано');
    });
  }

  addImageOverlay() {
    if (!this.p.clips.length) return toast('Спершу додайте відео або фото в ролик');
    if (this.player.playing) this.togglePlay();
    filePicker('image/*', true, async (files) => {
      const pm = progressModal('Додаємо фото'); pm.hideCancel();
      const made = [];
      for (let i = 0; i < files.length; i++) {
        pm.set(i / files.length, `Фото ${i + 1} з ${files.length}`);
        try {
          const m = await importFile(files[i]);
          if (m.type !== 'image') { toast('Поверх можна класти тільки фото'); continue; }
          const n = this.newOverlay('image', '');
          Object.assign(n, { mediaId: m.id, ar: m.height / m.width, size: 55, x: 0.5 + made.length * 0.06, y: 0.45 + made.length * 0.06, shape: 'round', border: 'none', shadow: true, opacity: 1, anim: 'pop', effect: 'none' });
          made.push(n);
        } catch (e) { toast(e.message || 'Не вдалося відкрити фото'); }
      }
      pm.close();
      if (!made.length) return;
      this.mutate((p) => { p.overlays.push(...made); this.sel = { kind: 'overlay', id: made[made.length - 1].id }; });
      this.select(this.sel);
      toast('Тягніть фото пальцем, двома — збільшуйте');
    });
  }

  split() {
    const T = this.player.T;
    const act = activeAt(this.lay, T);
    if (!act) return toast('Немає кліпу під лінією');
    const it = act.b && T >= act.b.start ? (act.p > 0.5 ? act.b : act.a) : act.a;
    const c = it.clip;
    const local = T - it.start;
    if (local < 0.15 || it.dur - local < 0.15) return toast('Поставте лінію всередину кліпу');
    this.mutate((p) => {
      const orig = p.clips.find((q) => q.id === c.id);
      const second = clone(orig);
      second.id = uid();
      if (orig.type === 'image') {
        second.in = 0; second.out = orig.out - local; orig.out = local;
      } else {
        const s = srcTimeAt(it, T);
        second.in = s; orig.out = s;
      }
      orig.transition = { type: 'none', dur: orig.transition.dur };
      p.clips.splice(p.clips.indexOf(orig) + 1, 0, second);
      this.sel = { kind: 'clip', id: second.id };
    });
    toast('Кліп розрізано');
  }

  moveClip(id, dir) {
    const i = this.p.clips.findIndex((c) => c.id === id);
    const j = i + dir;
    if (j < 0 || j >= this.p.clips.length) return toast(dir < 0 ? 'Це вже перший кліп' : 'Це вже останній кліп');
    this.mutate((p) => { const [c] = p.clips.splice(i, 1); p.clips.splice(j, 0, c); });
    const it = this.lay.items.find((x) => x.clip.id === id);
    this.seek(it.start + 0.01);
  }

  duplicateClip(id) {
    this.mutate((p) => { const i = p.clips.findIndex((c) => c.id === id); const c = clone(p.clips[i]); c.id = uid(); p.clips.splice(i + 1, 0, c); this.sel = { kind: 'clip', id: c.id }; });
    toast('Копію додано');
  }

  deleteClip(id) {
    this.mutate((p) => { p.clips = p.clips.filter((c) => c.id !== id); });
    this.select(null);
    toast('Видалено · «Скасувати» вгорі поверне');
  }

  // ------------------------------------------------ sheets
  trimSheet(id) {
    const c0 = this.clip(id);
    const it0 = this.lay.items.find((x) => x.clip.id === id);
    this.seek(it0.start + 0.001);
    sheet('Обрізати кліп', (b) => {
      b.appendChild(h('<div class="note">Або тягніть жовті краї кліпу на таймлайні.</div>'));
      const len = h('<div class="note"></div>');
      const upd = () => { const c = this.clip(id); len.textContent = `Залишиться: ${fmtTime(clipDuration(c), true)} з ${fmtTime(c.srcDuration, true)}`; };
      const sStart = slider('Початок', { min: 0, max: c0.srcDuration, step: 0.05, value: c0.in, fmt: (v) => fmtTime(v, true), onInput: (v) => {
        this.mutate((p) => { const c = p.clips.find((q) => q.id === id); c.in = Math.min(v, c.out - 0.2); }, 'trimS:' + id);
        const it = this.lay.items.find((x) => x.clip.id === id); this.seek(it.start + 0.001); upd();
      } });
      const sEnd = slider('Кінець', { min: 0, max: c0.srcDuration, step: 0.05, value: c0.out, fmt: (v) => fmtTime(v, true), onInput: (v) => {
        this.mutate((p) => { const c = p.clips.find((q) => q.id === id); c.out = Math.max(v, c.in + 0.2); }, 'trimE:' + id);
        const it = this.lay.items.find((x) => x.clip.id === id); this.seek(it.end - 0.03); upd();
      } });
      b.append(sStart, sEnd, len);
      upd();
    });
  }

  speedSheet(id) {
    const c = this.clip(id);
    sheet('Швидкість', (b) => {
      const opts = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4].map((v) => ({ id: v, name: v + 'x' }));
      b.appendChild(chips('', opts, c.speed, (v) => this.mutate((p) => { p.clips.find((q) => q.id === id).speed = v; })));
      b.appendChild(h('<div class="note">Менше 1x — сповільнення, більше — прискорення. Звук змінюється разом із швидкістю.</div>'));
    });
  }

  volumeSheet(id) {
    const c = this.clip(id);
    sheet('Звук кліпу', (b) => {
      b.appendChild(slider('Гучність', { min: 0, max: 200, step: 5, value: Math.round(c.volume * 100), fmt: (v) => (v === 0 ? 'Вимкнено' : v + '%'), onInput: (v) => this.mutate((p) => { p.clips.find((q) => q.id === id).volume = v / 100; }, 'vol:' + id) }));
      const row = h('<div class="chips"></div>');
      const mute = h(`<button class="chip">${icon('mute')} Вимкнути звук</button>`);
      mute.onclick = () => { this.mutate((p) => { p.clips.find((q) => q.id === id).volume = 0; }); b.querySelector('input').value = 0; b.querySelector('b').textContent = 'Вимкнено'; };
      const all = h('<button class="chip">Застосувати до всіх</button>');
      all.onclick = () => { const v = this.clip(id).volume; this.mutate((p) => p.clips.forEach((q) => { q.volume = v; })); toast('Застосовано до всіх кліпів'); };
      row.append(mute, all);
      b.appendChild(row);
      b.appendChild(h('<div class="note">Понад 100% чутно лише в готовому відео.</div>'));
    });
  }

  durationSheet(id) {
    const c = this.clip(id);
    sheet('Тривалість фото', (b) => {
      b.appendChild(slider('Показувати', { min: 0.5, max: 15, step: 0.1, value: c.out - c.in, fmt: (v) => v.toFixed(1) + ' с', onInput: (v) => this.mutate((p) => { const x = p.clips.find((q) => q.id === id); x.in = 0; x.out = v; }, 'dur:' + id) }));
      const all = h('<button class="chip">Застосувати до всіх фото</button>');
      all.onclick = () => { const d = this.clip(id).out; this.mutate((p) => p.clips.forEach((q) => { if (q.type === 'image') { q.in = 0; q.out = d; } })); toast('Застосовано'); };
      b.appendChild(all);
    });
  }

  async filterSheet(id) {
    const c = this.clip(id);
    this.select({ kind: 'clip', id });
    const it = this.lay.items.find((x) => x.clip.id === id);
    if (!(this.player.T >= it.start && this.player.T < it.end)) this.seek(it.start + Math.min(0.5, it.dur / 2));
    const urls = await thumbUrls(c.mediaId);
    const thumb = urls[Math.floor(urls.length / 2)] || urls[0];
    sheet('Фільтр', (b) => {
      const row = h('<div class="filters"></div>');
      const set = (fn, key) => this.mutate((p) => fn(p.clips.find((q) => q.id === id).filter), key);
      FILTERS.forEach((f) => {
        const el = h(`<button class="fl ${c.filter.preset === f.id ? 'on' : ''}"><div class="im" style="background-image:url(${thumb});filter:${f.css || 'none'}"></div>${esc(f.name)}</button>`);
        el.onclick = () => { row.querySelectorAll('.fl').forEach((x) => x.classList.remove('on')); el.classList.add('on'); set((fl) => { fl.preset = f.id; }); };
        row.appendChild(el);
      });
      b.appendChild(row);
      const pct = (v) => (v > 0 ? '+' : '') + v;
      b.appendChild(slider('Яскравість', { min: -50, max: 50, value: c.filter.brightness, fmt: pct, onInput: (v) => set((fl) => { fl.brightness = v; }, 'fb:' + id) }));
      b.appendChild(slider('Контраст', { min: -50, max: 50, value: c.filter.contrast, fmt: pct, onInput: (v) => set((fl) => { fl.contrast = v; }, 'fc:' + id) }));
      b.appendChild(slider('Насиченість', { min: -100, max: 100, value: c.filter.saturation, fmt: pct, onInput: (v) => set((fl) => { fl.saturation = v; }, 'fs:' + id) }));
      const all = h('<button class="btn">Застосувати до всіх кліпів</button>');
      all.onclick = () => { const f = clone(this.clip(id).filter); this.mutate((p) => p.clips.forEach((q) => { q.filter = clone(f); })); toast('Фільтр застосовано до всіх'); };
      b.appendChild(all);
    });
  }

  fitSheet(id) {
    const c = this.clip(id);
    sheet('Кадрування', (b) => {
      b.appendChild(chips('', [{ id: 'cover', name: 'Заповнити кадр' }, { id: 'contain', name: 'Вмістити повністю' }, { id: 'blur', name: 'Розмите тло' }], c.fit, (v) => this.mutate((p) => { p.clips.find((q) => q.id === id).fit = v; })));
      b.appendChild(h('<div class="note">«Заповнити» обрізає краї, «Вмістити» показує весь кадр з полями, «Розмите тло» заповнює поля розмитою копією.</div>'));
      const all = h('<button class="btn">Застосувати до всіх кліпів</button>');
      all.onclick = () => { const f = this.clip(id).fit; this.mutate((p) => p.clips.forEach((q) => { q.fit = f; })); toast('Застосовано до всіх'); };
      b.appendChild(all);
    });
  }

  transitionSheet(id) {
    const c = this.clip(id);
    const it = this.lay.items.find((x) => x.clip.id === id);
    const preview = () => { const i2 = this.lay.items.find((x) => x.clip.id === id); this.seek(Math.max(0, i2.end - i2.overlapNext - 0.6)); if (!this.player.playing && i2.overlapNext) this.togglePlay(); };
    this.seek(Math.max(0, it.end - 0.6));
    sheet('Перехід між кліпами', (b) => {
      const grid = h('<div class="tr-grid"></div>');
      TRANSITIONS.forEach((t) => {
        const cell = h(`<button class="tr-cell ${c.transition.type === t.id ? 'on' : ''}"><div class="demo">${demoFor(t.id)}</div>${esc(t.name)}</button>`);
        cell.onclick = () => {
          grid.querySelectorAll('.tr-cell').forEach((x) => x.classList.remove('on'));
          cell.classList.add('on');
          this.mutate((p) => { p.clips.find((q) => q.id === id).transition.type = t.id; });
          preview();
        };
        grid.appendChild(cell);
      });
      b.appendChild(grid);
      b.appendChild(slider('Тривалість переходу', { min: 0.2, max: 2, step: 0.1, value: c.transition.dur, fmt: (v) => v.toFixed(1) + ' с', onInput: (v) => this.mutate((p) => { p.clips.find((q) => q.id === id).transition.dur = v; }, 'trd:' + id) }));
      const all = h('<button class="btn">Застосувати до всіх стиків</button>');
      all.onclick = () => { const tr = clone(this.clip(id).transition); this.mutate((p) => p.clips.forEach((q) => { q.transition = clone(tr); })); toast('Перехід застосовано до всіх'); };
      b.appendChild(all);
    });
  }

  newOverlay(kind, text) {
    const total = this.lay.total || 3;
    let start = this.player.T;
    const dur = Math.min(3, Math.max(0.5, total));
    if (start + dur > total) start = Math.max(0, total - dur);
    return kind === 'text'
      ? { id: uid(), kind, text, start, dur, x: 0.5, y: 0.5, size: 9, color: '#ffffff', font: 'sans', style: 'shadow', anim: 'pop', rot: 0 }
      : { id: uid(), kind, text, start, dur, x: 0.5, y: 0.4, size: 24, anim: 'pop', rot: 0 };
  }

  textSheet(id) {
    if (this.player.playing) this.togglePlay();
    let o = id ? this.overlay(id) : null;
    if (!o) {
      if (!this.p.clips.length) return toast('Спершу додайте відео або фото');
      const n = this.newOverlay('text', 'Ваш текст');
      this.mutate((p) => { p.overlays.push(n); });
      o = n; id = n.id;
      this.sel = { kind: 'overlay', id };
      this.renderTimeline(); this.renderToolbar();
    }
    this.player.opts.forceOverlay = id;
    this.player.editLoop(true);
    const set = (fn, key) => this.mutate((p) => fn(p.overlays.find((q) => q.id === id)), key);
    sheet('Текст', (b) => {
      const ta = h('<textarea class="txt" rows="2" placeholder="Напишіть текст…"></textarea>');
      ta.value = o.text === 'Ваш текст' ? '' : o.text;
      ta.oninput = () => set((x) => { x.text = ta.value || ' '; }, 'txt:' + id);
      b.appendChild(ta);
      setTimeout(() => ta.focus(), 250);
      b.appendChild(chips('Шрифт', FONTS, o.font, (v) => set((x) => { x.font = v; }), { scroll: true }));
      b.appendChild(swatches('Колір', TEXT_COLORS, o.color, (v) => set((x) => { x.color = v; })));
      const boxRow = swatches('Колір плашки', BOX_COLORS, o.bgColor || BOX_COLORS[0], (v) => set((x) => { x.bgColor = v; }));
      boxRow.style.display = o.style === 'box' ? '' : 'none';
      b.appendChild(chips('Стиль', TEXT_STYLES, o.style, (v) => { set((x) => { x.style = v; }); boxRow.style.display = v === 'box' ? '' : 'none'; }, { scroll: true }));
      b.appendChild(boxRow);
      b.appendChild(chips('Ефект (весь час)', TEXT_EFFECTS, o.effect || 'none', (v) => set((x) => { x.effect = v; }), { scroll: true }));
      b.appendChild(chips('Анімація появи', TEXT_ANIMS, o.anim, (v) => { set((x) => { x.anim = v; }); this.seek(this.overlay(id).start); this.togglePlay(); setTimeout(() => { if (this.player.playing) this.togglePlay(); this.player.opts.forceOverlay = id; }, 1200); }, { scroll: true }));
      b.appendChild(slider('Розмір', { min: 3, max: 30, step: 0.5, value: o.size, fmt: (v) => Math.round(v * 10) / 10, onInput: (v) => set((x) => { x.size = v; }, 'size:' + id) }));
      b.appendChild(h('<div class="note">Перетягуйте текст пальцем на відео, двома пальцями — збільшуйте та повертайте. Час показу — смуга на таймлайні.</div>'));
    }, { onClose: () => {
      this.player.opts.forceOverlay = null;
      this.player.editLoop(false);
      const x = this.overlay(id);
      if (x && !x.text.trim()) { this.mutate((p) => { p.overlays = p.overlays.filter((q) => q.id !== id); }); this.select(null); }
      this.player.requestDraw();
    } });
  }

  stickerSheet(replaceId) {
    if (!this.p.clips.length) return toast('Спершу додайте відео або фото');
    if (this.player.playing) this.togglePlay();
    sheet(replaceId ? 'Замінити стікер' : 'Стікер', (b, s) => {
      const grid = h('<div class="emoji-grid"></div>');
      STICKERS.forEach((e) => {
        const btn = h(`<button>${e}</button>`);
        btn.onclick = () => {
          if (replaceId) this.mutate((p) => { p.overlays.find((q) => q.id === replaceId).text = e; });
          else {
            const n = this.newOverlay('sticker', e);
            this.mutate((p) => { p.overlays.push(n); this.sel = { kind: 'overlay', id: n.id }; });
            toast('Перетягніть стікер на відео');
          }
          s.close();
          this.renderTimeline(); this.renderToolbar();
        };
        grid.appendChild(btn);
      });
      b.appendChild(grid);
    });
  }

  sizeSheet(id) {
    const o = this.overlay(id);
    this.player.opts.forceOverlay = id;
    this.player.editLoop(true);
    const set = (fn, key) => this.mutate((p) => fn(p.overlays.find((q) => q.id === id)), key);
    sheet(o.kind === 'text' ? 'Розмір і поворот' : 'Розмір і ефекти', (b) => {
      b.appendChild(slider('Розмір', { min: 3, max: o.kind === 'image' ? 100 : 80, step: 0.5, value: o.size, fmt: (v) => Math.round(v), onInput: (v) => set((x) => { x.size = v; }, 'size:' + id) }));
      b.appendChild(slider('Поворот', { min: -180, max: 180, value: Math.round(o.rot || 0), fmt: (v) => v + '°', onInput: (v) => set((x) => { x.rot = v; }, 'rot:' + id) }));
      if (o.kind === 'image') b.appendChild(slider('Прозорість', { min: 10, max: 100, value: Math.round((o.opacity == null ? 1 : o.opacity) * 100), fmt: (v) => v + '%', onInput: (v) => set((x) => { x.opacity = v / 100; }, 'op:' + id) }));
      if (o.kind !== 'text') {
        b.appendChild(chips('Анімація появи', TEXT_ANIMS.filter((a) => a.id !== 'type'), o.anim, (v) => set((x) => { x.anim = v; }), { scroll: true }));
        b.appendChild(chips('Ефект (весь час)', TEXT_EFFECTS.filter((e) => e.id !== 'wave' && e.id !== 'rainbow'), o.effect || 'none', (v) => set((x) => { x.effect = v; }), { scroll: true }));
      }
    }, { onClose: () => { this.player.opts.forceOverlay = null; this.player.editLoop(false); } });
  }

  imageStyleSheet(id) {
    const o = this.overlay(id);
    this.player.opts.forceOverlay = id;
    this.player.requestDraw();
    const set = (fn) => this.mutate((p) => fn(p.overlays.find((q) => q.id === id)));
    sheet('Вигляд фото', (b) => {
      b.appendChild(chips('Форма', IMAGE_SHAPES, o.shape || 'rect', (v) => set((x) => { x.shape = v; })));
      b.appendChild(swatches('Рамка', ['none', '#ffffff', '#111111', '#ffc83d', '#ff5b5b', '#ff7ac6', '#3dc1ff', '#20d39a'], o.border || 'none', (v) => set((x) => { x.border = v; })));
      b.lastChild.querySelector('.sw').style.background = 'linear-gradient(135deg, transparent 45%, #ff5b5b 45%, #ff5b5b 55%, transparent 55%), #2b2f3a';
      b.appendChild(toggleRow('Тінь під фото', o.shadow !== false, (v) => set((x) => { x.shadow = v; })));
      const rep = h(`<button class="btn">${icon('image')}Замінити фото</button>`);
      rep.onclick = () => filePicker('image/*', false, async (files) => {
        try {
          const m = await importFile(files[0]);
          if (m.type !== 'image') return toast('Це не фото');
          set((x) => { x.mediaId = m.id; x.ar = m.height / m.width; });
        } catch (e) { toast('Не вдалося відкрити фото'); }
      });
      b.appendChild(rep);
    }, { onClose: () => { this.player.opts.forceOverlay = null; this.player.requestDraw(); } });
  }

  timingSheet(id) {
    const o = this.overlay(id);
    const total = this.lay.total;
    sheet('Час показу', (b) => {
      b.appendChild(slider('З', { min: 0, max: Math.max(0.1, total - 0.3), step: 0.1, value: o.start, fmt: (v) => fmtTime(v, true), onInput: (v) => { this.mutate((p) => { const x = p.overlays.find((q) => q.id === id); x.start = v; x.dur = Math.min(x.dur, total - v); }, 'st:' + id); this.seek(v + 0.05); } }));
      b.appendChild(slider('Тривалість', { min: 0.3, max: Math.max(0.3, total), step: 0.1, value: o.dur, fmt: (v) => v.toFixed(1) + ' с', onInput: (v) => this.mutate((p) => { const x = p.overlays.find((q) => q.id === id); x.dur = Math.min(v, total - x.start); }, 'du:' + id) }));
      const all = h('<button class="btn">Показувати все відео</button>');
      all.onclick = () => { this.mutate((p) => { const x = p.overlays.find((q) => q.id === id); x.start = 0; x.dur = total; }); toast('Показується все відео'); };
      b.appendChild(all);
      b.appendChild(h('<div class="note">Також можна тягнути смугу на таймлайні, а правий край — щоб змінити тривалість.</div>'));
    });
  }

  // Original sound of the video clips (all at once). Used in its own sheet and in the music sheet.
  videoSoundRows(b) {
    const vids = this.p.clips.filter((c) => c.type === 'video');
    if (!vids.length) return;
    const avg = vids.reduce((a, c) => a + c.volume, 0) / vids.length;
    const sl = slider('Звук із відео (оригінальний)', { min: 0, max: 200, step: 5, value: Math.round(avg * 100), fmt: (v) => (v ? v + '%' : 'Вимкнено'), onInput: (v) => this.mutate((p) => p.clips.forEach((c) => { if (c.type === 'video') c.volume = v / 100; }), 'allvol') });
    b.appendChild(sl);
    const row = h('<div class="chips"></div>');
    [[0, 'Вимкнути'], [0.3, 'Тихо'], [1, 'Як знято']].forEach(([v, name]) => {
      const c = h(`<button class="chip">${name}</button>`);
      c.onclick = () => { this.mutate((p) => p.clips.forEach((q) => { if (q.type === 'video') q.volume = v; })); sl.set(Math.round(v * 100)); };
      row.appendChild(c);
    });
    b.appendChild(row);
    b.appendChild(h('<div class="note">Діє на всі відеокліпи. Для одного кліпу: торкніться його на таймлайні → «Звук».</div>'));
  }

  videoSoundSheet() {
    if (!this.p.clips.some((c) => c.type === 'video')) return toast('У проєкті немає відео зі звуком');
    sheet('Звук відео', (b) => this.videoSoundRows(b));
  }

  musicSheet() {
    if (this.player.playing) this.togglePlay();
    const audio = new Audio();
    audio.loop = true;
    const pv = { id: null, closed: false }; // preview state
    let nowBar, list;
    const trackRow = (id) => list && list.querySelector(`[data-id="${id}"]`);
    const paint = (state) => {
      // state: null | {id, loading}
      list && list.querySelectorAll('.trk').forEach((r) => {
        const t = TRACKS.find((x) => x.id === r.dataset.id);
        const mine = state && state.id === t.id;
        r.classList.toggle('loading', !!(mine && state.loading));
        r.classList.toggle('playing', !!(mine && !state.loading));
        $('.pl', r).innerHTML = mine ? (state.loading ? '<span class="spin"></span>' : icon('pause')) : icon('play');
        $('.nm span', r).textContent = mine && state.loading ? 'Створюємо мелодію… кілька секунд' : mine ? 'Грає — торкніться ⏸, щоб зупинити' : `${t.mood} · ${t.bpm} BPM`;
      });
      if (!nowBar) return;
      if (!state) { nowBar.hidden = true; return; }
      const t = TRACKS.find((x) => x.id === state.id);
      nowBar.hidden = false;
      $('.nb-txt', nowBar).innerHTML = state.loading ? `<span class="spin"></span>Створюємо «${esc(t.name)}»…` : `${icon('volume')}Грає: «${esc(t.name)}»`;
    };
    const stop = () => { audio.pause(); pv.id = null; paint(null); };
    const preview = async (t) => {
      if (pv.id === t.id) return stop();
      stop();
      pv.id = t.id;
      paint({ id: t.id, loading: !isTrackReady(t.id) });
      const buf = await renderTrack(t.id);
      if (pv.closed || pv.id !== t.id) return; // closed or switched while it was being created
      audio.src = URL.createObjectURL(wavBlob(buf));
      audio.play().catch(() => {});
      paint({ id: t.id, loading: false });
    };
    sheet('Музика', (b) => {
      nowBar = h(`<div class="nowbar" hidden><span class="nb-txt"></span><button class="nb-stop">${icon('stop')}Стоп</button></div>`);
      $('.nb-stop', nowBar).onclick = stop;
      b.appendChild(nowBar);
      const m = this.p.music;
      if (m) {
        const name = m.source === 'builtin' ? TRACKS.find((t) => t.id === m.trackId)?.name : m.name;
        b.appendChild(h(`<div class="trk on"><div class="cov" style="background:var(--music-bar)">${icon('music')}</div><div class="nm"><b>${esc(name || 'Музика')}</b><span>Звучить у вашому відео</span></div></div>`));
        const listen = h(`<button class="btn">${icon('play')}Прослухати разом з відео</button>`);
        const updListen = () => { listen.innerHTML = this.player.playing ? `${icon('pause')}Зупинити` : `${icon('play')}Прослухати разом з відео`; };
        listen.onclick = () => { stop(); if (!this.player.playing && this.player.T >= this.lay.total - 0.1) this.seek(0); this.togglePlay(); updListen(); };
        this.onEndHook = updListen;
        b.appendChild(listen);
        const set = (fn, key) => this.mutate((p) => fn(p.music), key);
        b.appendChild(slider('Гучність музики', { min: 0, max: 100, value: Math.round(m.volume * 100), fmt: (v) => v + '%', onInput: (v) => set((x) => { x.volume = v / 100; }, 'mv') }));
        this.videoSoundRows(b);
        const len = m.duration || 30;
        b.appendChild(slider('Почати трек з', { min: 0, max: Math.max(1, Math.floor(len - 1)), step: 0.5, value: Math.min(m.offset || 0, len - 1), fmt: (v) => fmtTime(v), onInput: (v) => set((x) => { x.offset = v; }, 'moff') }));
        b.appendChild(toggleRow('Плавна поява', !!m.fadeIn, (v) => set((x) => { x.fadeIn = v; })));
        b.appendChild(toggleRow('Плавне згасання в кінці', !!m.fadeOut, (v) => set((x) => { x.fadeOut = v; })));
        const del = h(`<button class="btn danger">${icon('trash')}Прибрати музику</button>`);
        del.onclick = () => { this.mutate((p) => { p.music = null; }); closeSheet(); toast('Музику прибрано'); };
        b.appendChild(del);
        b.appendChild(h('<div class="section-title">Замінити на іншу</div>'));
      } else {
        this.videoSoundRows(b);
      }
      const pick = h(`<button class="btn primary">${icon('folder')}Вибрати пісню з телефону</button>`);
      pick.onclick = () => filePicker('audio/*', false, async (files) => {
        stop();
        const pm = progressModal('Відкриваємо пісню'); pm.hideCancel(); pm.set(0.5, files[0].name);
        try {
          const rec = await importFile(files[0]);
          pm.close();
          if (rec.type !== 'audio') return toast('Це не аудіофайл');
          this.setMusic({ source: 'file', mediaId: rec.id, name: rec.name, duration: rec.duration });
        } catch (e) { pm.close(); toast('Не вдалося відкрити: ' + (e.message || '')); }
      });
      b.appendChild(pick);
      b.appendChild(h('<div class="section-title">Вбудована бібліотека</div>'));
      b.appendChild(h('<div class="note">▶ — прослухати, «Додати» — поставити у відео. Першого разу мелодія створюється кілька секунд.</div>'));
      list = h('<div class="track-list"></div>');
      TRACKS.forEach((t) => {
        const on = m && m.source === 'builtin' && m.trackId === t.id;
        const row = h(`<div class="trk ${on ? 'on' : ''}" data-id="${t.id}"><button class="pl" aria-label="Прослухати">${icon('play')}</button><div class="nm"><b>${esc(t.name)}</b><span></span></div><button class="use">${on ? 'Обрано' : 'Додати'}</button></div>`);
        $('.pl', row).style.background = t.color;
        $('.pl', row).onclick = () => preview(t);
        $('.use', row).onclick = async () => {
          if (on) return;
          stop();
          const use = $('.use', row);
          if (!isTrackReady(t.id)) {
            use.innerHTML = '<span class="spin dark"></span>';
            paint({ id: t.id, loading: true });
          }
          await renderTrack(t.id);
          if (pv.closed) return;
          this.setMusic({ source: 'builtin', trackId: t.id, duration: trackLength(t) });
        };
        list.appendChild(row);
      });
      b.appendChild(list);
      paint(null);
      b.appendChild(h('<div class="note">Мелодії створюються прямо на телефоні — їх можна вільно використовувати.</div>'));
    }, { onClose: () => { this.onEndHook = null; pv.closed = true; audio.pause(); audio.removeAttribute('src'); if (this.player.playing) this.togglePlay(); } });
  }

  setMusic(m) {
    const prev = this.p.music;
    this.mutate((p) => { p.music = { volume: prev ? prev.volume : 0.8, fadeIn: prev ? prev.fadeIn : false, fadeOut: prev ? prev.fadeOut : true, offset: 0, ...m }; });
    toast('Музику додано');
    this.musicSheet();
  }

  formatSheet() {
    sheet('Формат відео', (b) => {
      b.appendChild(aspectPicker(this.p.aspect, (a) => this.mutate((p) => { p.aspect = a; })));
      b.appendChild(swatches('Колір фону (видно при «Вмістити»)', BG_COLORS, this.p.bg, (v) => this.mutate((p) => { p.bg = v; })));
    });
  }

  // ------------------------------------------------ export
  exportSheet() {
    if (this.player.playing) this.togglePlay();
    if (!this.p.clips.length) return toast('Спершу додайте відео або фото');
    if (!exportSupported()) return modal({ title: 'Експорт недоступний', text: 'Цей браузер не вміє кодувати відео. Відкрийте «Кадр» у свіжому Google Chrome.', cancel: null });
    let res = +(localStorage.getItem('kadr.res') || 1080), fps = +(localStorage.getItem('kadr.fps') || 30);
    sheet('Зберегти відео', (b, s) => {
      b.appendChild(chips('Якість', [{ id: 720, name: '720p · менший файл' }, { id: 1080, name: '1080p · Full HD' }], res, (v) => { res = v; }));
      b.appendChild(chips('Кадрів за секунду', [{ id: 30, name: '30 fps' }, { id: 60, name: '60 fps · плавніше' }], fps, (v) => { fps = v; }));
      b.appendChild(h(`<div class="note">Тривалість: ${fmtTime(this.lay.total, true)}. Відео створюється на телефоні — не вимикайте екран і не перемикайте застосунок.</div>`));
      const go = h(`<button class="btn primary">${icon('download')}Створити відео</button>`);
      go.onclick = () => { localStorage.setItem('kadr.res', res); localStorage.setItem('kadr.fps', fps); s.close(); this.runExport(res, fps); };
      b.appendChild(go);
    });
  }

  async runExport(res, fps) {
    this.saveNow();
    const pm = progressModal('Створюємо відео');
    const ac = new AbortController();
    pm.onCancel(() => ac.abort());
    let lock = null;
    try { lock = await navigator.wakeLock?.request('screen'); } catch (e) { /* not critical */ }
    try {
      const out = await exportVideo(clone(this.p), {
        res, fps, signal: ac.signal,
        onProgress: (p, txt, eta) => pm.set(p, eta != null ? `${txt} Залишилось ~${Math.max(1, Math.round(eta))} с` : txt),
      });
      pm.close();
      this.showResult(out);
    } catch (e) {
      pm.close();
      if (e.name === 'AbortError') toast('Скасовано');
      else { console.error(e); modal({ title: 'Не вдалося створити відео', text: (e.message || String(e)) + (res === 1080 ? ' Спробуйте якість 720p.' : ''), cancel: null }); }
    } finally {
      try { lock && lock.release(); } catch (e) { /* ignore */ }
    }
  }

  showResult(out) {
    const url = URL.createObjectURL(out.blob);
    const d = new Date();
    const name = `kadr-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.mp4`;
    const file = new File([out.blob], name, { type: 'video/mp4' });
    const canShare = navigator.canShare && navigator.canShare({ files: [file] });
    const el = h(`<div class="modal-wrap"><div class="modal result">
      <h3>Готово! 🎉</h3>
      <video src="${url}" controls playsinline></video>
      <p>${out.width}×${out.height} · ${fmtTime(out.duration, true)} · ${(out.blob.size / 1048576).toFixed(1)} МБ</p>
      ${canShare ? `<button class="btn primary share">${icon('share')}Поділитися / в галерею</button>` : ''}
      <button class="btn ${canShare ? '' : 'primary'} dl">${icon('download')}Завантажити файл</button>
      <button class="btn close">Закрити</button>
    </div></div>`);
    document.body.appendChild(el);
    const sh = $('.share', el);
    if (sh) sh.onclick = () => navigator.share({ files: [file], title: this.p.name }).catch(() => {});
    $('.dl', el).onclick = () => { const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); toast('Файл у «Завантаженнях»'); };
    $('.close', el).onclick = () => { el.remove(); URL.revokeObjectURL(url); };
  }
}

function demoFor(id) {
  const anim = {
    none: '',
    fade: '<i style="animation:trf 1.6s infinite"></i>',
    black: '<i style="background:#000;animation:trf2 1.6s infinite"></i>',
    white: '<i style="background:#fff;animation:trf2 1.6s infinite"></i>',
    slideleft: '<i style="animation:trsl 1.6s infinite"></i>',
    slideup: '<i style="animation:trsu 1.6s infinite"></i>',
    zoom: '<i style="animation:trz 1.6s infinite"></i>',
    wipe: '<i style="animation:trw 1.6s infinite"></i>',
    circle: '<i style="animation:trc 1.6s infinite"></i>',
  };
  return anim[id] || '';
}
document.head.appendChild(h(`<style>
@keyframes trf{0%,20%{opacity:0}80%,100%{opacity:1}}
@keyframes trf2{0%,10%{opacity:0}50%{opacity:1}90%,100%{opacity:0}}
@keyframes trsl{0%,15%{transform:translateX(100%)}85%,100%{transform:translateX(0)}}
@keyframes trsu{0%,15%{transform:translateY(100%)}85%,100%{transform:translateY(0)}}
@keyframes trz{0%,15%{transform:scale(1.8);opacity:0}85%,100%{transform:scale(1);opacity:1}}
@keyframes trw{0%,15%{clip-path:inset(0 100% 0 0)}85%,100%{clip-path:inset(0 0 0 0)}}
@keyframes trc{0%,15%{clip-path:circle(0)}85%,100%{clip-path:circle(75%)}}
</style>`));

// ---------------------------------------------------------------- routing & boot
addEventListener('popstate', () => {
  if (document.querySelector('.modal-wrap')) { history.pushState({ v: 'ed' }, ''); return; }
  if (openSheet) { closeSheet(); if (editorCtx) history.pushState({ v: 'ed' }, ''); return; }
  if (editorCtx) showHome();
});

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

showHome();
