// Export: renders every frame with the shared renderer, encodes H.264 + AAC with WebCodecs
// and muxes into an MP4 — all on the phone.
import { Muxer, ArrayBufferTarget } from '../vendor/mp4-muxer.mjs';
import { ASPECTS, layout, activeAt, srcTimeAt } from './model.js';
import { renderFrame } from './render.js';
import { getMedia, mediaUrl, imageBitmap, audioBuffer } from './media.js';
import { DecodedSource, SeekSource } from './demux.js';
import { renderTrack } from './music.js';

export function exportSupported() {
  return 'VideoEncoder' in window && 'VideoFrame' in window;
}

export function outputSize(aspect, res) {
  const a = ASPECTS[aspect];
  const short = res; // 720 or 1080
  let w, h;
  if (a.w <= a.h) { w = short; h = Math.round((short * a.h) / a.w); } else { h = short; w = Math.round((short * a.w) / a.h); }
  return { w: w - (w % 2), h: h - (h % 2) };
}

async function pickVideoConfig(w, h, fps) {
  const bitrate = Math.round(w * h * fps * 0.14);
  const codecs = ['avc1.640033', 'avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.42001f'];
  for (const codec of codecs) {
    for (const hw of ['prefer-hardware', 'no-preference']) {
      const cfg = { codec, width: w, height: h, bitrate, framerate: fps, hardwareAcceleration: hw, avc: { format: 'avc' }, latencyMode: 'quality' };
      try {
        const s = await VideoEncoder.isConfigSupported(cfg);
        if (s.supported) return cfg;
      } catch (e) { /* try next */ }
    }
  }
  throw new Error('Цей браузер не вміє кодувати H.264 відео такого розміру. Спробуйте 720p.');
}

async function pickAudioConfig() {
  if (!('AudioEncoder' in window)) return null;
  const opts = [
    { muxCodec: 'aac', cfg: { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 } },
    { muxCodec: 'aac', cfg: { codec: 'mp4a.40.2', sampleRate: 44100, numberOfChannels: 2, bitrate: 160000 } },
    { muxCodec: 'opus', cfg: { codec: 'opus', sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 } },
  ];
  for (const o of opts) {
    try { const s = await AudioEncoder.isConfigSupported(o.cfg); if (s.supported) return o; } catch (e) { /* next */ }
  }
  return null;
}

// Mix all audio of the project into one AudioBuffer.
export async function mixAudio(project, lay, sampleRate) {
  const total = lay.total;
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(total * sampleRate)), sampleRate);
  let any = false;
  for (const it of lay.items) {
    const c = it.clip;
    if (c.type !== 'video' || c.volume <= 0) continue;
    const buf = await audioBuffer(c.mediaId);
    if (!buf) continue;
    any = true;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = c.speed;
    const g = ctx.createGain();
    const v = c.volume;
    // fade in/out across transitions to avoid clicks
    const prev = lay.items[it.index - 1];
    const fi = prev && prev.overlapNext ? prev.overlapNext : 0.02;
    const fo = it.overlapNext || 0.02;
    g.gain.setValueAtTime(0, it.start);
    g.gain.linearRampToValueAtTime(v, it.start + fi);
    g.gain.setValueAtTime(v, Math.max(it.start + fi, it.end - fo));
    g.gain.linearRampToValueAtTime(0, it.end);
    src.connect(g); g.connect(ctx.destination);
    src.start(it.start, c.in, c.out - c.in);
  }
  const m = project.music;
  if (m && m.volume > 0) {
    let buf = null;
    try { buf = m.source === 'builtin' ? await renderTrack(m.trackId) : await audioBuffer(m.mediaId); } catch (e) { buf = null; }
    if (buf) {
      any = true;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.loopStart = 0; src.loopEnd = buf.duration;
      const g = ctx.createGain();
      const fin = m.fadeIn ? Math.min(1.5, total / 4) : 0.02;
      const fout = m.fadeOut ? Math.min(2.5, total / 3) : 0.05;
      g.gain.setValueAtTime(0, 0);
      g.gain.linearRampToValueAtTime(m.volume, fin);
      g.gain.setValueAtTime(m.volume, Math.max(fin, total - fout));
      g.gain.linearRampToValueAtTime(0, total);
      src.connect(g); g.connect(ctx.destination);
      src.start(0, (m.offset || 0) % buf.duration);
    }
  }
  if (!any) return null;
  return ctx.startRendering();
}

export async function exportVideo(project, { res = 1080, fps = 30, onProgress, signal }) {
  if (!exportSupported()) throw new Error('Експорт потребує свіжого Chrome (WebCodecs).');
  const lay = layout(project);
  if (!lay.items.length) throw new Error('Додайте хоча б один кліп.');
  const { w: W, h: H } = outputSize(project.aspect, res);
  const vcfg = await pickVideoConfig(W, H, fps);
  const acfg = await pickAudioConfig();

  onProgress && onProgress(0, 'Готуємо звук…');
  const audio = acfg ? await mixAudio(project, lay, acfg.cfg.sampleRate) : null;

  const muxer = new Muxer({
    target: new ArrayBufferTarget(),
    video: { codec: 'avc', width: W, height: H, frameRate: fps },
    audio: audio ? { codec: acfg.muxCodec, numberOfChannels: 2, sampleRate: acfg.cfg.sampleRate } : undefined,
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  let encErr = null;
  const venc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { encErr = e; } });
  venc.configure(vcfg);

  // Encode audio first (fast).
  if (audio) {
    const aenc = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: (e) => { encErr = e; } });
    aenc.configure(acfg.cfg);
    const sr = audio.sampleRate;
    const L = audio.getChannelData(0), R = audio.numberOfChannels > 1 ? audio.getChannelData(1) : L;
    const N = 1024 * 4;
    for (let i = 0; i < audio.length; i += N) {
      const n = Math.min(N, audio.length - i);
      const data = new Float32Array(n * 2);
      data.set(L.subarray(i, i + n), 0);
      data.set(R.subarray(i, i + n), n);
      const ad = new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((i / sr) * 1e6), data });
      aenc.encode(ad);
      ad.close();
    }
    await aenc.flush();
    aenc.close();
  }

  // Prepare frame sources.
  const sources = new Map(); // clip id -> source
  let usedFallback = false;
  for (const it of lay.items) {
    const c = it.clip;
    if (c.type === 'image') { sources.set(c.id, { image: await imageBitmap(c.mediaId) }); continue; }
    const m = await getMedia(c.mediaId);
    let s = null;
    try { s = await DecodedSource.create(m.blob); } catch (e) { console.warn('WebCodecs decode unavailable, fallback', e); }
    if (!s) { s = await SeekSource.create(await mediaUrl(c.mediaId)); usedFallback = true; }
    sources.set(c.id, s);
  }

  const overlayImages = new Map();
  for (const o of project.overlays) if (o.kind === 'image' && !overlayImages.has(o.mediaId)) overlayImages.set(o.mediaId, await imageBitmap(o.mediaId));
  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d', { alpha: false });
  const nFrames = Math.max(1, Math.round(lay.total * fps));
  const started = performance.now();

  try {
    for (let i = 0; i < nFrames; i++) {
      if (signal && signal.aborted) throw new DOMException('cancelled', 'AbortError');
      if (encErr) throw encErr;
      const T = i / fps;
      const act = activeAt(lay, T);
      const frames = new Map();
      for (const it of [act.a, act.b].filter(Boolean)) {
        const s = sources.get(it.clip.id);
        if (s.image) frames.set(it.clip.id, { img: s.image, w: s.image.width, h: s.image.height, rot: 0 });
        else frames.set(it.clip.id, await s.frameAt(srcTimeAt(it, T)));
      }
      renderFrame(ctx, W, H, project, lay, T, (it) => frames.get(it.clip.id), { getImage: (id) => overlayImages.get(id) });
      const vf = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      venc.encode(vf, { keyFrame: i % (fps * 2) === 0 });
      vf.close();
      while (venc.encodeQueueSize > 3) await new Promise((r) => setTimeout(r, 5));
      if (onProgress && (i % 3 === 0 || i === nFrames - 1)) {
        const el = (performance.now() - started) / 1000;
        const eta = i > 5 ? (el / (i + 1)) * (nFrames - i - 1) : null;
        onProgress((i + 1) / nFrames, 'Кодуємо відео…', eta);
      }
    }
    await venc.flush();
  } finally {
    try { venc.close(); } catch (e) { /* closed */ }
    for (const s of sources.values()) if (s.close) s.close();
  }
  muxer.finalize();
  const blob = new Blob([muxer.target.buffer], { type: 'video/mp4' });
  return { blob, width: W, height: H, duration: lay.total, usedFallback, audioCodec: acfg && audio ? acfg.muxCodec : null };
}
