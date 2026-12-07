// Real-time preview: plays clips with <video> elements and draws them through the shared renderer.
import { layout, activeAt, srcTimeAt } from './model.js';
import { renderFrame } from './render.js';
import { mediaUrl, imageBitmap } from './media.js';
import { renderTrack, wavBlob } from './music.js';

export class Player {
  constructor(canvas, { onTime, onEnd } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onTime = onTime || (() => {});
    this.onEnd = onEnd || (() => {});
    this.videos = new Map(); // clipId -> {v, mediaId}
    this.bitmaps = new Map(); // mediaId -> ImageBitmap
    this.T = 0;
    this.playing = false;
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.musicKey = null;
    this.opts = { getImage: (id) => this.bitmaps.get(id) };
    this.raf = null;
    this.drawQueued = false;
  }

  setProject(project) {
    this.project = project;
    this.lay = layout(project);
    if (this.T > this.lay.total) this.T = this.lay.total;
    this.syncMusicSource();
    this.ensureElements();
    this.requestDraw();
  }

  get total() { return this.lay ? this.lay.total : 0; }

  async syncMusicSource() {
    const m = this.project.music;
    const key = m ? (m.source === 'builtin' ? 'b:' + m.trackId : 'f:' + m.mediaId) : null;
    if (key === this.musicKey) return;
    this.musicKey = key;
    this.audio.pause();
    if (!m) { this.audio.removeAttribute('src'); return; }
    let url;
    if (m.source === 'builtin') url = URL.createObjectURL(wavBlob(await renderTrack(m.trackId)));
    else url = await mediaUrl(m.mediaId);
    if (this.musicKey !== key) return;
    this.audio.src = url;
    this.audio.loop = true;
    if (this.playing) this.syncMusic(true);
  }

  // Keep video elements only for clips near the playhead (phones have few hardware decoders).
  ensureElements() {
    if (!this.lay) return;
    const act = activeAt(this.lay, this.T);
    const keep = new Set();
    if (act) {
      const i = act.a.index;
      for (let k = i - 1; k <= i + 2; k++) {
        const it = this.lay.items[k];
        if (it) keep.add(it.clip.id);
      }
    }
    for (const [id, rec] of this.videos) {
      const clip = this.lay.items.find((it) => it.clip.id === id);
      if (!keep.has(id) || !clip || clip.clip.mediaId !== rec.mediaId) {
        rec.v.pause(); rec.v.removeAttribute('src'); rec.v.load();
        this.videos.delete(id);
      }
    }
    for (const o of this.project.overlays) {
      if (o.kind === 'image' && !this.bitmaps.has(o.mediaId)) {
        this.bitmaps.set(o.mediaId, null);
        imageBitmap(o.mediaId).then((b) => { this.bitmaps.set(o.mediaId, b); this.requestDraw(); }).catch(() => {});
      }
    }
    for (const it of this.lay.items) {
      const c = it.clip;
      if (c.type === 'image') {
        if (!this.bitmaps.has(c.mediaId)) {
          this.bitmaps.set(c.mediaId, null);
          imageBitmap(c.mediaId).then((b) => { this.bitmaps.set(c.mediaId, b); this.requestDraw(); });
        }
        continue;
      }
      if (!keep.has(c.id) || this.videos.has(c.id)) continue;
      const v = document.createElement('video');
      v.playsInline = true; v.preload = 'auto'; v.muted = true;
      const rec = { v, mediaId: c.mediaId, ready: false };
      this.videos.set(c.id, rec);
      mediaUrl(c.mediaId).then((u) => {
        v.src = u;
        v.currentTime = srcTimeAt(it, Math.max(this.T, it.start));
      });
      v.addEventListener('loadeddata', () => { rec.ready = true; this.requestDraw(); });
      v.addEventListener('seeked', () => { rec.ready = true; this.requestDraw(); if (rec.pending != null) { const p = rec.pending; rec.pending = null; this.seekVideo(rec, p); } });
    }
  }

  seekVideo(rec, t) {
    if (rec.v.seeking) { rec.pending = t; return; }
    if (Math.abs(rec.v.currentTime - t) > 0.02) rec.v.currentTime = t;
  }

  source(it) {
    const c = it.clip;
    if (c.type === 'image') {
      const b = this.bitmaps.get(c.mediaId);
      return b ? { img: b, w: b.width, h: b.height, rot: 0 } : null;
    }
    const rec = this.videos.get(c.id);
    if (!rec || !rec.ready || rec.v.readyState < 2) return null;
    return { img: rec.v, w: rec.v.videoWidth, h: rec.v.videoHeight, rot: 0 };
  }

  draw() {
    this.drawQueued = false;
    if (!this.lay) return;
    const { width: W, height: H } = this.canvas;
    renderFrame(this.ctx, W, H, this.project, this.lay, this.T, (it) => this.source(it), this.opts);
  }

  // While a text/sticker is being edited, keep redrawing so its effect is visible.
  editLoop(on) {
    cancelAnimationFrame(this.editRaf);
    this.opts.now = null;
    if (!on) { this.requestDraw(); return; }
    const t0 = performance.now();
    const tick = () => {
      if (!this.playing) { this.opts.now = ((performance.now() - t0) / 1000) % 600; this.draw(); }
      this.editRaf = requestAnimationFrame(tick);
    };
    this.editRaf = requestAnimationFrame(tick);
  }

  requestDraw() {
    if (this.drawQueued || this.playing) return;
    this.drawQueued = true;
    requestAnimationFrame(() => this.draw());
  }

  seek(T) {
    this.T = Math.max(0, Math.min(T, this.total));
    this.ensureElements();
    const act = activeAt(this.lay, this.T);
    if (act) {
      for (const it of [act.a, act.b].filter(Boolean)) {
        const rec = this.videos.get(it.clip.id);
        if (rec) this.seekVideo(rec, srcTimeAt(it, this.T));
      }
    }
    if (this.playing) { this.t0 = performance.now(); this.T0 = this.T; this.syncMusic(true); }
    this.requestDraw();
  }

  syncMusic(force) {
    const m = this.project.music;
    const a = this.audio;
    if (!m || !a.src) return;
    const dur = a.duration || 0;
    if (!dur) return;
    const want = ((m.offset || 0) + this.T) % dur;
    if (force || Math.abs(a.currentTime - want) > 0.3) a.currentTime = want;
    const total = this.total;
    let vol = m.volume;
    if (m.fadeIn) vol *= Math.min(1, this.T / Math.min(1.5, total / 4));
    if (m.fadeOut) vol *= Math.min(1, (total - this.T) / Math.min(2.5, total / 3));
    a.volume = Math.max(0, Math.min(1, vol));
    if (this.playing && a.paused) a.play().catch(() => {});
  }

  play() {
    if (!this.lay || !this.lay.items.length) return;
    if (this.T >= this.total - 0.05) this.T = 0;
    this.playing = true;
    this.t0 = performance.now();
    this.T0 = this.T;
    this.syncMusic(true);
    const tick = () => {
      if (!this.playing) return;
      this.T = this.T0 + (performance.now() - this.t0) / 1000;
      if (this.T >= this.total) {
        this.T = this.total;
        this.pause();
        this.onEnd();
        return;
      }
      this.ensureElements();
      const act = activeAt(this.lay, this.T);
      const live = new Set();
      for (const it of [act.a, act.b].filter(Boolean)) {
        const c = it.clip;
        if (c.type !== 'video') continue;
        const rec = this.videos.get(c.id);
        if (!rec) continue;
        live.add(c.id);
        const v = rec.v;
        const want = srcTimeAt(it, this.T);
        if (v.playbackRate !== c.speed) v.playbackRate = c.speed;
        v.muted = c.volume <= 0;
        let vol = Math.min(1, c.volume);
        if (act.b) vol *= it === act.a ? 1 - act.p : act.p;
        v.volume = Math.max(0, Math.min(1, vol));
        if (v.paused && !v.seeking) {
          if (Math.abs(v.currentTime - want) > 0.08) v.currentTime = want;
          v.play().catch(() => { v.muted = true; v.play().catch(() => {}); });
        } else if (!v.seeking && Math.abs(v.currentTime - want) > 0.35) {
          v.currentTime = want;
        }
        if (want >= c.out - 0.03) v.pause();
      }
      // pre-roll the next clip so it starts without a black frame
      const nxt = this.lay.items[act.a.index + 1];
      if (nxt && nxt.clip.type === 'video' && nxt.start - this.T < 1.2 && !live.has(nxt.clip.id)) {
        const rec = this.videos.get(nxt.clip.id);
        if (rec && rec.v.paused && !rec.v.seeking && Math.abs(rec.v.currentTime - nxt.clip.in) > 0.05) rec.v.currentTime = nxt.clip.in;
      }
      for (const [id, rec] of this.videos) if (!live.has(id) && !rec.v.paused) rec.v.pause();
      this.syncMusic(false);
      this.draw();
      this.onTime(this.T);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  pause() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    for (const rec of this.videos.values()) rec.v.pause();
    this.audio.pause();
    this.requestDraw();
    this.onTime(this.T);
  }

  destroy() {
    this.pause();
    for (const rec of this.videos.values()) { rec.v.removeAttribute('src'); rec.v.load(); }
    this.videos.clear();
    this.audio.removeAttribute('src');
  }
}
