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

// How far every ink pixel is from the background (a chamfer/BFS distance field).
// The middle of a stroke is where this is largest — that is the line the ghost
// stroke follows.
function inkDepth(mask, size) {
  const depth = new Int16Array(size * size).fill(-1);
  const queue = new Int32Array(size * size);
  let head = 0, tail = 0;
  for (let i = 0; i < size * size; i++) if (!mask[i]) { depth[i] = 0; queue[tail++] = i; }
  while (head < tail) {
    const i = queue[head++];
    const x = i % size, y = (i / size) | 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue;
        const j = yy * size + xx;
        if (depth[j] === -1) { depth[j] = depth[i] + 1; queue[tail++] = j; }
      }
    }
  }
  return depth;
}

// The first stroke of the guide: a short walk down the middle of the glyph's
// ink, starting at `m.start`. Each step goes to the ink pixel ahead that is
// deepest inside a stroke (so the walk follows the stroke's centre line instead
// of hugging an edge or cutting across the counter), and keeps its heading so it
// never jumps to the far side of the letter. The numbered start point and the
// animated ghost arrow are drawn from this, sampled from the SAME rasterisation
// as the scoring corridor — there is no second glyph render to drift out of step.
export function firstStrokeLeg(m, count = 8) {
  const { size, mask, start } = m || {};
  if (!mask || !start) return [];
  if (!mask[start[1] * size + start[0]]) return [];
  const depth = inkDepth(mask, size);
  const ink = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (mask[y * size + x]) ink.push([x, y, depth[y * size + x]]);
    }
  }
  if (ink.length < 2) return [start.slice()];

  const step = Math.max(6, size * 0.09);          // 18 px on the 200 px mask
  const leg = [start.slice()];
  let dir = [0, 1];                               // letters are written downwards
  let cur = start;
  for (let k = 1; k < count; k++) {
    let best = null;
    let bestScore = -Infinity;
    for (const p of ink) {
      const dx = p[0] - cur[0], dy = p[1] - cur[1];
      const d = Math.hypot(dx, dy);
      if (d < step * 0.6 || d > step * 1.5) continue;
      let near = false;
      for (const q of leg) if (Math.hypot(p[0] - q[0], p[1] - q[1]) < step * 0.6) { near = true; break; }
      if (near) continue;
      const dot = (dx * dir[0] + dy * dir[1]) / d;
      if (dot < -0.1) continue;                   // never double back on the stroke
      const score = p[2] - 14 * (1 - dot) - 6 * Math.abs(d - step) / step;
      if (score > bestScore) { bestScore = score; best = p; }
    }
    if (!best) break;
    const dx = best[0] - cur[0], dy = best[1] - cur[1];
    const d = Math.hypot(dx, dy) || 1;
    dir = [dx / d, dy / d];
    cur = [best[0], best[1]];
    leg.push([best[0], best[1]]);
  }
  return leg;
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

  // Guidance geometry, in css px inside the box.
  const startPx = [(maskObj.start[0] / MASK) * size, (maskObj.start[1] / MASK) * size];
  const legMask = firstStrokeLeg(maskObj, 8);
  const leg = legMask.map(([x, y]) => [(x / MASK) * size, (y / MASK) * size]);
  const still = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let strokes = [];
  let cur = null;
  let raf = 0;
  let born = 0;

  function drawGuide() {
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
  }

  // Where to start (numbered badge) and which way the first stroke goes.
  function drawStart(now) {
    ctx.save();
    const r = size * 0.056;
    ctx.beginPath();
    ctx.arc(startPx[0], startPx[1], r, 0, Math.PI * 2);
    ctx.fillStyle = '#2FA84F';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#fff';
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.font = `800 ${Math.round(size * 0.072)}px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('1', startPx[0], startPx[1] + size * 0.004);

    if (leg.length >= 2) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      // the route, faint and dashed
      ctx.beginPath();
      ctx.moveTo(leg[0][0], leg[0][1]);
      for (let i = 1; i < leg.length; i++) ctx.lineTo(leg[i][0], leg[i][1]);
      ctx.lineWidth = size * 0.042;
      ctx.setLineDash([7, 10]);
      ctx.strokeStyle = 'rgba(47,168,79,0.45)';
      ctx.stroke();
      ctx.setLineDash([]);

      // a fixed arrowhead on the first step: this is the direction to go
      {
        const ax = leg[0][0], ay = leg[0][1];
        const bx = leg[1][0], by = leg[1][1];
        const len = Math.hypot(bx - ax, by - ay) || 1;
        const ux = (bx - ax) / len, uy = (by - ay) / len;
        const mx = ax + (bx - ax) * 0.62, my = ay + (by - ay) * 0.62;
        const back = size * 0.03;
        ctx.beginPath();
        ctx.moveTo(mx + ux * size * 0.05, my + uy * size * 0.05);
        ctx.lineTo(mx - uy * back, my + ux * back);
        ctx.lineTo(mx + uy * back, my - ux * back);
        ctx.closePath();
        ctx.fillStyle = 'rgba(47,168,79,0.9)';
        ctx.fill();
      }

      // the comet: a dot that runs the route on a loop, with a short trail
      const seg = [];
      let total = 0;
      for (let i = 1; i < leg.length; i++) {
        const d = Math.hypot(leg[i][0] - leg[i - 1][0], leg[i][1] - leg[i - 1][1]);
        seg.push(d);
        total += d;
      }
      if (total > 0) {
        const at = (phase) => {
          let want = Math.max(0, Math.min(1, phase)) * total;
          let i = 0;
          while (i < seg.length - 1 && want > seg[i]) { want -= seg[i]; i++; }
          const t = seg[i] ? Math.min(1, want / seg[i]) : 1;
          return [
            leg[i][0] + (leg[i + 1][0] - leg[i][0]) * t,
            leg[i][1] + (leg[i + 1][1] - leg[i][1]) * t,
          ];
        };
        const phase = still ? 0.65 : ((now % 2600) / 2600);
        for (let k = 3; k >= 1; k--) {
          const p = at(phase - k * 0.07);
          ctx.beginPath();
          ctx.arc(p[0], p[1], size * 0.014, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(47,168,79,${0.35 - k * 0.08})`;
          ctx.fill();
        }
        const tip = at(phase);
        ctx.beginPath();
        ctx.arc(tip[0], tip[1], size * 0.026, 0, Math.PI * 2);
        ctx.fillStyle = '#2FA84F';
        ctx.fill();
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#fff';
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function paint(now = 0) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    drawGuide();
    if (strokes.length === 0 && !cur) drawStart(now);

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

  // The ghost stroke animates only while the canvas is empty.
  function tick(ts) {
    raf = 0;
    if (strokes.length || cur) return;
    if (!born) born = ts;
    paint(ts - born);
    startAnim();
  }
  function startAnim() {
    if (still || raf || typeof requestAnimationFrame !== 'function') return;
    raf = requestAnimationFrame(tick);
  }
  function stopAnim() {
    if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
    raf = 0;
  }

  const down = (e) => {
    e.preventDefault();
    try { canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    stopAnim();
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
  startAnim();

  return {
    glyph: String(glyph),
    // Guidance geometry, exposed for the e2e suite (mask coordinates).
    start: maskObj.start.slice(),
    leg: legMask,
    get empty() { return strokes.length === 0 && !cur; },
    clear() {
      strokes = [];
      cur = null;
      born = 0;
      paint();
      startAnim();
    },
    score() {
      const all = strokes.flat();           // strokes are kept in css px inside the box
      return scorePoints(maskObj, all.map(([x, y]) => [(x / size) * MASK, (y / size) * MASK]));
    },
    destroy() {
      stopAnim();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('pointerleave', up);
    },
  };
}
