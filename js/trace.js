// Finger-tracing check: is the child's stroke on the letter, and did they cover it?
// Pure geometry lives in buildGlyphMask / scorePoints so it can be tested headlessly.
// The guide glyph and the scoring mask MUST come from the same fitting routine —
// otherwise the child traces what they see and the mask disagrees with it.
//
// Stroke guidance comes from STROKE_PLANS (js/strokes.js — letter-formation guidance
// generated from the glyph geometry, not a KPM standard). The plans are normalised to
// the ink bounding box and resolved against this same rasterisation: each waypoint is
// snapped onto the middle of the ink and consecutive waypoints are joined along the
// ink ridge, so the guide can never point at a pixel the child cannot trace.

import { STROKE_PLANS } from './strokes.js';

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

// A walkable path inside the glyph — the tests replay it as a real trace.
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
// The middle of a stroke is where this is largest — that is the line the guide
// strokes follow.
export function inkDepth(mask, size) {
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

// The ink bounding box in mask coordinates. Stroke plans are authored relative to it,
// so one plan fits whatever font the device renders the glyph in.
export function inkBBox(m) {
  const { size, mask } = m || {};
  if (!mask) return null;
  let x0 = size, y0 = size, x1 = -1, y1 = -1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!mask[y * size + x]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  return { x0, y0, x1, y1 };
}

// Nearest "deep" ink pixel to a target: a guide stroke runs down the middle of the
// stroke, never along its edge. Scores ink within `radius` by depth minus a distance
// penalty, so it sits where the stroke is widest but stays near where it was asked to
// be. Returns null when no ink is in reach — a waypoint that far from the glyph is a
// bug in the plan, and tests/unit.mjs + tests/e2e.mjs both say so.
function snapToRidge(mask, size, depth, target, radius) {
  const [tx, ty] = target;
  const x0 = Math.max(0, Math.floor(tx - radius)), x1 = Math.min(size - 1, Math.ceil(tx + radius));
  const y0 = Math.max(0, Math.floor(ty - radius)), y1 = Math.min(size - 1, Math.ceil(ty + radius));
  let best = null, bestScore = -Infinity;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (!mask[y * size + x]) continue;
      const d = Math.hypot(x - tx, y - ty);
      if (d > radius) continue;
      const score = depth[y * size + x] - 0.7 * d;
      if (score > bestScore) { bestScore = score; best = [x, y]; }
    }
  }
  return best;
}

// Cheapest walk through the ink from one pixel to another, where "cheapest" means
// deepest: stepping onto shallow ink (an edge) costs several times a step down the
// middle. Every pixel the walk touches is ink, so a stroke can neither leave the glyph
// nor cut across a counter — it goes round the bowl of an 'o' because there is no ink
// across the middle of it.
function ridgePath(size, mask, depth, maxDepth, from, to) {
  const start = from[1] * size + from[0];
  const goal = to[1] * size + to[0];
  if (!mask[start] || !mask[goal]) return null;
  if (start === goal) return [from.slice()];

  const dist = new Float64Array(size * size).fill(Infinity);
  const prev = new Int32Array(size * size).fill(-1);
  const hCost = [];
  const hNode = [];
  const push = (c, n) => {
    let i = hCost.length;
    hCost.push(c); hNode.push(n);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hCost[p] <= hCost[i]) break;
      [hCost[p], hCost[i]] = [hCost[i], hCost[p]];
      [hNode[p], hNode[i]] = [hNode[i], hNode[p]];
      i = p;
    }
  };
  const pop = () => {
    const out = [hCost[0], hNode[0]];
    const lastC = hCost.pop(), lastN = hNode.pop();
    if (hCost.length) {
      hCost[0] = lastC; hNode[0] = lastN;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < hCost.length && hCost[l] < hCost[m]) m = l;
        if (r < hCost.length && hCost[r] < hCost[m]) m = r;
        if (m === i) break;
        [hCost[m], hCost[i]] = [hCost[i], hCost[m]];
        [hNode[m], hNode[i]] = [hNode[i], hNode[m]];
        i = m;
      }
    }
    return out;
  };

  dist[start] = 0;
  push(0, start);
  while (hCost.length) {
    const [c, i] = pop();
    if (c > dist[i]) continue;
    if (i === goal) break;
    const x = i % size, y = (i / size) | 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue;
        const j = yy * size + xx;
        if (!mask[j]) continue;
        const step = dx && dy ? 1.4142 : 1;
        const nd = c + step * (1 + 8 * (1 - depth[j] / maxDepth));
        if (nd < dist[j]) { dist[j] = nd; prev[j] = i; push(nd, j); }
      }
    }
  }
  if (dist[goal] === Infinity) return null;
  const path = [];
  for (let i = goal; i !== -1; i = prev[i]) {
    path.push([i % size, (i / size) | 0]);
    if (i === start) break;
  }
  return path.reverse();
}

// Even spacing along a path, so the dashes and the comet move at a steady pace.
function resample(path, step) {
  if (path.length < 2) return path.slice();
  const out = [path[0].slice()];
  let [px, py] = path[0];
  let acc = 0;
  for (let i = 1; i < path.length; i++) {
    const qx = path[i][0], qy = path[i][1];
    let seg = Math.hypot(qx - px, qy - py);
    while (seg > 0 && acc + seg >= step) {
      const t = (step - acc) / seg;
      px += (qx - px) * t;
      py += (qy - py) * t;
      out.push([px, py]);
      seg = Math.hypot(qx - px, qy - py);
      acc = 0;
    }
    acc += seg;
    px = qx; py = qy;
  }
  const last = path[path.length - 1];
  const tail = out[out.length - 1];
  if (Math.hypot(last[0] - tail[0], last[1] - tail[1]) < step * 0.3) out[out.length - 1] = last.slice();
  else out.push(last.slice());
  return out;
}

// A resampled point is interpolated between ink pixels; its rounded pixel can fall just
// outside the ink on a diagonal step. Pull it back onto the nearest ink pixel so the
// "every guide point is on the glyph's ink" test is exact rather than nearly true.
function onInk(mask, size, x, y) {
  const xi = Math.round(x), yi = Math.round(y);
  if (xi >= 0 && yi >= 0 && xi < size && yi < size && mask[yi * size + xi]) return [xi, yi];
  let best = null, bd = Infinity;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const xx = xi + dx, yy = yi + dy;
      if (xx < 0 || yy < 0 || xx >= size || yy >= size) continue;
      if (!mask[yy * size + xx]) continue;
      const d = Math.hypot(xx - x, yy - y);
      if (d < bd) { bd = d; best = [xx, yy]; }
    }
  }
  return best || [xi, yi];
}

// Resolve a glyph's stroke plan against its mask. Every waypoint is snapped onto the
// ink ridge of the SAME rasterisation the child is scored against, then consecutive
// waypoints are joined along that ridge.
// Returns: paths (one ordered point list per stroke, mask coordinates, or null when a
// stroke could not be resolved), misses (waypoints that found no ink in reach) and the
// ink bounding box the plan was mapped into.
export function strokePaths(m, plan) {
  const none = { paths: [], misses: 0, bbox: null };
  if (!m || !plan || !plan.length) return none;
  const { size, mask } = m;
  const bb = inkBBox(m);
  if (!bb) return none;
  const spanX = bb.x1 - bb.x0;
  const spanY = bb.y1 - bb.y0;
  const depth = inkDepth(mask, size);
  let maxDepth = 1;
  for (let i = 0; i < size * size; i++) if (depth[i] > maxDepth) maxDepth = depth[i];
  const radius = Math.max(8, 0.2 * Math.min(spanX || size, spanY || size));
  const step = Math.max(4, size * 0.035);

  const paths = [];
  let misses = 0;
  for (const stroke of plan) {
    const pts = [];
    for (const [u, v] of stroke) {
      const snap = snapToRidge(mask, size, depth, [bb.x0 + u * spanX, bb.y0 + v * spanY], radius);
      if (snap) pts.push(snap);
      else misses++;
    }
    if (pts.length < 2) { paths.push(null); continue; }
    const raw = [];
    let ok = true;
    for (let i = 1; i < pts.length; i++) {
      const leg = ridgePath(size, mask, depth, maxDepth, pts[i - 1], pts[i]);
      if (!leg) { ok = false; break; }
      if (raw.length === 0) raw.push(...leg); else raw.push(...leg.slice(1));
    }
    paths.push(ok ? resample(raw, step).map(([x, y]) => onInk(mask, size, x, y)) : null);
  }
  return { paths, misses, bbox: bb };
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

  // Guidance geometry, in css px inside the box: the resolved stroke plan on the same
  // rasterisation the child is scored against (buildGlyphMask above), so the guide and
  // the mask cannot drift apart.
  const resolved = strokePaths(maskObj, STROKE_PLANS[String(glyph)]);
  const paths = resolved.paths
    .filter(Boolean)
    .map((st) => st.map(([x, y]) => [(x / MASK) * size, (y / MASK) * size]));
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

  // Where the comet is along a path, at `phase` 0..1 of the path's length.
  function pointAt(path, phase) {
    const seg = [];
    let total = 0;
    for (let i = 1; i < path.length; i++) {
      const d = Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
      seg.push(d);
      total += d;
    }
    if (!total) return path[0];
    let want = Math.max(0, Math.min(1, phase)) * total;
    let i = 0;
    while (i < seg.length - 1 && want > seg[i]) { want -= seg[i]; i++; }
    const t = seg[i] ? Math.min(1, want / seg[i]) : 1;
    return [path[i][0] + (path[i + 1][0] - path[i][0]) * t, path[i][1] + (path[i + 1][1] - path[i][1]) * t];
  }

  // state: 'current' (green, the stroke to do now), 'next' (grey, still to come),
  // 'done' (fainter, already traced).
  function badge(x, y, n, state) {
    const active = state === 'current';
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, active ? size * 0.05 : size * 0.04, 0, Math.PI * 2);
    if (active) {
      ctx.fillStyle = '#2FA84F';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
      ctx.fillStyle = '#fff';
    } else {
      ctx.fillStyle = '#FFFDF8';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = state === 'done' ? 'rgba(43,37,64,0.2)' : 'rgba(43,37,64,0.52)';
      ctx.stroke();
      ctx.fillStyle = state === 'done' ? 'rgba(43,37,64,0.32)' : 'rgba(43,37,64,0.78)';
    }
    ctx.font = `800 ${Math.round(size * (active ? 0.064 : 0.05))}px ${FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(n), x, y + size * 0.004);
    ctx.restore();
  }

  // Where each stroke's number goes: at its start, nudged along the route when another
  // stroke starts on top of it (the stem and the bowl of a 'b' begin at the same place,
  // and the two legs of an 'A' share the apex).
  const badgeSpots = (() => {
    const sep = size * 0.13;
    const spots = [];
    for (const path of paths) {
      const far = (p) => spots.every((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) >= sep);
      let spot = path[0];
      if (!far(spot)) {
        for (let k = 1; k < path.length; k++) {
          if (far(path[k])) { spot = path[k]; break; }
        }
      }
      spots.push(spot);
    }
    return spots;
  })();

  // The numbered stroke routes. The stroke the child is up to is highlighted: green
  // badge with its number, a translucent green track down the middle of the stroke, a
  // direction arrowhead and — unless reduced motion is asked for — a comet running the
  // track. The strokes still to come are numbered dotted tracks, so the whole order is
  // visible at a glance. Once the child has drawn as many strokes as the glyph has,
  // every route goes quiet.
  function drawStrokes(now) {
    if (!paths.length) return;
    const hl = strokes.length < paths.length ? strokes.length : -1;
    const dress = (path, active, done, idx) => {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(path[0][0], path[0][1]);
      for (let k = 1; k < path.length; k++) ctx.lineTo(path[k][0], path[k][1]);
      if (active) {
        ctx.lineWidth = size * 0.052;
        ctx.strokeStyle = 'rgba(47,168,79,0.26)';
      } else {
        ctx.lineWidth = size * 0.024;
        ctx.setLineDash([1, size * 0.026]);
        ctx.strokeStyle = done ? 'rgba(43,37,64,0.16)' : 'rgba(43,37,64,0.32)';
      }
      ctx.stroke();
      ctx.setLineDash([]);

      if (active) {
        // The arrowhead marks the direction. It goes on the first point of the route that
        // is clear of the number badge — a badge-sized circle at the stroke's start would
        // hide it completely. Short strokes (the dot of an i) get no arrow.
        const clear = size * 0.085;
        let ar = null;
        for (let k = 1; k < path.length - 1; k++) {
          if (Math.hypot(path[k][0] - badgeSpots[idx][0], path[k][1] - badgeSpots[idx][1]) >= clear) {
            ar = [path[k], path[k + 1]];
            break;
          }
        }
        if (ar) {
          const [pa, pb] = ar;
          const len = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) || 1;
          const ux = (pb[0] - pa[0]) / len, uy = (pb[1] - pa[1]) / len;
          const back = size * 0.032;
          ctx.beginPath();
          ctx.moveTo(pa[0] + ux * size * 0.055, pa[1] + uy * size * 0.055);
          ctx.lineTo(pa[0] - uy * back, pa[1] + ux * back);
          ctx.lineTo(pa[0] + uy * back, pa[1] - ux * back);
          ctx.closePath();
          ctx.fillStyle = 'rgba(47,168,79,0.95)';
          ctx.fill();
        }

        // the comet: a dot that runs the route on a loop, with a short trail.
        // Reduced motion: no comet at all — the static numbered route is the guidance.
        if (!still) {
          const phase = (now % 2600) / 2600;
          for (let k = 3; k >= 1; k--) {
            const p = pointAt(path, phase - k * 0.07);
            ctx.beginPath();
            ctx.arc(p[0], p[1], size * 0.014, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(47,168,79,${0.35 - k * 0.08})`;
            ctx.fill();
          }
          const tip = pointAt(path, phase);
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
    };

    for (let i = 0; i < paths.length; i++) {
      if (paths[i].length >= 2) dress(paths[i], i === hl, i < strokes.length, i);
    }
    // badges last, so the number always sits on top of the tracks
    for (let i = 0; i < paths.length; i++) {
      if (i === hl) continue;
      badge(badgeSpots[i][0], badgeSpots[i][1], i + 1, i < strokes.length ? 'done' : 'next');
    }
    if (hl >= 0) badge(badgeSpots[hl][0], badgeSpots[hl][1], hl + 1, 'current');
  }

  function paint(now = 0) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size, size);
    drawGuide();
    drawStrokes(now);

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

  // The comet animates while a stroke is still highlighted and the child is not drawing.
  function animating() {
    return !still && strokes.length < paths.length && paths.length > 0 && !cur;
  }
  function tick(ts) {
    raf = 0;
    // The app re-renders the whole session view, which detaches this canvas without
    // destroying the handle: stop the loop rather than paint into nothing forever.
    if (typeof canvas.isConnected === 'boolean' && !canvas.isConnected) { stopAnim(); return; }
    if (!animating()) return;
    if (!born) born = ts;
    paint(ts - born);
    startAnim();
  }
  function startAnim() {
    if (!animating() || raf || typeof requestAnimationFrame !== 'function') return;
    raf = requestAnimationFrame(tick);
  }
  function stopAnim() {
    if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
    raf = 0;
  }

  // Which stroke the guide is on, 1-based; total + 1 once the child has traced them all.
  function guideNumber() {
    return strokes.length < paths.length ? strokes.length + 1 : paths.length + 1;
  }
  function notifyGuide() {
    if (opts.onGuide) opts.onGuide(guideNumber(), paths.length);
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
    startAnim();
    notifyGuide();
    if (opts.onDraw) opts.onDraw(strokes.length);
  };

  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', up);

  paint();
  startAnim();
  notifyGuide();

  return {
    glyph: String(glyph),
    // Guidance geometry, exposed for the e2e suite (mask coordinates, one list per stroke;
    // a stroke that failed to resolve is dropped here and did not count in `total`).
    total: paths.length,
    paths: resolved.paths.filter(Boolean).map((st) => st.map(([x, y]) => [x, y])),
    badges: badgeSpots.map(([x, y]) => [x, y]),   // css px, where each stroke's number sits
    guideNumber,
    get guide() { return guideNumber(); },
    get empty() { return strokes.length === 0 && !cur; },
    clear() {
      strokes = [];
      cur = null;
      born = 0;
      paint();
      startAnim();
      notifyGuide();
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
