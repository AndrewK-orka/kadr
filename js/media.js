// Importing photos/videos/audio from the phone and caching decoded resources.
import { db } from './db.js';
import { uid } from './model.js';

const urlCache = new Map(); // mediaId -> objectURL
const mediaCache = new Map(); // mediaId -> record
const bitmapCache = new Map(); // mediaId -> ImageBitmap
const thumbUrlCache = new Map(); // mediaId -> [urls]

export async function getMedia(id) {
  if (mediaCache.has(id)) return mediaCache.get(id);
  const m = await db.get('media', id);
  if (m) mediaCache.set(id, m);
  return m;
}

export async function mediaUrl(id) {
  if (urlCache.has(id)) return urlCache.get(id);
  const m = await getMedia(id);
  if (!m) return null;
  const u = URL.createObjectURL(m.blob);
  urlCache.set(id, u);
  return u;
}

export async function thumbUrls(id) {
  if (thumbUrlCache.has(id)) return thumbUrlCache.get(id);
  const m = await getMedia(id);
  const urls = (m && m.thumbs ? m.thumbs : []).map((b) => URL.createObjectURL(b));
  thumbUrlCache.set(id, urls);
  return urls;
}

export async function imageBitmap(id) {
  if (bitmapCache.has(id)) return bitmapCache.get(id);
  const m = await getMedia(id);
  const bmp = await createImageBitmap(m.blob, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(m.blob));
  bitmapCache.set(id, bmp);
  return bmp;
}

function loadVideo(url) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.src = url;
    v.onloadeddata = () => resolve(v);
    v.onerror = () => reject(new Error('Не вдалося відкрити відео'));
  });
}

function seek(v, t) {
  return new Promise((resolve) => {
    const done = () => { v.removeEventListener('seeked', done); resolve(); };
    v.addEventListener('seeked', done);
    v.currentTime = t;
    setTimeout(done, 3000);
  });
}

function snap(source, sw, sh, maxSide = 160) {
  const k = maxSide / Math.max(sw, sh);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(sw * k));
  c.height = Math.max(1, Math.round(sh * k));
  c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.7));
}

export async function importFile(file, onStep) {
  const id = uid();
  if (file.type.startsWith('image/')) {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(file));
    const thumb = await snap(bmp, bmp.width, bmp.height);
    const rec = { id, type: 'image', name: file.name, blob: file, mime: file.type, width: bmp.width, height: bmp.height, duration: 3, thumbs: [thumb], added: Date.now() };
    await db.put('media', rec);
    mediaCache.set(id, rec);
    bitmapCache.set(id, bmp);
    return rec;
  }
  if (file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|3gp|mkv)$/i.test(file.name)) {
    const url = URL.createObjectURL(file);
    const v = await loadVideo(url);
    const duration = isFinite(v.duration) ? v.duration : 0;
    const n = Math.max(2, Math.min(12, Math.ceil(duration / 1.5)));
    const thumbs = [];
    for (let i = 0; i < n; i++) {
      await seek(v, Math.min(duration - 0.05, ((i + 0.5) / n) * duration));
      thumbs.push(await snap(v, v.videoWidth, v.videoHeight));
      onStep && onStep((i + 1) / n);
    }
    const rec = { id, type: 'video', name: file.name, blob: file, mime: file.type, width: v.videoWidth, height: v.videoHeight, duration, thumbs, added: Date.now() };
    v.removeAttribute('src');
    v.load();
    await db.put('media', rec);
    mediaCache.set(id, rec);
    urlCache.set(id, url);
    return rec;
  }
  if (file.type.startsWith('audio/') || /\.(mp3|m4a|aac|wav|ogg|opus|flac)$/i.test(file.name)) {
    const buf = await decodeAudio(file);
    const rec = { id, type: 'audio', name: file.name.replace(/\.[^.]+$/, ''), blob: file, mime: file.type, duration: buf.duration, added: Date.now() };
    await db.put('media', rec);
    mediaCache.set(id, rec);
    audioCache.set(id, buf);
    return rec;
  }
  throw new Error('Цей тип файлу не підтримується: ' + file.name);
}

// ---- audio decoding (for export mix and waveform) ----
const audioCache = new Map();
let decodeCtx = null;

async function decodeAudio(blob) {
  decodeCtx = decodeCtx || new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 48000 });
  const ab = await blob.arrayBuffer();
  return decodeCtx.decodeAudioData(ab);
}

// Returns AudioBuffer of a media (video sound track or audio file), or null if it has no audio.
export async function audioBuffer(id) {
  if (audioCache.has(id)) return audioCache.get(id);
  const m = await getMedia(id);
  let buf = null;
  try { buf = await decodeAudio(m.blob); } catch (e) { buf = null; }
  audioCache.set(id, buf);
  return buf;
}

export async function deleteMediaIfUnused(ids, projects) {
  const used = new Set();
  for (const p of projects) {
    p.clips.forEach((c) => used.add(c.mediaId));
    if (p.music && p.music.mediaId) used.add(p.music.mediaId);
    (p.overlays || []).forEach((o) => { if (o.mediaId) used.add(o.mediaId); });
  }
  for (const id of ids) {
    if (!used.has(id)) {
      await db.del('media', id);
      mediaCache.delete(id);
      if (urlCache.has(id)) { URL.revokeObjectURL(urlCache.get(id)); urlCache.delete(id); }
    }
  }
}
