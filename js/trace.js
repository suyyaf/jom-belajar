// Finger-tracing check: is the child's stroke on the letter, and did they cover it?
// Pure geometry lives in buildGlyphMask / scorePoints so it can be tested headlessly.
// The guide glyph and the scoring mask MUST come from the same fitting routine —
// otherwise the child traces what they see and the mask disagrees with it.

export const MASK = 200;   // glyph rasterised at 200x200 for scoring
export const TOL = 12;     // corridor half-width, in mask pixels

const FONT_FAMILY = '"Segoe UI", "Arial Rounded MT Bold", system-ui, sans-serif';

// Set ctx.font so `glyph` fits inside `size` and return the font size used.
export function fitGlyphFont(ctx, glyph, size) {
  let fs = size * 0.72;
  for (let i = 0; i < 14; i++) {
    ctx.font = `900 ${Math.round(fs)}px ${FONT_FAMILY}`;
    if (ctx.measureText(glyph).width <= size * 0.76) break;
    fs *= 0.88;
  }
  return fs;
}

function boxDilate(src, size, r) {
  const tmp = new Uint8Array(size * size);
  const out = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let m = 0;
      for (let k = -r; k <= r; k++) {
        const xx = x + k;
        if (xx >= 0 && xx < size && src[y * size + xx]) { m = 1; break; }
      }
      tmp[y * size + x] = m;
    }
  }
  for (let x = 0; x < size; x++) {
    for (let y = 0; y < size; y++) {
      let m = 0;
      for (let k = -r; k <= r; k++) {
        const yy = y + k;
        if (yy >= 0 && yy < size && tmp[yy * size + x]) { m = 1; break; }
      }
      out[y * size + x] = m;
    }
  }
  return out;
}

// Rasterise the glyph; keep the ink mask and its tolerance corridor.
export function buildGlyphMask(glyph, size = MASK) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#000';
  fitGlyphFont(ctx, String(glyph), size);
  ctx.fillText(String(glyph), size / 2, size / 2);
  const data = ctx.getImageData(0, 0, size, size).data;
  const mask = new Uint8Array(size * size);
  let ink = 0;
  for (let i = 0, p = 0; i < data.length; i += 4, p++) {
    if (data[i + 3] > 100) { mask[p] = 1; ink++; }
  }
  const dilated = boxDilate(mask, size, TOL);
  let start = [size / 2, size / 2];
  outer: for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (mask[y * size + x]) { start = [x, y]; break outer; }
    }
  }
  return { glyph: String(glyph), size, mask, dilated, ink, start };
}

// points: [[x,y],...] in mask coordinates (0..size).
export function scorePoints(m, points) {
  const { size, mask, dilated, ink } = m;
  const drawn = new Uint8Array(size * size);
  const put = (x, y) => {
    const xi = Math.round(x), yi = Math.round(y);
    if (xi >= 0 && xi < size && yi >= 0 && yi < size) drawn[yi * size + xi] = 1;
  };
  let n = 0;
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    if (x < 0 || y < 0 || x >= size || y >= size) continue;
    put(x, y); n++;
    if (i > 0) {
      const [px, py] = points[i - 1];
      const d = Math.hypot(x - px, y - py);
      if (d > 0 && d <= size / 2) {
        const steps = Math.ceil(d / 2);
        for (let s = 1; s < steps; s++) put(px + ((x - px) * s) / steps, py + ((y - py) * s) / steps);
      }
    }
  }

  const drawnDilated = boxDilate(drawn, size, TOL);
  let covered = 0, drawnCount = 0, spill = 0;
  for (let i = 0; i < size * size; i++) {
    if (mask[i] && drawnDilated[i]) covered++;
    if (drawn[i]) { drawnCount++; if (!dilated[i]) spill++; }
  }
  const coverage = ink ? covered / ink : 0;
  const spillRate = drawnCount ? spill / drawnCount : 1;
  const pass = n >= 6 && ink > 40 && coverage >= 0.6 && spillRate <= 0.35;
  return { coverage, spill: spillRate, ink, points: n, drawnPixels: drawnCount, pass };
}

// A walkable path inside the glyph — the hint dot uses it, and the tests replay it.
// Points are spread over the glyph (farthest-point sampling) and then ordered by a
// nearest-neighbour walk, so replaying them draws one continuous stroke.
export function sampleMaskPoints(m, count = 60) {
  const { size, mask } = m;
  const pts = [];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (mask[y * size + x]) pts.push([x, y]);
  if (pts.length <= count) return pts;

  const chosen = [pts[0]];
  const d = new Float64Array(pts.length).fill(Infinity);
  for (let i = 0; i < pts.length; i++) d[i] = (pts[i][0] - chosen[0][0]) ** 2 + (pts[i][1] - chosen[0][1]) ** 2;
  for (let k = 1; k < count; k++) {
    let bi = 0;
    for (let i = 0; i < d.length; i++) if (d[i] > d[bi]) bi = i;
    if (d[bi] === 0) break;
    const p = pts[bi];
    chosen.push(p);
    for (let i = 0; i < pts.length; i++) {
      const dd = (pts[i][0] - p[0]) ** 2 + (pts[i][1] - p[1]) ** 2;
      if (dd < d[i]) d[i] = dd;
    }
  }

  const out = [chosen[0]];
  const left = chosen.slice(1);
  while (left.length) {
    const [lx, ly] = out[out.length - 1];
    let bi = 0, bd = Infinity;
    for (let i = 0; i < left.length; i++) {
      const dd = (left[i][0] - lx) ** 2 + (left[i][1] - ly) ** 2;
      if (dd < bd) { bd = dd; bi = i; }
    }
    out.push(left.splice(bi, 1)[0]);
  }
  return out;
}

// Wire a canvas up to a child's finger. `size` is the CSS px box (square).
export function mountTrace(canvas, glyph, opts = {}) {
  const size = opts.size || 320;
  const dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2);
  canvas.width = Math.round(size * dpr);
  canvas.height = Math.round(size * dpr);
  canvas.style.touchAction = 'none';
  const ctx = canvas.getContext('2d');
  const maskObj = buildGlyphMask(String(glyph));

  let strokes = [];
  let cur = null;

  function paint() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    fitGlyphFont(ctx, String(glyph), size);
    ctx.fillStyle = 'rgba(43,37,64,0.13)';
    ctx.fillText(String(glyph), size / 2, size / 2);
    ctx.setLineDash([9, 11]);
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = 'rgba(43,37,64,0.36)';
    ctx.strokeText(String(glyph), size / 2, size / 2);
    ctx.restore();

    // where to put the finger first
    if (strokes.length === 0 && !cur) {
      const sx = (maskObj.start[0] / MASK) * size;
      const sy = (maskObj.start[1] / MASK) * size;
      ctx.beginPath();
      ctx.arc(sx, sy, size * 0.032, 0, Math.PI * 2);
      ctx.fillStyle = '#2FA84F';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = size * 0.075;
    ctx.strokeStyle = 'rgba(255,138,61,0.92)';
    ctx.fillStyle = 'rgba(255,138,61,0.92)';
    for (const st of strokes.concat(cur ? [cur] : [])) {
      if (st.length === 1) {
        ctx.beginPath();
        ctx.arc(st[0][0], st[0][1], size * 0.042, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(st[0][0], st[0][1]);
      for (let i = 1; i < st.length - 1; i++) {
        const mx = (st[i][0] + st[i + 1][0]) / 2, my = (st[i][1] + st[i + 1][1]) / 2;
        ctx.quadraticCurveTo(st[i][0], st[i][1], mx, my);
      }
      ctx.lineTo(st[st.length - 1][0], st[st.length - 1][1]);
      ctx.stroke();
    }
  }

  function local(e) {
    const r = canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * size, ((e.clientY - r.top) / r.height) * size];
  }

  const down = (e) => {
    e.preventDefault();
    try { canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    cur = [local(e)];
    paint();
  };
  const move = (e) => {
    if (!cur) return;
    e.preventDefault();
    cur.push(local(e));
    paint();
  };
  const up = () => {
    if (!cur) return;
    strokes.push(cur);
    cur = null;
    paint();
    if (opts.onDraw) opts.onDraw(strokes.length);
  };

  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', up);

  paint();

  return {
    glyph: String(glyph),
    get empty() { return strokes.length === 0 && !cur; },
    clear() { strokes = []; cur = null; paint(); },
    score() {
      const all = strokes.flat();           // strokes are kept in css px inside the box
      return scorePoints(maskObj, all.map(([x, y]) => [(x / size) * MASK, (y / size) * MASK]));
    },
    destroy() {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('pointerleave', up);
    },
  };
}
