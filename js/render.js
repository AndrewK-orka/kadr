// Draws one frame of the project at time T. Shared by the preview and the exporter,
// so what you see is what gets exported.
import { activeAt, srcTimeAt, overlayActive } from './model.js';

export const FILTERS = [
  { id: 'none', name: 'Без', css: '' },
  { id: 'vivid', name: 'Яскравий', css: 'saturate(1.45) contrast(1.1)' },
  { id: 'warm', name: 'Теплий', css: 'sepia(0.25) saturate(1.3) hue-rotate(-8deg)', tint: 'rgba(255,150,60,0.10)' },
  { id: 'cool', name: 'Холодний', css: 'saturate(0.95) hue-rotate(12deg)', tint: 'rgba(60,140,255,0.12)' },
  { id: 'bw', name: 'Ч/Б', css: 'grayscale(1) contrast(1.15)' },
  { id: 'noir', name: 'Нуар', css: 'grayscale(1) contrast(1.6) brightness(0.9)', vignette: 0.6 },
  { id: 'vintage', name: 'Вінтаж', css: 'sepia(0.55) contrast(0.9) brightness(1.05) saturate(0.8)', vignette: 0.45 },
  { id: 'film', name: 'Плівка', css: 'contrast(1.15) saturate(0.85) brightness(0.97)', tint: 'rgba(0,90,80,0.10)', vignette: 0.3 },
  { id: 'fade', name: 'Пастель', css: 'contrast(0.8) brightness(1.12) saturate(0.75)' },
  { id: 'sunset', name: 'Захід', css: 'saturate(1.3) contrast(1.05)', tint: 'rgba(255,70,120,0.13)' },
  { id: 'mono_blue', name: 'Індиго', css: 'grayscale(1) contrast(1.1)', tint: 'rgba(40,60,200,0.30)' },
  { id: 'drama', name: 'Драма', css: 'contrast(1.4) saturate(1.2) brightness(0.92)', vignette: 0.5 },
];
const FILTER_BY_ID = Object.fromEntries(FILTERS.map((f) => [f.id, f]));

export function filterCss(f) {
  if (!f) return 'none';
  const p = FILTER_BY_ID[f.preset] || FILTER_BY_ID.none;
  const parts = [];
  if (p.css) parts.push(p.css);
  if (f.brightness) parts.push(`brightness(${(1 + f.brightness / 100).toFixed(3)})`);
  if (f.contrast) parts.push(`contrast(${(1 + f.contrast / 100).toFixed(3)})`);
  if (f.saturation) parts.push(`saturate(${(1 + f.saturation / 100).toFixed(3)})`);
  return parts.length ? parts.join(' ') : 'none';
}

export const TRANSITIONS = [
  { id: 'none', name: 'Без' },
  { id: 'fade', name: 'Розчинення' },
  { id: 'black', name: 'Через чорне' },
  { id: 'white', name: 'Спалах' },
  { id: 'slideleft', name: 'Зсув ←' },
  { id: 'slideup', name: 'Зсув ↑' },
  { id: 'zoom', name: 'Наближення' },
  { id: 'wipe', name: 'Шторка' },
  { id: 'circle', name: 'Коло' },
];

export const FONTS = [
  { id: 'sans', name: 'Звичайний', css: '800 {s}px system-ui, Roboto, "Helvetica Neue", Arial, sans-serif' },
  { id: 'serif', name: 'Класика', css: 'italic 700 {s}px Georgia, "Noto Serif", serif' },
  { id: 'hand', name: 'Рукопис', css: '700 {s}px "Dancing Script", "Segoe Script", "Comic Sans MS", cursive' },
  { id: 'mono', name: 'Машинка', css: '700 {s}px "Courier New", "Roboto Mono", monospace' },
  { id: 'thin', name: 'Тонкий', css: '300 {s}px system-ui, Roboto, "Helvetica Neue", Arial, sans-serif' },
];
const FONT_BY_ID = Object.fromEntries(FONTS.map((f) => [f.id, f]));

export const TEXT_ANIMS = [
  { id: 'none', name: 'Без' },
  { id: 'fade', name: 'Поява' },
  { id: 'pop', name: 'Стрибок' },
  { id: 'slide', name: 'Знизу' },
  { id: 'type', name: 'Друк' },
  { id: 'zoom', name: 'Наліт' },
  { id: 'spin', name: 'Оберт' },
  { id: 'drop', name: 'Падіння' },
];

const ease = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
const easeBack = (x) => { x = Math.min(1, Math.max(0, x)); const c = 1.9; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };

// Draw a source (video frame, video element, image) to fill the WxH box with the clip's fit mode.
function drawSource(ctx, src, W, H, fit, zoom = 1, panX = 0, panY = 0) {
  if (!src || !src.img) return;
  const rot = ((src.rot || 0) % 360 + 360) % 360;
  const sw = rot % 180 ? src.h : src.w; // displayed size after rotation
  const sh = rot % 180 ? src.w : src.h;
  if (!sw || !sh) return;
  const place = (scale) => {
    const dw = sw * scale, dh = sh * scale;
    ctx.save();
    ctx.translate(W / 2 + panX * W, H / 2 + panY * H);
    if (rot) ctx.rotate((rot * Math.PI) / 180);
    const w = rot % 180 ? dh : dw, h = rot % 180 ? dw : dh;
    ctx.drawImage(src.img, -w / 2, -h / 2, w, h);
    ctx.restore();
  };
  const cover = Math.max(W / sw, H / sh);
  const contain = Math.min(W / sw, H / sh);
  if (fit === 'contain') {
    place(contain * zoom);
  } else if (fit === 'blur') {
    const prev = ctx.filter;
    ctx.filter = (prev && prev !== 'none' ? prev + ' ' : '') + `blur(${Math.round(Math.min(W, H) / 28)}px) brightness(0.7)`;
    place(cover * 1.15);
    ctx.filter = prev;
    place(contain * zoom);
  } else {
    place(cover * zoom);
  }
}

function drawClip(ctx, it, T, W, H, getSource) {
  const c = it.clip;
  const src = getSource(it, srcTimeAt(it, T));
  if (!src) return;
  ctx.save();
  const css = filterCss(c.filter);
  ctx.filter = css;
  let zoom = 1, px = 0, py = 0;
  if (c.type === 'image' && c.kenburns) {
    const k = Math.min(1, Math.max(0, (T - it.start) / it.dur));
    // alternate direction by clip id hash for variety
    const dir = (c.id.charCodeAt(0) + c.id.charCodeAt(1)) % 4;
    zoom = dir % 2 ? 1.18 - 0.16 * k : 1.02 + 0.16 * k;
    px = (dir < 2 ? 1 : -1) * 0.03 * (k - 0.5);
    py = (dir === 1 || dir === 2 ? 1 : -1) * 0.02 * (k - 0.5);
  }
  drawSource(ctx, src, W, H, c.fit, zoom, px, py);
  ctx.filter = 'none';
  const p = FILTER_BY_ID[c.filter && c.filter.preset];
  if (p && p.tint) {
    ctx.globalCompositeOperation = 'soft-light';
    ctx.fillStyle = p.tint.replace(/[\d.]+\)$/, (m) => Math.min(1, parseFloat(m) * 3) + ')');
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'source-over';
  }
  if (p && p.vignette) {
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.hypot(W, H) / 2);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(0,0,0,${p.vignette})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

function drawTransition(ctx, act, T, W, H, getSource, bg) {
  const { a, b, tr } = act;
  const p = Math.min(1, Math.max(0, act.p));
  const e = ease(p);
  const paint = (it) => drawClip(ctx, it, T, W, H, getSource);
  const clear = () => { ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H); };
  switch (tr) {
    case 'fade':
      paint(a);
      ctx.save(); ctx.globalAlpha = p; clear(); paint(b); ctx.restore();
      break;
    case 'black':
    case 'white': {
      const col = tr === 'black' ? '#000' : '#fff';
      if (p < 0.5) paint(a); else paint(b);
      ctx.save(); ctx.globalAlpha = 1 - Math.abs(p - 0.5) * 2; ctx.fillStyle = col; ctx.fillRect(0, 0, W, H); ctx.restore();
      break;
    }
    case 'slideleft':
      ctx.save(); ctx.translate(-e * W, 0); paint(a); ctx.restore();
      ctx.save(); ctx.translate((1 - e) * W, 0); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip(); clear(); paint(b); ctx.restore();
      break;
    case 'slideup':
      ctx.save(); ctx.translate(0, -e * H); paint(a); ctx.restore();
      ctx.save(); ctx.translate(0, (1 - e) * H); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip(); clear(); paint(b); ctx.restore();
      break;
    case 'zoom': {
      paint(a);
      ctx.save();
      const s = 1.6 - 0.6 * e;
      ctx.globalAlpha = Math.min(1, p * 1.6);
      ctx.translate(W / 2, H / 2); ctx.scale(s, s); ctx.translate(-W / 2, -H / 2);
      paint(b);
      ctx.restore();
      break;
    }
    case 'wipe':
      paint(a);
      ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W * e, H); ctx.clip(); clear(); paint(b); ctx.restore();
      break;
    case 'circle':
      paint(a);
      ctx.save(); ctx.beginPath(); ctx.arc(W / 2, H / 2, e * Math.hypot(W, H) / 2, 0, Math.PI * 2); ctx.clip(); clear(); paint(b); ctx.restore();
      break;
    default:
      paint(p < 0.5 ? a : b);
  }
}

// ---- text, stickers and picture overlays ----
export const TEXT_STYLES = [
  { id: 'shadow', name: 'Тінь' },
  { id: 'outline', name: 'Контур' },
  { id: 'box', name: 'Плашка' },
  { id: 'neon', name: 'Неон' },
  { id: '3d', name: 'Об’ємний' },
  { id: 'sticker', name: 'Наліпка' },
  { id: 'plain', name: 'Простий' },
];

export const TEXT_EFFECTS = [
  { id: 'none', name: 'Без' },
  { id: 'pulse', name: 'Пульс' },
  { id: 'wave', name: 'Хвиля' },
  { id: 'rainbow', name: 'Веселка' },
  { id: 'shake', name: 'Тремтіння' },
  { id: 'float', name: 'Гойдання' },
  { id: 'blink', name: 'Мерехтіння' },
];

export const IMAGE_SHAPES = [
  { id: 'rect', name: 'Як є' },
  { id: 'round', name: 'Заокруглена' },
  { id: 'circle', name: 'Коло' },
];

export function overlayFont(o, scale) {
  const size = Math.round(o.size * scale);
  if (o.kind === 'sticker') return `${size}px "Noto Color Emoji", "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
  return (FONT_BY_ID[o.font] || FONTS[0]).css.replace('{s}', size);
}

function imageDims(o, scale) {
  const w = o.size * scale;
  if (o.shape === 'circle') return { w, h: w };
  return { w, h: w * (o.ar || 1) };
}

// Returns the box of an overlay in canvas pixels (for hit testing / dragging).
export function overlayBox(ctx, o, W, H) {
  const scale = Math.min(W, H) / 100;
  if (o.kind === 'image') {
    const { w, h } = imageDims(o, scale);
    const pad = scale * 1.5;
    return { x: o.x * W - w / 2 - pad, y: o.y * H - h / 2 - pad, w: w + pad * 2, h: h + pad * 2 };
  }
  ctx.save();
  ctx.font = overlayFont(o, scale);
  const lines = String(o.text || ' ').split('\n');
  const lh = o.size * scale * 1.2;
  const w = Math.max(...lines.map((l) => ctx.measureText(l || ' ').width));
  ctx.restore();
  const h = lh * lines.length;
  const pad = o.size * scale * 0.35;
  return { x: o.x * W - w / 2 - pad, y: o.y * H - h / 2 - pad, w: w + pad * 2, h: h + pad * 2 };
}

const hueColor = (h) => `hsl(${((h % 360) + 360) % 360}, 95%, 62%)`;

function drawOverlay(ctx, o, T, W, H, opts, effT = T) {
  const scale = Math.min(W, H) / 100;
  const local = T - o.start;
  const eLocal = effT - o.start;
  const inDur = Math.min(0.45, o.dur / 3);
  const outK = Math.min(1, Math.max(0, (o.start + o.dur - T) / Math.min(0.3, o.dur / 4)));
  let alpha = 1, s = 1, dy = 0, dx = 0, rot = o.rot || 0, text = String(o.text || '');
  const kIn = local / inDur;
  switch (o.anim) {
    case 'fade': alpha = ease(kIn) * outK; break;
    case 'pop': s = local < inDur ? Math.max(0.01, easeBack(kIn)) : 1; alpha = Math.min(1, kIn * 3) * outK; break;
    case 'slide': dy = (1 - ease(kIn)) * H * 0.08; alpha = ease(kIn) * outK; break;
    case 'zoom': s = 1 + 1.5 * (1 - ease(kIn)); alpha = ease(kIn) * outK; break;
    case 'spin': rot += (1 - ease(kIn)) * -180; s = Math.max(0.01, ease(kIn)); alpha = outK; break;
    case 'drop': dy = -(1 - easeBack(Math.min(1, kIn))) * H * 0.25; alpha = Math.min(1, kIn * 2) * outK; break;
    case 'type': {
      if (o.kind !== 'text') { alpha = ease(kIn) * outK; break; }
      const n = Math.floor(Math.min(1, local / Math.min(o.dur * 0.6, 0.06 * text.length + 0.1)) * text.length);
      text = text.slice(0, n);
      alpha = outK;
      break;
    }
    default: break;
  }
  // continuous effects
  const fx = o.effect || 'none';
  if (fx === 'pulse') s *= 1 + 0.07 * Math.sin(eLocal * Math.PI * 2 * 1.4);
  if (fx === 'shake') { dx += Math.sin(eLocal * 53) * scale * 0.6; dy += Math.cos(eLocal * 47) * scale * 0.5; rot += Math.sin(eLocal * 31) * 2; }
  if (fx === 'float') { dy += Math.sin(eLocal * Math.PI * 2 * 0.5) * scale * 1.5; rot += Math.sin(eLocal * Math.PI * 2 * 0.35) * 4; }
  if (fx === 'blink') alpha *= 0.55 + 0.45 * (0.5 + 0.5 * Math.cos(eLocal * Math.PI * 2 * 1.2));
  if (alpha <= 0.001) return;
  ctx.save();
  ctx.globalAlpha = alpha * (o.opacity == null ? 1 : o.opacity);
  ctx.translate(o.x * W + dx, o.y * H + dy);
  if (rot) ctx.rotate((rot * Math.PI) / 180);
  ctx.scale(s, s);

  if (o.kind === 'image') {
    drawImageOverlay(ctx, o, scale, opts);
    ctx.restore();
    return;
  }

  ctx.font = overlayFont(o, scale);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const fullLines = String(o.text || '').split('\n');
  const lines = text.split('\n');
  const size = o.size * scale;
  const lh = size * 1.2;
  const top = -((fullLines.length - 1) * lh) / 2;
  const style = o.kind === 'text' ? o.style : 'sticker-emoji';
  if (style === 'box') {
    const pad = size * 0.3;
    fullLines.forEach((l, i) => {
      const shown = lines[i] || '';
      if (!shown) return;
      const w = ctx.measureText(shown).width;
      ctx.fillStyle = o.bgColor || 'rgba(0,0,0,0.6)';
      roundRect(ctx, -w / 2 - pad, top + i * lh - lh / 2, w + pad * 2, lh, size * 0.18);
      ctx.fill();
    });
  }
  const perChar = o.kind === 'text' && (fx === 'wave' || fx === 'rainbow');
  // draws one line, optionally letter by letter (wave / rainbow)
  const paintLine = (l, y, paint) => {
    if (!perChar) { paint(l, 0, y, null); return; }
    const chars = [...l];
    const total = ctx.measureText(l).width;
    let x = -total / 2;
    ctx.textAlign = 'left';
    chars.forEach((ch, i) => {
      const cw = ctx.measureText(ch).width;
      const yy = fx === 'wave' ? y + Math.sin(eLocal * 6 - i * 0.55) * size * 0.14 : y;
      paint(ch, x, yy, fx === 'rainbow' ? hueColor(eLocal * 120 + i * 28) : null);
      x += cw;
    });
    ctx.textAlign = 'center';
  };
  const color = o.color || '#fff';
  lines.forEach((l, i) => {
    const y = top + i * lh;
    paintLine(l, y, (t, x, yy, col) => {
      const fill = col || color;
      ctx.shadowColor = 'transparent';
      switch (style) {
        case 'outline':
          ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(2, size * 0.16); ctx.strokeStyle = o.strokeColor || '#000';
          ctx.strokeText(t, x, yy);
          break;
        case 'neon':
          ctx.shadowColor = fill; ctx.shadowBlur = size * 0.5;
          ctx.fillStyle = fill; ctx.fillText(t, x, yy);
          ctx.shadowBlur = size * 0.2; ctx.fillText(t, x, yy);
          ctx.shadowColor = 'transparent';
          ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.fillText(t, x, yy);
          return;
        case '3d': {
          const depth = Math.max(3, Math.round(size * 0.09));
          ctx.fillStyle = o.strokeColor || 'rgba(0,0,0,0.75)';
          for (let k = depth; k > 0; k--) ctx.fillText(t, x + k * 0.8, yy + k);
          break;
        }
        case 'sticker':
          ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(4, size * 0.32); ctx.strokeStyle = '#fff';
          ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = size * 0.15; ctx.shadowOffsetY = size * 0.05;
          ctx.strokeText(t, x, yy);
          ctx.shadowColor = 'transparent';
          break;
        case 'box':
        case 'plain':
        case 'sticker-emoji':
          break;
        default: // shadow
          ctx.shadowColor = 'rgba(0,0,0,0.55)'; ctx.shadowBlur = size * 0.18; ctx.shadowOffsetY = size * 0.04;
      }
      ctx.fillStyle = style === 'sticker-emoji' ? '#000' : fill;
      ctx.fillText(t, x, yy);
      ctx.shadowColor = 'transparent';
    });
  });
  ctx.restore();
}

function drawImageOverlay(ctx, o, scale, opts) {
  const img = opts.getImage && opts.getImage(o.mediaId);
  const { w, h } = imageDims(o, scale);
  const path = () => {
    if (o.shape === 'circle') { ctx.beginPath(); ctx.arc(0, 0, w / 2, 0, Math.PI * 2); ctx.closePath(); }
    else roundRect(ctx, -w / 2, -h / 2, w, h, o.shape === 'round' ? Math.min(w, h) * 0.12 : 0.01);
  };
  if (o.shadow !== false) {
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = scale * 4; ctx.shadowOffsetY = scale * 1.2;
    path(); ctx.fillStyle = '#000'; ctx.fill();
    ctx.restore();
  }
  ctx.save();
  path();
  ctx.clip();
  if (img) {
    // cover-crop the picture into the frame
    const k = Math.max(w / img.width, h / img.height);
    const dw = img.width * k, dh = img.height * k;
    ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
  } else {
    ctx.fillStyle = '#333'; ctx.fillRect(-w / 2, -h / 2, w, h);
  }
  ctx.restore();
  if (o.border && o.border !== 'none') {
    path();
    ctx.lineWidth = Math.max(2, w * 0.035);
    ctx.strokeStyle = o.border;
    ctx.stroke();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Main entry point.
export function renderFrame(ctx, W, H, project, lay, T, getSource, opts = {}) {
  ctx.save();
  ctx.fillStyle = project.bg || '#000';
  ctx.fillRect(0, 0, W, H);
  const act = activeAt(lay, T);
  if (act) {
    if (act.b) drawTransition(ctx, act, T, W, H, getSource, project.bg || '#000');
    else drawClip(ctx, act.a, T, W, H, getSource);
  }
  for (const o of project.overlays) {
    if (opts.hideOverlay === o.id) continue;
    if (opts.forceOverlay === o.id) drawOverlay(ctx, o, o.start + o.dur * 0.65, W, H, opts, opts.now != null ? o.start + opts.now : o.start + o.dur * 0.65); // being edited: show fully, effects keep moving
    else if (overlayActive(o, T)) drawOverlay(ctx, o, T, W, H, opts);
  }
  ctx.restore();
}
