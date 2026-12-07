// Project model and timeline math. All times are in seconds.

export const ASPECTS = {
  '9:16': { w: 9, h: 16, label: 'Вертикальне', hint: 'Reels, TikTok, Stories' },
  '1:1': { w: 1, h: 1, label: 'Квадрат', hint: 'Пост' },
  '4:5': { w: 4, h: 5, label: 'Портрет', hint: 'Instagram пост' },
  '16:9': { w: 16, h: 9, label: 'Горизонтальне', hint: 'YouTube, ТВ' },
};

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

export function newProject(aspect = '9:16') {
  return {
    id: uid(),
    name: 'Проєкт ' + new Date().toLocaleDateString('uk-UA', { day: 'numeric', month: 'long' }),
    created: Date.now(),
    updated: Date.now(),
    aspect,
    bg: '#000000',
    clips: [],
    overlays: [], // texts and stickers
    music: null,
    thumb: null,
  };
}

export function newClip(media) {
  const isImage = media.type === 'image';
  return {
    id: uid(),
    type: isImage ? 'image' : 'video',
    mediaId: media.id,
    in: 0,
    out: isImage ? 3 : media.duration,
    srcDuration: isImage ? 3 : media.duration,
    speed: 1,
    volume: 1,
    fit: 'cover', // cover | contain | blur
    kenburns: isImage,
    filter: { preset: 'none', brightness: 0, contrast: 0, saturation: 0 },
    transition: { type: 'none', dur: 0.5 }, // transition INTO the next clip
  };
}

export function clipDuration(c) {
  return Math.max(0.05, (c.out - c.in) / (c.type === 'image' ? 1 : c.speed));
}

// Returns [{clip, index, start, dur, end, overlapNext}] and total duration.
export function layout(project) {
  const items = [];
  let t = 0;
  const clips = project.clips;
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const dur = clipDuration(c);
    items.push({ clip: c, index: i, start: t, dur, end: t + dur, overlapNext: 0 });
    t += dur;
  }
  // apply transition overlaps
  let shift = 0;
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    it.start -= shift;
    it.end -= shift;
    if (i < items.length - 1) {
      const tr = it.clip.transition;
      if (tr && tr.type !== 'none') {
        const o = Math.min(tr.dur, it.dur / 2, items[i + 1].dur / 2);
        it.overlapNext = o;
        shift += o;
      }
    }
  }
  const total = items.length ? items[items.length - 1].end : 0;
  return { items, total };
}

// Which clips are visible at time T. Returns {a, b, p, tr} where b/p/tr are set during transitions.
export function activeAt(lay, T) {
  const { items } = lay;
  if (!items.length) return null;
  T = Math.max(0, Math.min(T, lay.total - 1e-4));
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (T >= it.start && T < it.end) {
      const next = items[i + 1];
      if (next && it.overlapNext > 0 && T >= next.start) {
        return { a: it, b: next, p: (T - next.start) / it.overlapNext, tr: it.clip.transition.type };
      }
      return { a: it };
    }
  }
  return { a: items[items.length - 1] };
}

export function srcTimeAt(it, T) {
  const c = it.clip;
  const local = Math.max(0, T - it.start);
  if (c.type === 'image') return local;
  return Math.min(c.out - 0.001, c.in + local * c.speed);
}

export function overlayActive(o, T) {
  return T >= o.start && T < o.start + o.dur;
}

export function fmtTime(t, withTenths = false) {
  t = Math.max(0, t || 0);
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const base = m + ':' + String(s).padStart(2, '0');
  return withTenths ? base + '.' + Math.floor((t * 10) % 10) : base;
}

export const clone = (o) => JSON.parse(JSON.stringify(o));
