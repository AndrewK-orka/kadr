import { db } from './db.js';
// Built-in music library. Tracks are synthesized on the phone (Web Audio), so there are
// no audio files to download and no licensing questions.

export const TRACKS = [
  { id: 'sunny', name: 'Сонячний ранок', mood: 'Легка, позитивна', bpm: 110, root: 60, scale: 'major', prog: [0, 4, 5, 3], drums: 'pop', lead: 'arp', leadWave: 'triangle', pad: 'sawtooth', color: '#FFB547' },
  { id: 'lofi', name: 'Лоу-фай вечір', mood: 'Затишна, повільна', bpm: 78, root: 57, scale: 'minor', prog: [0, 5, 2, 6], sevenths: true, drums: 'lofi', lead: 'keys', leadWave: 'triangle', pad: 'triangle', lofi: true, color: '#9B8CFF' },
  { id: 'party', name: 'Свято', mood: 'Танцювальна', bpm: 124, root: 62, scale: 'major', prog: [0, 3, 5, 4], drums: 'four', lead: 'stabs', leadWave: 'sawtooth', pad: 'sawtooth', color: '#FF5C8A' },
  { id: 'calm', name: 'Спокій', mood: 'Ембієнт, медитативна', bpm: 66, root: 55, scale: 'major', prog: [0, 2, 3, 3], drums: 'none', lead: 'slowarp', leadWave: 'sine', pad: 'triangle', color: '#5BC8AF' },
  { id: 'night', name: 'Нічне місто', mood: 'Задумлива, ритмічна', bpm: 96, root: 57, scale: 'minor', prog: [0, 5, 2, 6], drums: 'half', lead: 'arp', leadWave: 'square', pad: 'sawtooth', color: '#4F7CFF' },
  { id: 'energy', name: 'Енергія', mood: 'Спорт, драйв', bpm: 130, root: 52, scale: 'minor', prog: [0, 5, 6, 4], drums: 'four', lead: 'arp16', leadWave: 'sawtooth', pad: 'sawtooth', color: '#FF7A3D' },
  { id: 'dream', name: 'Мрія', mood: 'Ніжна, світла', bpm: 84, root: 65, scale: 'major', prog: [0, 5, 3, 4], sevenths: true, drums: 'soft', lead: 'bell', leadWave: 'sine', pad: 'triangle', color: '#E58CFF' },
  { id: 'travel', name: 'Подорож', mood: 'Влог, мандри', bpm: 104, root: 59, scale: 'major', prog: [0, 4, 5, 3], drums: 'pop', lead: 'stabs', leadWave: 'triangle', pad: 'sawtooth', color: '#3DC1FF' },
  { id: 'retro', name: 'Ретро', mood: '80-ті, синтвейв', bpm: 112, root: 57, scale: 'minor', prog: [0, 6, 5, 6], drums: 'pop', lead: 'arp', leadWave: 'square', pad: 'sawtooth', color: '#FF4FD8' },
  { id: 'tender', name: 'Ніжність', mood: 'Сімейна, тепла', bpm: 72, root: 60, scale: 'major', prog: [0, 5, 3, 4], drums: 'none', lead: 'keys', leadWave: 'triangle', pad: 'triangle', color: '#FFD36B' },
];

const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10] };
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

function chordNotes(tr, degree, withSeventh) {
  const sc = SCALES[tr.scale];
  const n = (d) => tr.root + sc[d % 7] + 12 * Math.floor(d / 7);
  const out = [n(degree), n(degree + 2), n(degree + 4)];
  if (withSeventh) out.push(n(degree + 6));
  return out;
}

function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

const cache = new Map(); // id -> Promise<AudioBuffer>
const SR = 44100;
const BARS = 8; // the track loops, so 8 bars is enough and renders twice as fast
const CACHE_VER = 2;

export function isTrackReady(id) { return cache.has(id) && cache.get(id).done; }

export function trackLength(tr, bars = BARS) {
  return (bars * 4 * 60) / tr.bpm;
}

// Renders a track once; later calls (and later visits, via IndexedDB) are instant.
export function renderTrack(id) {
  if (cache.has(id)) return cache.get(id);
  const pr = loadCached(id).then((b) => b || synth(id).then((buf) => { saveCached(id, buf); return buf; }));
  pr.then(() => { pr.done = true; }, () => cache.delete(id));
  cache.set(id, pr);
  return pr;
}

async function loadCached(id) {
  try {
    const rec = await db.get('media', `track:${id}:v${CACHE_VER}`);
    if (!rec) return null;
    const buf = new AudioBuffer({ numberOfChannels: rec.ch.length, length: rec.ch[0].length, sampleRate: rec.sr });
    rec.ch.forEach((d, i) => buf.copyToChannel(d, i));
    return buf;
  } catch (e) { return null; }
}

function saveCached(id, buf) {
  const ch = [...Array(buf.numberOfChannels)].map((_, i) => buf.getChannelData(i).slice());
  db.put('media', { id: `track:${id}:v${CACHE_VER}`, type: 'trackcache', sr: buf.sampleRate, ch }).catch(() => {});
}

async function synth(id) {
  const tr = TRACKS.find((t) => t.id === id);
  if (!tr) throw new Error('track not found');
  const bars = BARS;
  const beat = 60 / tr.bpm;
  const len = trackLength(tr, bars);
  const ctx = new OfflineAudioContext(2, Math.ceil(len * SR), SR);
  const R = rng(tr.id.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 7));

  // master chain
  const master = ctx.createGain();
  master.gain.value = 0.8;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16; comp.ratio.value = 4; comp.attack.value = 0.005; comp.release.value = 0.2;
  let tail = comp;
  if (tr.lofi) {
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3200;
    comp.connect(lp); tail = lp;
  }
  tail.connect(master);
  master.connect(ctx.destination);

  // reverb send
  const rev = ctx.createConvolver();
  const irLen = Math.floor(SR * 2.2);
  const ir = ctx.createBuffer(2, irLen, SR);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    for (let i = 0; i < irLen; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 3);
  }
  rev.buffer = ir;
  const revGain = ctx.createGain(); revGain.gain.value = 0.25;
  rev.connect(revGain); revGain.connect(comp);

  const noise = ctx.createBuffer(1, SR, SR);
  { const d = noise.getChannelData(0); for (let i = 0; i < SR; i++) d[i] = Math.random() * 2 - 1; }

  const bus = (gain, send = 0) => {
    const g = ctx.createGain(); g.gain.value = gain; g.connect(comp);
    if (send) { const s = ctx.createGain(); s.gain.value = send; g.connect(s); s.connect(rev); }
    return g;
  };
  const padBus = bus(0.11, 0.8);
  const bassBus = bus(0.32);
  const leadBus = bus(0.14, 0.6);
  const drumBus = bus(0.55, 0.1);

  const voice = (dest, wave, freq, t, dur, { a = 0.01, r = 0.2, vol = 1, cutoff = 0, detune = 0, decay = 0 } = {}) => {
    const o = ctx.createOscillator(); o.type = wave; o.frequency.value = freq; o.detune.value = detune;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + a);
    if (decay) {
      dur = Math.max(dur, a + decay * 4);
      g.gain.exponentialRampToValueAtTime(0.0005, t + a + decay * 4);
    } else {
      g.gain.setValueAtTime(vol, t + Math.max(a, dur - r));
      g.gain.linearRampToValueAtTime(0, t + dur);
    }
    let node = o;
    if (cutoff) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff; o.connect(f); node = f; }
    node.connect(g); g.connect(dest);
    o.start(t); o.stop(t + dur + 0.05);
  };
  const kick = (t, v = 1) => {
    const o = ctx.createOscillator(); const g = ctx.createGain();
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
    o.connect(g); g.connect(drumBus); o.start(t); o.stop(t + 0.4);
  };
  const noiseHit = (t, type, freq, dec, v) => {
    const s = ctx.createBufferSource(); s.buffer = noise;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = ctx.createGain(); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + dec);
    s.connect(f); f.connect(g); g.connect(drumBus); s.start(t, Math.random() * 0.5); s.stop(t + dec + 0.02);
  };
  const snare = (t, v = 0.6) => { noiseHit(t, 'bandpass', 1800, 0.18, v); voice(drumBus, 'triangle', 190, t, 0.08, { a: 0.001, vol: v * 0.5, decay: 0.03 }); };
  const clap = (t, v = 0.55) => { for (let i = 0; i < 3; i++) noiseHit(t + i * 0.012, 'bandpass', 1300, 0.12, v * 0.7); };
  const hat = (t, open = false, v = 0.18) => noiseHit(t, 'highpass', 7500, open ? 0.22 : 0.045, v);

  const step = beat / 4;
  const swing = tr.drums === 'lofi' ? step * 0.18 : 0;
  for (let bar = 0; bar < bars; bar++) {
    const barT = bar * 4 * beat;
    const deg = tr.prog[bar % tr.prog.length];
    const chord = chordNotes(tr, deg, tr.sevenths);
    const fill = bar % 4 === 3;
    // pads
    chord.forEach((m, i) => {
      voice(padBus, tr.pad, mtof(m), barT, 4 * beat, { a: 0.35, r: 0.4, vol: 0.5, cutoff: tr.pad === 'sawtooth' ? 1500 : 0, detune: -7 + i * 3 });
      voice(padBus, tr.pad, mtof(m), barT, 4 * beat, { a: 0.35, r: 0.4, vol: 0.4, cutoff: tr.pad === 'sawtooth' ? 1500 : 0, detune: 8 - i * 2 });
    });
    // bass
    const bassNote = mtof(chord[0] - 24);
    const bassPattern = tr.drums === 'four' ? [2, 6, 10, 14] : tr.drums === 'none' ? [0] : tr.drums === 'half' ? [0, 6, 10] : [0, 3, 8, 11];
    bassPattern.forEach((s) => {
      const d = tr.drums === 'none' ? 4 * beat : step * 2.5;
      voice(bassBus, 'triangle', bassNote, barT + s * step, d, { a: 0.01, r: 0.08, vol: 0.9 });
      voice(bassBus, 'sawtooth', bassNote, barT + s * step, d, { a: 0.01, r: 0.08, vol: 0.25, cutoff: 400 });
    });
    // lead / arps
    const tones = [...chord, chord[0] + 12, chord[1] + 12];
    if (tr.lead === 'arp' || tr.lead === 'arp16') {
      const n = tr.lead === 'arp16' ? 16 : 8;
      for (let i = 0; i < n; i++) {
        const m = tones[(i % 2 ? (i * 3) : i) % tones.length] + 12;
        voice(leadBus, tr.leadWave, mtof(m), barT + i * (4 * beat / n), 4 * beat / n, { a: 0.005, vol: 0.55, decay: 0.09, cutoff: 3500 });
      }
    } else if (tr.lead === 'slowarp') {
      for (let i = 0; i < 4; i++) voice(leadBus, 'sine', mtof(tones[(i * 2) % tones.length] + 12), barT + i * beat, beat * 1.5, { a: 0.02, vol: 0.6, decay: 0.5 });
    } else if (tr.lead === 'stabs') {
      [2, 6, 10, 14].forEach((s) => chord.forEach((m) => voice(leadBus, tr.leadWave, mtof(m + 12), barT + s * step, step * 1.2, { a: 0.005, vol: 0.4, decay: 0.06, cutoff: 2600 })));
    } else if (tr.lead === 'keys') {
      [0, 3, 6, 10].forEach((s, i) => voice(leadBus, 'triangle', mtof(tones[(i + bar) % tones.length] + 12), barT + s * step + R() * 0.02, step * 3, { a: 0.005, vol: 0.7, decay: 0.35 }));
    } else if (tr.lead === 'bell') {
      for (let i = 0; i < 4; i++) {
        if (R() < 0.75) {
          const m = tones[Math.floor(R() * tones.length)] + 24;
          voice(leadBus, 'sine', mtof(m), barT + i * beat, beat * 2, { a: 0.003, vol: 0.45, decay: 0.4 });
          voice(leadBus, 'sine', mtof(m) * 2.01, barT + i * beat, beat, { a: 0.003, vol: 0.12, decay: 0.15 });
        }
      }
    }
    // drums (skip first bar for a gentle intro on most tracks)
    const intro = false;
    for (let s = 0; s < 16; s++) {
      const t = barT + s * step + (s % 2 ? swing : 0);
      switch (tr.drums) {
        case 'pop':
          if (!intro && (s === 0 || s === 8 || s === 10)) kick(t);
          if (!intro && (s === 4 || s === 12)) snare(t);
          if (s % 2 === 0) hat(t, false, s % 4 ? 0.12 : 0.18);
          if (fill && s >= 13) snare(t, 0.35);
          break;
        case 'lofi':
          if (!intro && (s === 0 || s === 7 || s === 10)) kick(t, 0.85);
          if (!intro && (s === 4 || s === 12)) snare(t, 0.45);
          if (s % 2 === 0) hat(t, false, 0.1);
          break;
        case 'four':
          if (s % 4 === 0) kick(t);
          if (s === 4 || s === 12) clap(t);
          if (s % 4 === 2) hat(t, true, 0.13);
          else if (s % 2 === 1) hat(t, false, 0.08);
          break;
        case 'half':
          if (!intro && (s === 0 || s === 11)) kick(t);
          if (!intro && s === 8) snare(t, 0.65);
          if (s % 2 === 0) hat(t, false, 0.13);
          break;
        case 'soft':
          if (!intro && s === 0) kick(t, 0.6);
          if (!intro && s === 8) kick(t, 0.45);
          if (s % 4 === 2) hat(t, false, 0.07);
          break;
        default: break;
      }
    }
  }
  return ctx.startRendering();
}

// AudioBuffer -> WAV Blob (for <audio> preview playback).
export function wavBlob(buf) {
  const ch = buf.numberOfChannels, len = buf.length, sr = buf.sampleRate;
  const out = new DataView(new ArrayBuffer(44 + len * ch * 2));
  const w = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); out.setUint32(4, 36 + len * ch * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, sr, true); out.setUint32(28, sr * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true);
  w(36, 'data'); out.setUint32(40, len * ch * 2, true);
  const chans = [...Array(ch)].map((_, i) => buf.getChannelData(i));
  let o = 44;
  for (let i = 0; i < len; i++) for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, chans[c][i])); out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2; }
  return new Blob([out], { type: 'audio/wav' });
}
