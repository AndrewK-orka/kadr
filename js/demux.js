// Frame-accurate video reading for export.
// Primary path: mp4box.js demux + WebCodecs VideoDecoder (fast, hardware).
// Fallback: <video> element seeking (slower, works for any format the browser plays).
import { createFile, MP4BoxBuffer, DataStream, Endianness } from '../vendor/mp4box.all.mjs';

async function parseMp4(blob) {
  const f = createFile();
  let info = null, err = null;
  f.onReady = (i) => { info = i; };
  f.onError = (e) => { err = e; };
  let pos = 0;
  const CH = 1 << 20;
  let guard = 0;
  while (!info && !err && pos < blob.size && guard++ < 5000) {
    const end = Math.min(pos + CH, blob.size);
    const ab = await blob.slice(pos, end).arrayBuffer();
    const next = f.appendBuffer(MP4BoxBuffer.fromArrayBuffer(ab, pos), end === blob.size);
    pos = next && next > pos ? next : end;
  }
  if (!info) throw new Error('not mp4: ' + err);
  return { f, info };
}

function rotationFromMatrix(m) {
  if (!m) return 0;
  const a = m[0] / 65536, b = m[1] / 65536;
  const deg = Math.round((Math.atan2(b, a) * 180) / Math.PI);
  return ((deg % 360) + 360) % 360;
}

export class DecodedSource {
  static async create(blob) {
    const s = new DecodedSource();
    await s.init(blob);
    return s;
  }

  async init(blob) {
    if (!('VideoDecoder' in window)) throw new Error('no webcodecs');
    this.blob = blob;
    const { f, info } = await parseMp4(blob);
    const vt = info.videoTracks[0];
    if (!vt) throw new Error('no video track');
    const trak = f.getTrackById(vt.id);
    const entry = trak.mdia.minf.stbl.stsd.entries[0];
    const box = entry.avcC || entry.hvcC || entry.vpcC || entry.av1C;
    let description;
    if (box) {
      const ds = new DataStream(undefined, 0, Endianness.BIG_ENDIAN);
      box.write(ds);
      description = new Uint8Array(ds.buffer, 8);
    }
    this.config = { codec: vt.codec, codedWidth: vt.video.width, codedHeight: vt.video.height, description, optimizeForLatency: false };
    const sup = await VideoDecoder.isConfigSupported(this.config);
    if (!sup.supported) throw new Error('codec unsupported: ' + vt.codec);
    this.rot = rotationFromMatrix(vt.matrix);
    this.samples = f.getTrackSamplesInfo(vt.id).map((s) => ({ offset: s.offset, size: s.size, cts: s.cts, dts: s.dts, dur: s.duration, ts: s.timescale, sync: s.is_sync }));
    this.samples.sort((a, b) => a.dts - b.dts);
    this.queue = [];
    this.next = 0; // next sample index to feed
    this.started = false;
    this.flushed = false;
    this.win = null;
    this.waiters = [];
    this.error = null;
    this.makeDecoder();
  }

  makeDecoder() {
    if (this.dec && this.dec.state !== 'closed') this.dec.close();
    this.dec = new VideoDecoder({
      output: (fr) => {
        this.queue.push(fr);
        this.queue.sort((a, b) => a.timestamp - b.timestamp);
        this.wake();
      },
      error: (e) => { this.error = e; this.wake(); },
    });
    this.dec.configure(this.config);
  }

  wake() { const w = this.waiters; this.waiters = []; w.forEach((r) => r()); }
  waitOutput(ms = 200) { return new Promise((r) => { this.waiters.push(r); setTimeout(r, ms); }); }

  async readSample(s) {
    if (!this.win || s.offset < this.win.start || s.offset + s.size > this.win.end) {
      const start = s.offset;
      const end = Math.min(this.blob.size, start + Math.max(s.size, 4 << 20));
      this.win = { start, end, data: new Uint8Array(await this.blob.slice(start, end).arrayBuffer()) };
    }
    return this.win.data.subarray(s.offset - this.win.start, s.offset - this.win.start + s.size);
  }

  async feed(count) {
    for (let k = 0; k < count && this.next < this.samples.length; k++) {
      const s = this.samples[this.next++];
      const data = await this.readSample(s);
      this.dec.decode(new EncodedVideoChunk({
        type: s.sync ? 'key' : 'delta',
        timestamp: Math.round((s.cts / s.ts) * 1e6),
        duration: Math.round((s.dur / s.ts) * 1e6),
        data,
      }));
    }
  }

  // Seek decoder to the keyframe before time t (seconds).
  startAt(t) {
    const tUs = t * 1e6;
    let idx = 0;
    for (let i = 0; i < this.samples.length; i++) {
      const s = this.samples[i];
      if ((s.cts / s.ts) * 1e6 <= tUs + 1000 && s.sync) idx = i;
      if ((s.dts / s.ts) * 1e6 > tUs + 2e6) break;
    }
    this.queue.forEach((f) => f.close());
    this.queue = [];
    if (this.started) this.makeDecoder();
    this.next = idx;
    this.flushed = false;
    this.started = true;
    this.lastT = t;
  }

  // Returns {img: VideoFrame, w, h, rot} for the frame shown at time t. Calls must be with increasing t
  // (a backwards jump restarts decoding from a keyframe).
  async frameAt(t) {
    if (!this.started || t < this.lastT - 0.001 || t - this.lastT > 3) this.startAt(t);
    this.lastT = t;
    const tUs = t * 1e6 + 500;
    for (let guard = 0; guard < 2000; guard++) {
      if (this.error) throw this.error;
      while (this.queue.length >= 2 && this.queue[1].timestamp <= tUs) this.queue.shift().close();
      const q = this.queue;
      const haveAfter = q.length >= 2 || (q.length === 1 && q[0].timestamp > tUs);
      if (q.length && (haveAfter || this.flushed)) break;
      if (this.next < this.samples.length) {
        if (this.dec.decodeQueueSize < 6) await this.feed(4);
        else await this.waitOutput(50);
        if (!this.queue.length || this.queue[this.queue.length - 1].timestamp <= tUs) await this.waitOutput(15);
      } else if (!this.flushed) {
        await this.dec.flush();
        this.flushed = true;
      } else break;
    }
    const fr = this.queue[0];
    if (!fr) return null;
    return { img: fr, w: fr.displayWidth, h: fr.displayHeight, rot: this.rot };
  }

  close() {
    this.queue.forEach((f) => f.close());
    this.queue = [];
    try { if (this.dec.state !== 'closed') this.dec.close(); } catch (e) { /* ignore */ }
  }
}

export class SeekSource {
  static async create(url) {
    const s = new SeekSource();
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('video load failed')); });
    s.v = v;
    return s;
  }

  async frameAt(t) {
    const v = this.v;
    if (Math.abs(v.currentTime - t) > 0.012) {
      await new Promise((res) => {
        let done = false;
        const fin = () => { if (!done) { done = true; res(); } };
        if (v.requestVideoFrameCallback) v.requestVideoFrameCallback(fin);
        v.addEventListener('seeked', () => setTimeout(fin, 30), { once: true });
        v.currentTime = t;
        setTimeout(fin, 1500);
      });
    }
    return { img: v, w: v.videoWidth, h: v.videoHeight, rot: 0 };
  }

  close() { this.v.removeAttribute('src'); this.v.load(); }
}
