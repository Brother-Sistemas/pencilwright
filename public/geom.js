// Geometry shared by the board (browser) and the server:
// collision detection, arrow routing around boxes and label placement.

const FOOT = { actor: 30, circle: 34 }; // text below the figure
export const foot = n => n.kind === 'image' ? (n.label ? 30 : 0) : FOOT[n.kind] || 0;
export const boxOf = n => ({ id: n.id, kind: n.kind, x: n.x, y: n.y, w: n.w, h: n.h + foot(n), head: n.head });
// a lifeline (sequence) only occupies its header; messages and labels may cross the dashed line
// shapes that take no space: arrows pass over them and they do not count as collisions
export const passive = k => k === 'zone' || k === 'line';
export const validPoints = pts => Array.isArray(pts) && pts.length >= 2 &&
  pts.every(q => Array.isArray(q) && q.length === 2 && q.every(Number.isFinite));
// arrowheads: arrow (default), none, triangle (inheritance), diamond (aggregation), filled-diamond (composition),
// circle, dot and the ER cardinality ones: one, many, zero-one, one-many, zero-many
export const MARKS = new Set(['arrow', 'none', 'triangle', 'diamond', 'filled-diamond', 'circle', 'dot',
  'one', 'many', 'zero-one', 'one-many', 'zero-many']);
// Explicit ports use the face and a percentage measured from the left or the top.
export const validPort = value => typeof value === 'string' &&
  /^(auto|(?:left|right|top|bottom)(?::(?:100|[1-9]?\d))?)$/.test(value);
export const solidOf = b => (b.kind === 'lifeline' ? { ...b, h: b.head || 50 } : b);

// Mind map topic: root, main branch and leaves (just text over the branch line).
export const topicStyle = level => level === 0 ? { size: 23, padX: 30, padY: 16, maxW: 300 }
  : level === 1 ? { size: 17, padX: 18, padY: 9, maxW: 230 } : { size: 15, padX: 8, padY: 4, maxW: 230 };

// ---------------- text inside boxes ----------------
// Usable text area of each kind, margins included. Single source of truth (board and server).
export function textBox(n) {
  const { w, h } = n, P = 12, V = 8;
  switch (n.kind) {
    case 'db': { const ry = Math.min(16, h * 0.14); return { x: P, y: ry * 2 + 4, w: w - 2 * P, h: h - ry * 3 - 10 }; }
    case 'queue': return { x: P, y: V, w: w - 58 - P, h: h - 2 * V };
    case 'cache': return { x: P, y: V, w: w - 36 - P, h: h - 2 * V };
    case 'actor': return { x: -40, y: 96, w: w + 80, h: h - 96 + 26 };
    case 'cloud': return { x: w * 0.19, y: h * 0.24, w: w * 0.62, h: h * 0.52 };
    case 'lb': return { x: P, y: 44, w: w - 2 * P, h: h - 44 - V };
    case 'note': return { x: 12, y: 10, w: w - 38, h: h - 20, align: 'left', top: 1, size: 15, lines: 12 };
    case 'text': return { x: 0, y: 0, w, h, size: 22 };
    case 'zone': return { x: 14, y: 8, w: w - 28, h: n.sub ? 46 : 30, align: 'left', top: 1, size: 18, lines: 1 };
    case 'hexagon': return { x: w * 0.22, y: h * 0.16, w: w * 0.56, h: h * 0.68 };
    case 'class': return { x: P, y: 5, w: w - 2 * P, h: 32, lines: 1 };
    case 'lifeline': { const hd = n.head || 50; return { x: P, y: 6, w: w - 2 * P, h: hd - 12 }; }
    case 'circle': return { x: -50, y: h + 4, w: w + 100, h: 30 };
    case 'line': { const q = n.pts?.at(-1) || [w, h]; return { x: q[0] + 10, y: q[1] - 12, w: 280, h: 24, align: 'left', size: 15, lines: 1 }; }
    case 'image': return { x: -20, y: h + 4, w: w + 40, h: 24, size: 15, lines: 1 };
    case 'topic': { const t = topicStyle(n.level ?? 2); return { x: t.padX, y: t.padY, w: w - 2 * t.padX, h: h - 2 * t.padY, size: t.size, lines: 20 }; }
    case 'usecase': return { x: w * .16, y: h * .16, w: w * .68, h: h * .68 };
    case 'terminator': return { x: h * .25, y: h * .14, w: w - h * .5, h: h * .72 };
    case 'io': return { x: w * .18, y: V, w: w * .64, h: h - 2 * V };
    case 'diamond': return { x: w * 0.24, y: h * 0.24, w: w * 0.52, h: h * 0.52 };
    case 'service': return { x: P + 3, y: V, w: w - 2 * P - 6, h: h - 2 * V };
    default: return { x: P, y: V, w: w - 2 * P, h: h - 2 * V };
  }
}

// wraps into lines that fit maxW; a long word breaks at capitals first (CamelCase), then in the middle
export function wrapText(text, maxW, width) {
  const out = [];
  const splitWord = word => {
    if (width(word) <= maxW) return [word];
    const parts = word.split(/(?=[A-Z«(.:/_-])/).filter(Boolean);
    const res = []; let cur = '';
    for (const p of parts.length > 1 ? parts : [...word]) {
      if (cur && width(cur + p) > maxW) { res.push(cur); cur = p; } else cur += p;
    }
    if (cur) res.push(cur);
    return res.flatMap(r => (width(r) > maxW && r.length > 1 ? [...r].reduce((a, ch) => {
      if (a.length && width(a[a.length - 1] + ch) <= maxW) a[a.length - 1] += ch; else a.push(ch); return a; }, []) : [r]));
  };
  for (const para of String(text ?? '').split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      for (const piece of splitWord(word)) {
        const t = line ? line + ' ' + piece : piece;
        if (line && width(t) > maxW) { out.push(line); line = piece; } else line = t;
      }
    }
    out.push(line);
  }
  return out;
}

// picks the largest font size at which title + subtitle fit the area (with wrapping)
// measure(text, size, bold) → width in px
export function textFit(label, sub, box, measure, { base = box.size || 17, min = 11, bold = true, lines = box.lines || 3 } = {}) {
  min = Math.min(min, base); let last;
  for (let size = base; size >= min; size--) {
    const subSize = Math.max(10, Math.round(size * 0.78));
    const L = label ? wrapText(label, box.w, s => measure(s, size, bold)) : [];
    const S = sub ? wrapText(sub, box.w, s => measure(s, subSize, false)) : [];
    const lh = Math.round(size * 1.28), sh = Math.round(subSize * 1.32), gap = L.length && S.length ? 3 : 0;
    const height = L.length * lh + gap + S.length * sh;
    const wide = Math.max(0, ...L.map(l => measure(l, size, bold)), ...S.map(l => measure(l, subSize, false)));
    last = { size, subSize, L, S, lh, sh, gap, height, wide, overflow: height - box.h, tooWide: wide > box.w + 1 };
    if (L.length <= lines && height <= box.h && !last.tooWide) return { ...last, overflow: 0 };
  }
  return last;
}
// approximate width (the server has no font): good enough to warn and to grow boxes
export const approxMeasure = (s, size, bold) => s.length * size * (bold ? 0.6 : 0.54);

export function overlap(a, b, pad = 0) {
  return a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;
}
export const contains = (o, i) => i.x >= o.x && i.y >= o.y && i.x + i.w <= o.x + o.w && i.y + i.h <= o.y + o.h;

// does segment p→q cross rectangle r (shrunk by `shrink`)?
export function segHits(p, q, r, shrink = 3) {
  const x0 = r.x + shrink, y0 = r.y + shrink, x1 = r.x + r.w - shrink, y1 = r.y + r.h - shrink;
  if (x1 <= x0 || y1 <= y0) return false;
  if (Math.max(p[0], q[0]) < x0 || Math.min(p[0], q[0]) > x1 ||
      Math.max(p[1], q[1]) < y0 || Math.min(p[1], q[1]) > y1) return false;
  let t0 = 0, t1 = 1; const dx = q[0] - p[0], dy = q[1] - p[1];
  for (const [pp, qq] of [[-dx, p[0] - x0], [dx, x1 - p[0]], [-dy, p[1] - y0], [dy, y1 - p[1]]]) {
    if (pp === 0) { if (qq < 0) return false; continue; }
    const t = qq / pp;
    if (pp < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-6;
}
// Orthogonal segments can only touch boxes in the same band. Each band
// keeps the original order so the conflict report stays stable.
export function obstacleIndex(boxes) {
  if (boxes.size < 64) return null;
  const rows = new Map(), cols = new Map(), cell = x => Math.floor(x / 160);
  for (const b of boxes.values()) {
    if (passive(b.kind)) continue;
    for (const [map, start, end] of [[rows, cell(b.y), cell(b.y + b.h)], [cols, cell(b.x), cell(b.x + b.w)]]) {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end - start > 64) return null;
      for (let i = start; i <= end; i++) {
        if (!map.has(i)) map.set(i, []);
        map.get(i).push(b);
      }
    }
  }
  return (p, q) => {
    if (p[1] === q[1]) return rows.get(cell(p[1])) ?? [];
    if (p[0] === q[0]) return cols.get(cell(p[0])) ?? [];
    return null;
  };
}
export function pathHits(pts, obstacles, index, allowed) {
  const hit = new Set();
  for (let i = 1; i < pts.length; i++) {
    const p = pts[i - 1], q = pts[i];
    const nearby = index?.(p, q);
    for (const o of nearby ?? obstacles)
      if (segHits(p, q, o) && (!nearby || allowed.has(o))) hit.add(o.id);
  }
  return [...hit];
}
const pathLen = pts => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);

function anchor(b, tx, ty) {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2, dx = tx - cx, dy = ty - cy;
  if (!dx && !dy) return [cx, cy];
  if (b.kind === 'usecase' || b.kind === 'diamond') {
    const u = Math.abs(dx) / (b.w / 2), v = Math.abs(dy) / (b.h / 2);
    const k = 1 / (b.kind === 'diamond' ? u + v : Math.hypot(u, v)) + 7 / Math.hypot(dx, dy);
    return [cx + k * dx, cy + k * dy];
  }
  if (b.kind === 'io') {
    // The parallelogram's sides slant by 14% of its width.
    const slope = .14 * b.w / b.h;
    const k = 1 / Math.max(Math.abs(dx + slope * dy) / (.43 * b.w + 7), Math.abs(dy) / (b.h / 2 + 7));
    return [cx + k * dx, cy + k * dy];
  }
  const s = Math.min((b.w / 2 + 7) / Math.abs(dx || 1e-9), (b.h / 2 + 7) / Math.abs(dy || 1e-9));
  return [cx + dx * s, cy + dy * s];
}

// route candidates, in order of preference
function candidates(a, b, block) {
  const acx = a.x + a.w / 2, acy = a.y + a.h / 2, bcx = b.x + b.w / 2, bcy = b.y + b.h / 2;
  const right = bcx > acx, down = bcy > acy;
  const sH = [right ? a.x + a.w + 7 : a.x - 7, acy], tH = [right ? b.x - 7 : b.x + b.w + 7, bcy];
  const sV = [acx, down ? a.y + a.h + 7 : a.y - 7], tV = [bcx, down ? b.y - 7 : b.y + b.h + 7];
  // (a vertical step only makes sense when the heights differ)
  const out = [];
  const elbH = f => { const mx = sH[0] + (tH[0] - sH[0]) * f; return [sH, [mx, sH[1]], [mx, tH[1]], tH]; };
  const elbV = f => { const my = sV[1] + (tV[1] - sV[1]) * f; return [sV, [sV[0], my], [tV[0], my], tV]; };
  const horiz = Math.abs(bcx - acx) >= Math.abs(bcy - acy);
  // nearly aligned: a straight line is already great
  const elbows = [];
  for (const f of [0.5, 0.3, 0.7, 0.15, 0.85]) { elbows.push(horiz ? elbH(f) : elbV(f)); }
  for (const f of [0.5, 0.25, 0.75]) { elbows.push(horiz ? elbV(f) : elbH(f)); }
  out.push(...elbows);
  // L-shaped: leaves by the side and enters from above/below, or the other way round
  out.push([sH, [bcx, acy], [bcx, down ? b.y - 7 : b.y + b.h + 7]]);
  out.push([sV, [acx, bcy], [right ? b.x - 7 : b.x + b.w + 7, bcy]]);
  // U-shaped: goes around above/below/sideways, past whatever is in the way
  const all = [a, b, ...block], g = 26;
  const top = Math.min(...all.map(o => o.y)) - g, bot = Math.max(...all.map(o => o.y + o.h)) + g;
  const lef = Math.min(...all.map(o => o.x)) - g, rig = Math.max(...all.map(o => o.x + o.w)) + g;
  out.push([[acx, a.y - 7], [acx, top], [bcx, top], [bcx, b.y - 7]]);
  out.push([[acx, a.y + a.h + 7], [acx, bot], [bcx, bot], [bcx, b.y + b.h + 7]]);
  out.push([[a.x - 7, acy], [lef, acy], [lef, bcy], [b.x - 7, bcy]]);
  out.push([[a.x + a.w + 7, acy], [rig, acy], [rig, bcy], [b.x + b.w + 7, bcy]]);
  return out;
}

function port(b, spec, other) {
  let [side, percent = 50] = (spec || 'auto').split(':');
  if (side === 'auto') {
    const dx = other.x + other.w / 2 - b.x - b.w / 2, dy = other.y + other.h / 2 - b.y - b.h / 2;
    side = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'bottom' : 'top');
  }
  const [dx, dy] = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }[side];
  const t = percent / 100;
  let x = b.x + b.w * (dx ? (dx + 1) / 2 : t), y = b.y + b.h * (dy ? (dy + 1) / 2 : t);
  if (b.kind === 'io') x += .14 * b.w * (dx ? (dx < 0 ? 1 - t : -t) : (dy < 0 ? 1 : 0) - t);
  if (b.kind === 'usecase' || b.kind === 'diamond') {
    const d = Math.abs(2 * t - 1), extent = b.kind === 'diamond' ? 1 - d : Math.sqrt(1 - d * d);
    if (dx) x = b.x + b.w * (1 + dx * extent) / 2;
    else y = b.y + b.h * (1 + dy * extent) / 2;
  }
  const gap = dx ? (dx > 0 ? other.x - b.x - b.w : b.x - other.x - other.w)
    : (dy > 0 ? other.y - b.y - b.h : b.y - other.y - other.h);
  const reach = gap > 0 ? Math.max(8, Math.min(40, gap / 2)) : 40;
  const px = dx ? b.x + b.w * (dx + 1) / 2 + dx * reach : x;
  const py = dy ? b.y + b.h * (dy + 1) / 2 + dy * reach : y;
  return [[x + dx * 7, y + dy * 7], [px, py]];
}

// The first and last segments stay perpendicular to the chosen faces.
function portPath(e, a, b, obstacles) {
  const [start, p] = port(a, e.out, b), [end, q] = port(b, e.in, a);
  const all = [a, b, ...obstacles.filter(o => segHits(p, q, o))];
  const xs = [(p[0] + q[0]) / 2, Math.min(...all.map(o => o.x)) - 40, Math.max(...all.map(o => o.x + o.w)) + 40];
  const ys = [(p[1] + q[1]) / 2, Math.min(...all.map(o => o.y)) - 40, Math.max(...all.map(o => o.y + o.h)) + 40];
  const paths = [[[p[0], q[1]]], [[q[0], p[1]]],
    ...xs.map(x => [[x, p[1]], [x, q[1]]]), ...ys.map(y => [[p[0], y], [q[0], y]])];
  let best;
  for (const mid of paths) {
    const pts = [start, p, ...mid, q, end].filter(([x, y], i, arr) => !i || x !== arr[i - 1][0] || y !== arr[i - 1][1]);
    // A point on the same line must not shorten the segment reserved for the arrowhead.
    for (let i = pts.length - 2; i > 0; i--) {
      const [ax, ay] = pts[i - 1], [x, y] = pts[i], [bx, by] = pts[i + 1];
      if ((x - ax) * (bx - x) + (y - ay) * (by - y) > 0) pts.splice(i, 1);
    }
    // A slanted shape's port may lie inside its bounding box.
    const hits = pathHits(pts, obstacles);
    if (pathHits(pts.slice(1), [a]).length) hits.push(a.id);
    if (pathHits(pts.slice(0, -1), [b]).length) hits.push(b.id);
    const score = hits.length * 1e6 + pathLen(pts) + pts.length;
    if (!best || score < best.score) best = { pts, hits, score };
  }
  return best;
}

// neighbors of each node (centers of the other ends), so a loop can pick a free corner
export function neighbors(edges, boxes) {
  const nb = new Map(), counts = new Map(), loops = new Map();
  for (const e of edges) {
    if (e.from === e.to) {
      if (e.y == null) {
        const i = counts.get(e.from) || 0;
        loops.set(e.id, i);
        counts.set(e.from, i + 1);
      }
      continue;
    }
    for (const [a, b] of [[e.from, e.to], [e.to, e.from]]) {
      const o = boxes.get(b); if (!o) continue;
      if (!nb.has(a)) nb.set(a, []);
      nb.get(a).push([o.x + o.w / 2, o.y + o.h / 2]);
    }
  }
  return { centers: nb, loops };
}
// Automatic ordering and drawing use the same height for a loop's return.
export const messageBottom = e => e.y + (e.from === e.to ? 26 : 0);

export function edgePath(e, boxes, index, nb) {
  const a = boxes.get(e.from), b = boxes.get(e.to);
  if (!a || !b) return null;
  if (e.from === e.to && e.y == null) { // loop (state machine, retry): goes around a corner of the box
    const obstacles = [...boxes.values()].filter(o => !passive(o.kind) && o.id !== a.id && !contains(o, a));
    const slot = nb?.loops?.get(e.id) || 0;
    const cx = a.x + a.w / 2, cy = a.y + a.h / 2, ix = Math.min(30, a.w * 0.3), iy = Math.min(26, a.h * 0.3);
    const near = (nb?.centers.get(a.id) || []).map(([x, y]) => { const d = Math.hypot(x - cx, y - cy) || 1; return [(x - cx) / d, (y - cy) / d]; });
    const options = [];
    for (const [sx, sy] of [[1, -1], [-1, -1], [1, 1], [-1, 1]]) { // top right corner first
      const R = 36;
      const ex = sx > 0 ? a.x + a.w : a.x, ey = sy > 0 ? a.y + a.h : a.y;
      const pts = [[ex - sx * ix, ey + sy * 4], [ex - sx * ix, ey + sy * R], [ex + sx * R, ey + sy * R], [ex + sx * R, ey - sy * iy], [ex + sx * 4, ey - sy * iy]];
      const hits = pathHits(pts, obstacles);
      // the more it lines up with another arrow of the node, the worse
      const clash = near.reduce((m, [dx, dy]) => Math.max(m, (dx * sx + dy * sy) / Math.SQRT2), -1);
      const score = hits.length * 1e6 + Math.max(0, clash + 0.2) * 100;
      options.push({ pts, hits, score, sx, sy });
    }
    options.sort((a, b) => a.score - b.score);
    const count = options.filter(o => !o.hits.length).length || 4;
    const best = options[slot % count], extra = 32 * Math.floor(slot / count);
    if (extra) {
      for (const i of [1, 2]) best.pts[i][1] += best.sy * extra;
      for (const i of [2, 3]) best.pts[i][0] += best.sx * extra;
      best.hits = pathHits(best.pts, obstacles);
    }
    return best;
  }
  if (e.y != null) { // sequence diagram
    const ax = a.x + a.w / 2, bx = b.x + b.w / 2, y = e.y;
    if (e.from === e.to) return { pts: [[ax, y], [ax + 46, y], [ax + 46, messageBottom(e)], [ax + 4, messageBottom(e)]], hits: [] };
    const sg = Math.sign(bx - ax); return { pts: [[ax + sg * 3, y], [bx - sg * 3, y]], hits: [] };
  }
  const obstacles = [...boxes.values()].filter(o => !passive(o.kind) && o.id !== e.from && o.id !== e.to && !contains(o, a) && !contains(o, b));
  if ((e.out && e.out !== 'auto') || (e.in && e.in !== 'auto')) return portPath(e, a, b, obstacles);
  const straight = [anchor(a, b.x + b.w / 2, b.y + b.h / 2), anchor(b, a.x + a.w / 2, a.y + a.h / 2)];
  const block = obstacles.filter(o => segHits(straight[0], straight[1], o));
  let best = null;
  // Between aligned, separate centers the straight line is already orthogonal. Avoids testing
  // every detour (and zero-length segments) in grids and flows.
  const aligned = (straight[0][0] === straight[1][0] && (a.y + a.h + 14 < b.y || b.y + b.h + 14 < a.y)) ||
    (straight[0][1] === straight[1][1] && (a.x + a.w + 14 < b.x || b.x + b.w + 14 < a.x));
  if (e.route !== 'elbow' || (aligned && !block.length)) {
    const hits = [...new Set(block.map(o => o.id))];
    best = { pts: straight, hits, score: hits.length * 1e6 + pathLen(straight) };
    if (!hits.length) return best;
  }
  const allowed = index && new Set(obstacles);
  for (const pts of candidates(a, b, block)) {
    const hits = pathHits(pts, obstacles, index, allowed);
    // must not cut back through its own source/target
    const self = pathHits(pts.slice(1, -1), [a, b]).length;
    const score = hits.length * 1e6 + self * 1e5 + pathLen(pts) + (pts.length - 2) * 40;
    if (!best || score < best.score) best = { pts, hits, score };
  }
  return best;
}

// point at a fraction of the path length, with the direction of that stretch
function along(pts, f) {
  const tot = pathLen(pts); let rem = tot * f;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (rem <= d || i === pts.length - 1) {
      const k = d ? Math.min(1, rem / d) : 0;
      return { x: pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, y: pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k,
        horiz: Math.abs(pts[i][0] - pts[i - 1][0]) >= Math.abs(pts[i][1] - pts[i - 1][1]), seg: d };
    }
    rem -= d;
  }
  return { x: pts[0][0], y: pts[0][1], horiz: true, seg: 0 };
}

// finds a free spot for an arrow's label (w x h), avoiding boxes and other labels
export function placeLabel(pts, w, h, obstacles, taken) {
  let first = null;
  for (const f of [0.5, 0.4, 0.6, 0.3, 0.7, 0.22, 0.78]) {
    const p = along(pts, f);
    const opts = p.horiz
      ? [[p.x - w / 2, p.y - h - 3], [p.x - w / 2, p.y + 4]]
      : [[p.x + 8, p.y - h / 2], [p.x - w - 8, p.y - h / 2]];
    for (const [x, y] of opts) {
      const r = { x, y, w, h };
      first ||= r;
      if (!obstacles.some(o => overlap(r, o, 2)) && !taken.some(t => overlap(r, t, 2))) return { ...r, free: true };
    }
  }
  return { ...first, free: false };
}

// ---------------- sequence diagram ----------------
// Each lifeline's dashes and each message's stroke become thin obstacles:
// labels cannot sit on them, even though boxes may cross them.
export function lifeBodies(boxes) {
  const out = [];
  for (const b of boxes.values()) if (b.kind === 'lifeline') {
    const hd = b.head || 50;
    if (b.h > hd) out.push({ id: b.id, life: true, x: b.x + b.w / 2 - 3, y: b.y + hd, w: 6, h: b.h - hd });
  }
  return out;
}
export function wireBox(e, pts) {
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { id: '~' + e.id, edge: e, wire: true, x: x - 2, y: y - 2, w: Math.max(...xs) - x + 4, h: Math.max(...ys) - y + 4 };
}
// message label: above the stroke, inside the gap between lifelines; a loop's goes to the right
export function seqLabel(e, pts, w, h, avoid, taken) {
  const y = pts[0][1], cands = [];
  if (e.from === e.to) {
    const x = pts[1][0] + 8;
    cands.push([x, y + 13 - h / 2], [x, y - h - 2], [x, y + 30]);
  } else {
    const lo = Math.min(pts[0][0], pts[1][0]), hi = Math.max(pts[0][0], pts[1][0]);
    const cuts = [lo, ...avoid.filter(o => o.life && o.x + 3 > lo + 4 && o.x + 3 < hi - 4).map(o => o.x + 3).sort((a, b) => a - b), hi];
    const gaps = cuts.slice(1).map((b, i) => [cuts[i], b]).sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]));
    const right = pts[1][0] > pts[0][0];
    for (const yy of [y - h - 3, y + 4]) {
      cands.push([(lo + hi) / 2 - w / 2, yy]);
      for (const [a, b] of gaps) cands.push([(a + b) / 2 - w / 2, yy]);
      cands.push(right ? [lo + 8, yy] : [hi - 8 - w, yy]);
    }
  }
  const mine = o => o.id === '~' + e.id;
  // 1st pass: clear of everything. 2nd: may cross lifelines midway (the label's
  // background covers the dashes), but never the source/target one, another arrow, loop or label.
  const hitsOf = (r, soft) => [...avoid.filter(o => !mine(o) && overlap(r, o, 2) &&
    !(soft && o.life && o.id !== e.from && o.id !== e.to)), ...taken.filter(t => overlap(r, t, 2))];
  for (const soft of [false, true]) for (const [x, yy] of cands) {
    const r = { x, y: yy, w, h };
    if (!hitsOf(r, soft).length) return { ...r, free: true, soft };
  }
  const first = { x: cands[0][0], y: cands[0][1], w, h };
  return { ...first, free: false, hits: hitsOf(first, true) };
}
const seqName = o => o.life ? `lifeline ${o.id}` : o.wire ? `arrow ${o.edge.from}->${o.edge.to} (id=${o.edge.id}, y=${o.edge.y})`
  : o.label ? `label "${o.label}" (id=${o.id})` : o.id;

// list of drawing conflicts (so the agent can see and fix them)
export function lint(scene, labelWidth = s => s.length * 7.4 + 10, inspectRoutes) {
  const nodes = Object.values(scene.nodes).filter(n => !n.folded), boxes = new Map(nodes.map(n => [n.id, boxOf(n)]));
  const solid = nodes.filter(n => !passive(n.kind)).map(n => solidOf(boxes.get(n.id)));
  const zones = nodes.filter(n => n.kind === 'zone').map(n => boxes.get(n.id));
  const out = [];
  for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
    const a = solid[i], b = solid[j];
    if (overlap(a, b)) out.push(`overlap: ${a.id} and ${b.id}`);
    else if (overlap(a, b, 24) && !(a.kind === 'topic' && b.kind === 'topic')) out.push(`too close (<24px): ${a.id} and ${b.id}`);
  }
  for (const n of nodes) {
    if (passive(n.kind) || !(n.label || n.sub)) continue;
    const f = textFit(n.label, n.sub, textBox(n), approxMeasure, { bold: n.kind !== 'text' });
    if (f.overflow > 0 || f.tooWide) out.push(`text does not fit in ${n.id} (use fittext ${n.id}, increase w/h or shorten it)`);
    else if (f.size < 13 && n.kind !== 'text') out.push(`text in ${n.id} came out small (${f.size}px): fittext ${n.id}`);
  }
  for (const z of zones) {
    for (const n of solid) if (overlap(z, n) && !contains(z, n)) out.push(`${n.id} crosses the border of zone ${z.id}`);
    for (const z2 of zones) if (z.id < z2.id && overlap(z, z2) && !contains(z, z2) && !contains(z2, z)) out.push(`zones ${z.id} and ${z2.id} cross each other`);
  }
  const bodies = lifeBodies(boxes);
  for (const n of solid) {
    if (n.kind === 'lifeline') continue;
    for (const l of bodies) if (overlap(n, l)) out.push(`${n.id} covers lifeline ${l.id} (move it aside or adjust the lifeline's height)`);
  }
  const taken = [];
  const index = obstacleIndex(boxes);
  const routes = [], nb = neighbors(Object.values(scene.edges), boxes);
  for (const e of Object.values(scene.edges)) {
    if (scene.nodes[e.from]?.folded || scene.nodes[e.to]?.folded) continue; // end inside a folded branch
    const r = edgePath(e, boxes, index, nb);
    if (!r) { out.push(`arrow ${e.id}: missing end`); continue; }
    if (r.hits.length) {
      const hint = e.from === e.to ? 'move the obstacle' : `adjust the ports with set ${e.id} or move the obstacle`;
      out.push(`arrow ${e.from}->${e.to} (id=${e.id}) crosses ${r.hits.join(', ')} (${hint})`);
    }
    routes.push({ e, r });
  }
  inspectRoutes?.(routes);
  const wires = routes.filter(({ e }) => e.y != null).map(({ e, r }) => wireBox(e, r.pts));
  // cramped messages: strokes (or loops) that nearly touch vertically
  for (let i = 0; i < wires.length; i++) for (let j = i + 1; j < wires.length; j++) {
    const a = wires[i], b = wires[j];
    if (overlap(a, b, 10)) {
      const later = a.edge.y > b.edge.y ? a.edge : b.edge;
      const hint = [later.from, later.to].every(id => boxes.get(id)?.kind === 'lifeline')
        ? `to move it to the end: set ${later.id} y=auto` : 'spread the messages';
      out.push(`cramped messages: ${seqName(a)} and ${seqName(b)} (${hint})`);
    }
  }
  const seqAvoid = [...solid, ...bodies, ...wires];
  for (const { e, r } of routes) {
    if (!e.label) continue;
    const w = labelWidth(e.label);
    if (e.y != null) {
      const lb = seqLabel(e, r.pts, w, 22, seqAvoid, taken);
      taken.push({ ...lb, id: e.id, label: e.label });
      if (!lb.free) out.push(`label "${e.label}" (${e.from}->${e.to}, id=${e.id}, y=${e.y}) hits ${[...new Set(lb.hits.map(seqName))].join(', ')}` +
        ' (spread the lifelines, shorten the label or change y)');
      continue;
    }
    const lb = placeLabel(r.pts, w, 22, solid, taken);
    taken.push({ ...lb, id: e.id, label: e.label });
    if (!lb.free) out.push(`label "${e.label}" (${e.from}->${e.to}, id=${e.id}) has no free space (shorten it with set ${e.id} or spread the nodes)`);
  }
  return out;
}
