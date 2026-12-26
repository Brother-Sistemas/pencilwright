// Pencilwright client: draws in pencil, animates every stroke and lets the user grab and move the shapes.
import { boxOf, edgePath, foot, lifeBodies, neighbors, passive, obstacleIndex, overlap, pathHits, placeLabel, seqLabel, solidOf, textBox, textFit, validPoints, wireBox } from './geom.js';
import { endpoint, session, setupBoards, setupThemes, showTitle } from './boards.js';
import { renderViews, viewKey, detailNavigation } from './views.js';
const cv = document.getElementById('c');
const ctx = cv.getContext('2d');
let theme, FONT, PAPER;
const col = c => theme.palette[c] || c || theme.palette.graphite;
// Highlighter-style fill: strong enough to carry meaning, light enough to keep the text readable.
const WASH = 0.24;
const ORIGIN = Math.random().toString(36).slice(2);
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const ease = t => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

let W = 0, H = 0, DPR = 1;
const S = { nodes: new Map(), edges: new Map() };
let cam = { x: 0, y: 0, z: 1 }, camTw = null;
const MIN_Z = 0.05, MAX_Z = 4; // the board has no edges: zoom is what limits how much of it you see at once
let selected = null, activeView = null;
const details = detailNavigation(post);
const marks = [];
let spot = null;          // spotlight: { ids:Set, t0, off }
const traces = [];        // trace: ball traveling along arrows
let pencil = { x: 0, y: 0, t: -1e9 };

// ---------------- pencil stroke ----------------
function rng(seed) { let s = (seed | 0) || 0x2f6b1d; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; }
const rectP = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
function ellP(cx, cy, rx, ry, a0 = 0, a1 = Math.PI * 2, n) {
  n = n || Math.max(14, Math.round((rx + ry) * 0.35));
  const o = []; for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; o.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]); } return o;
}
function rrectP(x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2); const o = [];
  const c = (cx, cy, a0) => { for (let i = 0; i <= 5; i++) { const a = a0 + Math.PI / 2 * i / 5; o.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); } };
  c(x + w - r, y + r, -Math.PI / 2); c(x + w - r, y + h - r, 0); c(x + r, y + h - r, Math.PI / 2); c(x + r, y + r, Math.PI); return o;
}
function resample(pts, step) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i]; const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let k = 1; k <= n; k++) out.push([ax + (bx - ax) * k / n, ay + (by - ay) * k / n]);
  }
  return out;
}
// Takes an ideal path and returns a hand-drawn one: slight tremor, overshoot at the end, never perfectly closed.
function sketch(r, ideal, closed = false, amp = 1) {
  // Dashes need the intermediate points on straight lines too.
  if (!theme.wobble) return resample(closed ? [...ideal, ideal[0]] : ideal, 6);
  amp *= theme.wobble;
  let pts = ideal;
  if (closed) { const k = Math.floor(r() * ideal.length); pts = ideal.slice(k).concat(ideal.slice(0, k)); pts.push(pts[0]); }
  let rs = resample(pts, 6);
  if (closed) rs = rs.concat(rs.slice(1, 2 + Math.floor(r() * 3)));
  else if (rs.length > 1) {
    const ext = (a, b, d) => { const L = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1; return [a[0] + (a[0] - b[0]) / L * d, a[1] + (a[1] - b[1]) / L * d]; };
    rs.unshift(ext(rs[0], rs[1], r() * 3)); rs.push(ext(rs[rs.length - 1], rs[rs.length - 2], r() * 3));
  }
  const p1 = r() * 6.28, p2 = r() * 6.28, l1 = 28 + r() * 30, l2 = 8 + r() * 6;
  const out = []; let s = 0;
  for (let i = 0; i < rs.length; i++) {
    const a = rs[Math.max(0, i - 1)], b = rs[Math.min(rs.length - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
    if (i) s += Math.hypot(rs[i][0] - rs[i - 1][0], rs[i][1] - rs[i - 1][1]);
    const o = amp * (1.1 * Math.sin(s / l1 + p1) + 0.45 * Math.sin(s / l2 + p2) + (r() - 0.5) * 0.55);
    out.push([rs[i][0] - dy / L * o, rs[i][1] + dx / L * o]);
  }
  return out;
}
function dashes(pts, on = 11, off = 7) {
  const out = []; let cur = [pts[0]], d = 0, drawing = true;
  for (let i = 1; i < pts.length; i++) {
    d += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (drawing) cur.push(pts[i]);
    if (drawing && d >= on) { out.push(cur); drawing = false; d = 0; }
    else if (!drawing && d >= off) { drawing = true; d = 0; cur = [pts[i]]; }
  }
  if (drawing && cur.length > 1) out.push(cur);
  return out;
}
function measure(polys) {
  let total = 0, left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const p of polys) for (let i = 0; i < p.length; i++) {
    const x = p[i][0], y = p[i][1];
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
    if (i) total += Math.hypot(x - p[i - 1][0], y - p[i - 1][1]);
  }
  return Object.assign(polys, { total, left, top, right, bottom });
}
// draws up to `prog` of the total length; returns the pencil tip
function drawPolys(polys, prog, color, width, alpha, x = 0, y = 0) {
  // Never clip letters or break the pencil's path while drawing.
  if (prog >= 1 && (polys.right + x < cam.x - 12 || polys.bottom + y < cam.y - 12 ||
      polys.left + x > cam.x + W / cam.z + 12 || polys.top + y > cam.y + H / cam.z + 12)) return null;
  let budget = prog >= 1 ? Infinity : prog * polys.total, tip = null;
  ctx.strokeStyle = color; ctx.lineWidth = width * theme.width; ctx.globalAlpha = alpha * A; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  if (prog >= 1) {
    // One stroke call per line keeps transparency right at intersections.
    polys.paths ??= polys.map(points => pathOf(points, false));
    for (const path of polys.paths) ctx.stroke(path);
    ctx.globalAlpha = A;
    return null;
  }
  for (const p of polys) {
    if (budget <= 0) break;
    ctx.beginPath(); ctx.moveTo(p[0][0], p[0][1]);
    for (let i = 1; i < p.length; i++) {
      const d = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
      if (budget < d) { const f = budget / d; tip = [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * f, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * f]; ctx.lineTo(...tip); budget = 0; break; }
      budget -= d; ctx.lineTo(p[i][0], p[i][1]); tip = p[i];
    }
    ctx.stroke();
  }
  ctx.globalAlpha = A;
  return prog >= 1 ? null : tip;
}
let A = 1; // global opacity of the current item

// ---------------- shapes ----------------
function shapeLines(n) {
  const { w, h } = n; const L = []; let outline = rectP(0, 0, w, h); let text = { x: 10, y: 8, w: w - 20, h: h - 16 };
  switch (n.kind) {
    case 'service': outline = rrectP(0, 0, w, h, 16); L.push({ p: outline, c: 1 }); break;
    case 'db': {
      const ry = Math.min(16, h * 0.14);
      outline = [...ellP(w / 2, ry, w / 2, ry, Math.PI, 2 * Math.PI, 16), ...ellP(w / 2, h - ry, w / 2, ry, 0, Math.PI, 16)];
      L.push({ p: ellP(w / 2, ry, w / 2, ry), c: 1 }, { p: [[0, ry], [0, h - ry]] }, { p: [[w, ry], [w, h - ry]] }, { p: ellP(w / 2, h - ry, w / 2, ry, 0, Math.PI) });
      text = { x: 8, y: ry * 2 + 2, w: w - 16, h: h - ry * 3 - 4 }; break;
    }
    case 'queue':
      L.push({ p: rectP(0, 0, w, h), c: 1 });
      for (const k of [16, 30, 44]) L.push({ p: [[w - k, 9], [w - k, h - 9]] });
      text = { x: 8, y: 6, w: w - 62, h: h - 12 }; break;
    case 'cache':
      L.push({ p: rectP(0, 0, w, h), c: 1 }, { p: [[w - 16, 6], [w - 26, 20], [w - 17, 20], [w - 27, 35]] });
      text = { x: 8, y: 8, w: w - 40, h: h - 16 }; break;
    case 'actor': {
      const c = w / 2; outline = null;
      L.push({ p: ellP(c, 15, 13, 13), c: 1 }, { p: [[c, 28], [c, 62]] }, { p: [[c - 24, 40], [c + 24, 40]] }, { p: [[c, 62], [c - 18, 90]] }, { p: [[c, 62], [c + 18, 90]] });
      text = { x: -40, y: 94, w: w + 80, h: h - 94 }; break;
    }
    case 'cloud': {
      const o = []; for (let i = 0; i <= 64; i++) { const a = i / 64 * Math.PI * 2; const k = 0.8 + 0.2 * Math.abs(Math.sin(a * 3.5)); o.push([w / 2 + Math.cos(a) * w / 2 * k, h / 2 + Math.sin(a) * h / 2 * k]); }
      outline = o; L.push({ p: o, c: 1 }); text = { x: w * 0.17, y: h * 0.22, w: w * 0.66, h: h * 0.56 }; break;
    }
    case 'lb': {
      outline = rrectP(0, 0, w, h, 12); L.push({ p: outline, c: 1 });
      const ix = w / 2, iy = 24;
      L.push({ p: ellP(ix - 30, iy, 5, 5), c: 1 });
      for (const dy of [-12, 0, 12]) {
        L.push({ p: [[ix - 24, iy], [ix + 26, iy + dy]] });
        const a = Math.atan2(dy, 50);
        L.push({ p: [[ix + 26 - 8 * Math.cos(a - 0.5), iy + dy - 8 * Math.sin(a - 0.5)], [ix + 26, iy + dy], [ix + 26 - 8 * Math.cos(a + 0.5), iy + dy - 8 * Math.sin(a + 0.5)]] });
      }
      text = { x: 8, y: 42, w: w - 16, h: h - 48 }; break;
    }
    case 'note':
      outline = [[0, 0], [w - 20, 0], [w, 20], [w, h], [0, h]];
      L.push({ p: outline, c: 1 }, { p: [[w - 20, 0], [w - 20, 20], [w, 20]] });
      text = { x: 10, y: 10, w: w - 34, h: h - 20, align: 'left', size: 15 }; break;
    case 'text': outline = null; text = { x: 0, y: 0, w, h, size: 22 }; break;
    case 'zone': L.push({ p: rectP(0, 0, w, h), c: 1, d: 1 }); text = { x: 14, y: 8, w: w - 28, h: 30, align: 'left', top: 1 }; break;
    case 'hexagon':
      outline = [[w * 0.25, 0], [w * 0.75, 0], [w, h / 2], [w * 0.75, h], [w * 0.25, h], [0, h / 2]];
      L.push({ p: outline, c: 1 }); text = { x: w * 0.2, y: h * 0.15, w: w * 0.6, h: h * 0.7 }; break;
    case 'class': {
      L.push({ p: rectP(0, 0, w, h), c: 1 }, { p: [[0, 40], [w, 40]] });
      n.fields.forEach((f, i) => { if (/^-{2,}$/.test(f.trim())) L.push({ p: [[0, 50 + i * 22], [w, 50 + i * 22]] }); });
      text = { x: 8, y: 4, w: w - 16, h: 34 }; break;
    }
    case 'lifeline':
      { const hd = n.head || 50; outline = rectP(0, 0, w, hd); L.push({ p: outline, c: 1 }, { p: [[w / 2, hd], [w / 2, h]], d: 1 }); }
      text = { x: 6, y: 4, w: w - 12, h: 42 }; break;
    case 'circle': outline = ellP(w / 2, h / 2, w / 2, h / 2); L.push({ p: outline, c: 1 }); text = { x: -50, y: h + 4, w: w + 100, h: 30 }; break;
    case 'usecase': outline = ellP(w / 2, h / 2, w / 2, h / 2); L.push({ p: outline, c: 1 }); break;
    case 'terminator': outline = rrectP(0, 0, w, h, h / 2); L.push({ p: outline, c: 1 }); break;
    case 'io': outline = [[w * .14, 0], [w, 0], [w * .86, h], [0, h]]; L.push({ p: outline, c: 1 }); break;
    case 'image': outline = rrectP(0, 0, w, h, 5); L.push({ p: outline, c: 1 }); break;
    case 'topic':
      if ((n.level ?? 2) < 2) { outline = rrectP(0, 0, w, h, h / 2); L.push({ p: outline, c: 1 }); }
      else { outline = null; L.push({ p: [[0, h], [w, h]] }); }
      break;
    case 'line': outline = null; break; // drawn in shapeFor (arrowheads)
    case 'diamond':
      outline = [[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]; L.push({ p: outline, c: 1 });
      text = { x: w * 0.2, y: h * 0.2, w: w * 0.6, h: h * 0.6 }; break;
    default: L.push({ p: rectP(0, 0, w, h), c: 1 });
  }
  return { L, outline, text: textBox(n) };
}

const cache = new Map();
function shapeFor(n) {
  const key = `${n.kind}|${n.w}|${n.h}|${n.head}|${n.sub ? 1 : 0}|${n.seed}|${n.fill === 'hatch'}|${n.fields.join(";")}|${n.level}` +
    (n.kind === 'line' ? `|${JSON.stringify(n.pts)}|${n.style}|${n.end}|${n.start}|${theme.id}` : '');
  let s = cache.get(key);
  if (s) return s;
  if (n.kind === 'line') {
    const m = markedLine(rng(n.seed), n.pts, n.start || 'none', n.end || 'none', n.style === 'dashed');
    s = { main: Object.assign(measure(m.polys), { fills: m.fills, paper: m.paper }), ghost: measure([]), hatch: measure([]), outline: null, text: textBox(n) };
    cache.set(key, s);
    return s;
  }
  const { L, outline, text } = shapeLines(n);
  const r1 = rng(n.seed), r2 = rng(n.seed * 7 + 13);
  const main = [], ghost = [];
  for (const l of L) {
    const a = sketch(r1, l.p, !!l.c, 1), b = sketch(r2, l.p, !!l.c, 1.4);
    if (l.d) { main.push(...dashes(a)); ghost.push(...dashes(b)); } else { main.push(a); ghost.push(b); }
  }
  // hatching (pencil fill)
  const hatch = [];
  if (outline && n.fill === 'hatch') {
    const r3 = rng(n.seed + 99), sp = 8;
    for (let k = -n.h; k < n.w; k += sp) hatch.push(sketch(r3, [[k, n.h], [k + n.h, 0]], false, 0.5));
  }
  s = { main: measure(main), ghost: measure(ghost), hatch: measure(hatch), outline, text };
  if (cache.size > 2000) cache.clear();
  cache.set(key, s);
  return s;
}

// ---------------- text ----------------
// fit measured with the real font, cached by content + area
const fitCache = new Map();
const realMeasure = (s, size, bold) => { ctx.font = `${bold ? 'bold ' : ''}${size}px ${FONT}`; return ctx.measureText(s).width; };
function fitFor(n, box) {
  const bold = n.kind !== 'text' && !(n.kind === 'topic' && n.level > 1);
  const key = `${n.kind}|${bold}|${n.label}|${n.sub}|${box.w}|${box.h}|${box.size}|${box.lines}`;
  let f = fitCache.get(key);
  if (!f) { f = textFit(n.label || '', n.sub || '', box, realMeasure, { bold }); f.bold = bold; if (fitCache.size > 3000) fitCache.clear(); fitCache.set(key, f); }
  return f;
}
function drawLabel(n, box, prog, color) {
  if (prog <= 0) return;
  const f = fitFor(n, box);
  // letter budget of the writing animation: each line costs its length + 1 (the break)
  const total = [...f.L, ...f.S].reduce((s, l) => s + l.length + 1, 0);
  let budget = prog >= 1 ? Infinity : Math.floor(prog * total + 0.001);
  ctx.fillStyle = color; ctx.textBaseline = 'middle';
  // centers the whole block by its measured height (or sticks to the top, in notes and zones)
  let y = box.top ? box.y : box.y + (box.h - f.height) / 2;
  const put = (txt, size, bold, alpha, lineH) => {
    ctx.font = `${bold ? 'bold ' : ''}${size}px ${FONT}`; ctx.globalAlpha = alpha * A;
    const shown = txt.slice(0, Math.max(0, budget)); budget -= txt.length + 1;
    const x = box.align === 'left' ? box.x : box.x + (box.w - ctx.measureText(txt).width) / 2;
    if (shown) ctx.fillText(shown, x, y + lineH / 2 + 1);
    y += lineH;
  };
  for (const l of f.L) put(l, f.size, f.bold, 0.92, f.lh);
  y += f.gap;
  for (const l of f.S) put(l, f.subSize, false, 0.82, f.sh);
  ctx.globalAlpha = A;
}


// ---------------- render ----------------
function nodePos(n, now) {
  if (n._tw) {
    const t = clamp((now - n._tw.t0) / n._tw.dur);
    if (t >= 1) n._tw = n._fade = null;
    else { const e = ease(t); return [n._tw.fx + (n.x - n._tw.fx) * e, n._tw.fy + (n.y - n._tw.fy) * e, true]; }
  }
  return [n.x, n.y, !!n._drag];
}
function pathOf(pts, closed = true) {
  const p = new Path2D();
  pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
  if (closed) p.closePath();
  return p;
}

// ---------------- images ----------------
const pictures = new Map();
function pictureFor(src) {
  let img = pictures.get(src);
  if (!img) {
    img = new Image();
    img.onload = img.onerror = () => wake();
    img.src = endpoint('/images/' + src);
    pictures.set(src, img);
  }
  return img;
}
function drawPicture(n, alpha) {
  const img = pictureFor(n.src);
  if (img.complete && img.naturalWidth) {
    const k = Math.min(n.w / img.naturalWidth, n.h / img.naturalHeight), w = img.naturalWidth * k, h = img.naturalHeight * k;
    ctx.imageSmoothingQuality = 'high'; ctx.globalAlpha = A * alpha;
    ctx.drawImage(img, (n.w - w) / 2, (n.h - h) / 2, w, h);
  } else if (img.complete) {
    ctx.globalAlpha = A * .7; ctx.fillStyle = theme.palette.red; ctx.font = `15px ${FONT}`; ctx.textBaseline = 'middle';
    ctx.fillText('image not found', 12, n.h / 2, n.w - 24);
  }
  ctx.globalAlpha = A;
}

// ---------------- mind map ----------------
// Color belongs to the branch: each topic uses its own or its nearest ancestor's.
function branchColor(n) {
  for (let t = n, i = 0; t && i < 99; t = S.nodes.get(t.parent), i++) if (t.color) return t.color;
  return 'graphite';
}
// Organic branch: leaves the parent thick and tapers until it meets the child (or becomes the leaf's underline).
function drawBranch(n, now, P) {
  const parent = S.nodes.get(n.parent), a = P.get(n.parent), b = P.get(n.id);
  if (!a || !b || parent.kind !== 'topic') return;
  const p = ease(n._born ? clamp((now - n._born) / (n._dur * .7)) : 1), level = n.level ?? 2;
  if (p <= 0) return;
  const right = b.x + b.w / 2 >= a.x + a.w / 2;
  const x0 = parent.level === 0 ? a.x + a.w / 2 : right ? a.x + a.w - 1 : a.x + 1;
  const y0 = parent.level > 1 ? a.y + a.h : a.y + a.h / 2;
  const x1 = right ? b.x + 1 : b.x + b.w - 1, y1 = level > 1 ? b.y + b.h : b.y + b.h / 2;
  const [w0, w1] = level === 1 ? [15, 5] : level === 2 ? [5.5, 2.8] : [3.2, 2.4], dx = x1 - x0;
  const C = [[x0, y0], [x0 + dx * .42, y0 + (y1 - y0) * .06], [x1 - dx * .5, y1], [x1, y1]];
  const up = [], down = [], N = 26;
  for (let i = 0; i <= N; i++) {
    const t = i / N * p, u = 1 - t;
    const at = k => u * u * u * C[0][k] + 3 * u * u * t * C[1][k] + 3 * u * t * t * C[2][k] + t * t * t * C[3][k];
    const d = k => u * u * (C[1][k] - C[0][k]) + 2 * u * t * (C[2][k] - C[1][k]) + t * t * (C[3][k] - C[2][k]);
    const tx = d(0), ty = d(1), L = Math.hypot(tx, ty) || 1, r = (w0 + (w1 - w0) * Math.sqrt(t)) / 2;
    up.push([at(0) - ty / L * r, at(1) + tx / L * r]); down.unshift([at(0) + ty / L * r, at(1) - tx / L * r]);
  }
  ctx.globalAlpha = .86 * Math.min(a.alpha, b.alpha); ctx.fillStyle = col(branchColor(n));
  ctx.fill(pathOf([...up, ...down])); ctx.globalAlpha = 1;
}
const isBranch = n => n.kind === 'topic' && n.parent;
// Fold button: sits where the branches start. Folded, it shows how many topics are tucked away.
let brood = new Map(), canFold = false;
function countBrood() {
  brood = new Map();
  for (const n of S.nodes.values()) if (isBranch(n) && !n._dying)
    for (let p = S.nodes.get(n.parent), i = 0; p && i < 99; p = S.nodes.get(p.parent), i++) brood.set(p.id, (brood.get(p.id) || 0) + 1);
}
const FOLD_R = 9;
function foldSpot(n) { // relative to the topic's corner
  if (!canFold || n.kind !== 'topic' || !brood.has(n.id)) return null;
  if (!S.nodes.has(n.parent)) return [n.w / 2, n.h];
  return [parentSide(n) > 0 ? n.w + FOLD_R : -FOLD_R, n.level > 1 ? n.h : n.h / 2];
}
function foldAt(wx, wy) {
  const r = Math.max(FOLD_R + 3, Math.min(20, 9 / cam.z));
  return [...S.nodes.values()].find(n => {
    const at = !n.folded && !n._dying && foldSpot(n);
    return at && Math.hypot(wx - n.x - at[0], wy - n.y - at[1]) <= r;
  }) || null;
}
const toggleFold = n => post('/ops', { ops: [{ op: 'set', id: n.id, props: { collapsed: !n.collapsed } }] });
function drawFold(n, alpha, c) {
  const at = foldSpot(n);
  if (!at || alpha <= 0) return;
  const text = n.collapsed ? String(brood.get(n.id)) : '', half = FOLD_R + Math.max(0, text.length - 2) * 4;
  ctx.globalAlpha = A * alpha; ctx.lineWidth = 1.8; ctx.strokeStyle = c; ctx.fillStyle = n.collapsed ? c : PAPER;
  ctx.beginPath(); ctx.roundRect(at[0] - half, at[1] - FOLD_R, half * 2, FOLD_R * 2, FOLD_R); ctx.fill(); ctx.stroke();
  if (n.collapsed) {
    ctx.font = `bold 11px "Segoe UI",system-ui,sans-serif`; ctx.fillStyle = PAPER; ctx.textBaseline = 'middle';
    ctx.fillText(text, at[0] - ctx.measureText(text).width / 2, at[1] + .5);
  } else { ctx.beginPath(); ctx.moveTo(at[0] - 4, at[1]); ctx.lineTo(at[0] + 4, at[1]); ctx.stroke(); }
  ctx.globalAlpha = A;
}

function drawNode(n, now, P) {
  const s = shapeFor(n);
  const p = n._born ? clamp((now - n._born) / n._dur) : 1;
  const strokeP = clamp(p / 0.78), textP = Math.min(clamp((p - 0.5) / 0.5), n._txt ? clamp((now - n._txt) / 600) : 1);
  const { x, y, moving, alpha } = P.get(n.id);
  A = alpha;
  const topic = n.kind === 'topic', c = col(topic ? branchColor(n) : n.color);
  ctx.save(); ctx.translate(x, y);
  if (moving && n.kind !== 'zone') ctx.translate(-2, -3);
  // paper underneath (hides crossing edges) + shadow while it is being held
  if (s.outline && n.kind !== 'zone') {
    const path = s.path ??= pathOf(s.outline);
    ctx.globalAlpha = A * clamp(strokeP * 3);
    if (moving) { ctx.shadowColor = 'rgba(40,30,10,.22)'; ctx.shadowBlur = 16; ctx.shadowOffsetY = 9; }
    if (n.kind === 'note' && !moving) {
      ctx.shadowColor = 'rgba(20,18,10,.16)'; ctx.shadowBlur = 7; ctx.shadowOffsetY = 4;
    }
    ctx.fillStyle = n.kind === 'note' ? theme.note : PAPER; ctx.fill(path);
    ctx.shadowColor = 'transparent';
    if (n.kind === 'note') {
      ctx.fillStyle = theme.fold;
      ctx.beginPath(); ctx.moveTo(n.w - 20, 0); ctx.lineTo(n.w, 20); ctx.lineTo(n.w - 20, 20); ctx.fill();
    }
    if (topic) { ctx.globalAlpha = A * clamp(textP * 2) * (n.level ? WASH * 1.15 : .94); ctx.fillStyle = c; ctx.fill(path); }
    else if (n.kind === 'image') { ctx.save(); ctx.clip(path); drawPicture(n, textP); ctx.restore(); }
    else if (n.fill && n.fill !== 'none') {
      ctx.save(); ctx.clip(path);
      if (n.fill === 'hatch') drawPolys(s.hatch, textP, c, 1, 0.28, x, y);
      else { ctx.globalAlpha = A * WASH * clamp(textP * 2); ctx.fillStyle = n.fill === 'solid' ? c : col(n.fill); ctx.fill(path); }
      ctx.restore();
    }
    ctx.globalAlpha = A;
  } else if (n.kind === 'zone') {
    const painted = n.fill && n.fill !== 'none' && n.fill !== 'hatch';
    ctx.globalAlpha = A * (painted ? WASH * 0.45 : 0.05) * strokeP; ctx.fillStyle = painted ? col(n.fill === 'solid' ? n.color : n.fill) : c; ctx.fillRect(0, 0, n.w, n.h); ctx.globalAlpha = A;
  }
  if (n.kind === 'line') fillMarks(s.main, strokeP, c);
  if (theme.ghost) drawPolys(s.ghost, strokeP, c, 1, theme.ghost, x, y);
  const tip = drawPolys(s.main, strokeP, c, topic && n.level ? 2.4 : 1.8, 0.88, x, y);
  if (tip) pencilAt(x + tip[0], y + tip[1], now);
  drawLabel(n, (n.kind === 'zone' && zoneTitles.get(n)) || s.text, textP, topic ? (n.level === 0 ? PAPER : col('graphite')) : c);
  if (n.kind === 'class' && textP > 0) {
    ctx.font = `14px ${FONT}`; ctx.fillStyle = c; ctx.textBaseline = 'top';
    n.fields.forEach((f, i) => { if (!/^-{2,}$/.test(f.trim())) { ctx.globalAlpha = A * 0.85 * textP; ctx.fillText(f, 10, 46 + i * 22); } });
    ctx.globalAlpha = A;
  }
  if (topic) drawFold(n, textP, c);
  if (selected === n.id) {
    ctx.setLineDash([6, 5]); ctx.strokeStyle = theme.accent; ctx.lineWidth = 1.2; ctx.globalAlpha = 0.7;
    ctx.strokeRect(-8, -8, n.w + 16, n.h + 16); ctx.setLineDash([]); ctx.globalAlpha = 1;
    if (n.kind === 'image') {
      const r = 6 / cam.z; ctx.fillStyle = PAPER; ctx.lineWidth = 2 / cam.z;
      ctx.beginPath(); ctx.rect(n.w - r, n.h - r, r * 2, r * 2); ctx.fill(); ctx.stroke();
    }
  } else if (dropOn === n.id) {
    ctx.strokeStyle = theme.accent; ctx.lineWidth = 3; ctx.strokeRect(-8, -8, n.w + 16, n.h + 16);
  }
  ctx.restore(); A = 1;
}

// arrowheads: lines and filled areas at `tip`, coming from `from`; `back` = how far the stroke pulls back
function tipMarks(type, tip, from) {
  const a = Math.atan2(tip[1] - from[1], tip[0] - from[0]), dx = Math.cos(a), dy = Math.sin(a);
  const at = (d, side = 0) => [tip[0] - dx * d - dy * side, tip[1] - dy * d + dx * side];
  const circ = (d, r) => ellP(...at(d), r, r, 0, Math.PI * 2, 14);
  const bar = d => [at(d, -9), at(d, 9)];
  const crow = () => [[at(16), at(0, -10)], [at(16), at(0)], [at(16), at(0, 10)]];
  switch (type) {
    case 'arrow': return { lines: [[at(13, -6), tip, at(13, 6)]], fills: [], back: 0 };
    case 'triangle': { const t = [tip, at(17, -10), at(17, 10), tip]; return { lines: [t], fills: [], paper: [t], back: 17 }; }
    case 'diamond': case 'filled-diamond': {
      const d = [tip, at(13, -8), at(26, 0), at(13, 8), tip];
      return { lines: [d], fills: type === 'filled-diamond' ? [d] : [], paper: [d], back: 26 };
    }
    case 'circle': case 'dot': { const c = circ(7, 7); return { lines: [c], fills: type === 'dot' ? [c] : [], paper: [c], back: 14 }; }
    case 'one': return { lines: [bar(10)], fills: [], back: 0 };
    case 'many': return { lines: crow(), fills: [], back: 0 };
    case 'zero-one': return { lines: [bar(10), circ(24, 6)], fills: [], paper: [circ(24, 6)], back: 0 };
    case 'one-many': return { lines: [...crow(), bar(22)], fills: [], back: 0 };
    case 'zero-many': return { lines: [...crow(), circ(28, 6)], fills: [], paper: [circ(28, 6)], back: 0 };
    default: return { lines: [], fills: [], back: 0 };
  }
}
// pulls the stroke ends back so the line does not cut the marker (triangle, diamond, circle)
function trimEnds(pts, back0, back1) {
  const q = pts.map(p => [...p]);
  const pull = (i, j, d) => { const L = Math.hypot(q[j][0] - q[i][0], q[j][1] - q[i][1]); if (!d || L <= d) return;
    q[i] = [q[i][0] + (q[j][0] - q[i][0]) * d / L, q[i][1] + (q[j][1] - q[i][1]) * d / L]; };
  pull(q.length - 1, q.length - 2, back1); pull(0, 1, back0);
  return q;
}
const endOf = e => e.end || (e.arrow === 'end' || e.arrow === 'both' ? 'arrow' : 'none');
const startOf = e => e.start || (e.arrow === 'both' ? 'arrow' : 'none');
function markedLine(r, ideal, start, end, dashed) {
  const m1 = tipMarks(end, ideal.at(-1), ideal.at(-2)), m0 = tipMarks(start, ideal[0], ideal[1]);
  const line = sketch(r, trimEnds(ideal, m0.back, m1.back), false, 0.8);
  const polys = dashed ? dashes(line) : [line];
  for (const m of [m1, m0]) for (const l of m.lines) polys.push(sketch(r, l, false, 0.4));
  return { polys, fills: [...m1.fills, ...m0.fills], paper: [...(m1.paper || []), ...(m0.paper || [])] };
}
// route (around boxes) + free spot for the label, for every arrow in the frame
let cachedRoutes = null;
const zoneTitles = new WeakMap();
function routeEdges(P) {
  if (cachedRoutes) return cachedRoutes;
  const solid = [...P.values()].filter(b => !passive(b.kind)).map(solidOf);
  const taken = [], out = [];
  const index = obstacleIndex(P);
  for (const z of P.values()) if (z.kind === 'zone')
    solid.push({ x: z.x, y: z.y - 2, w: z.w, h: 5 });
  ctx.font = `14px ${FONT}`;
  const nb = neighbors(S.edges.values(), P);
  for (const e of S.edges.values()) {
    const r = edgePath(e, P, index, nb);
    if (r) out.push({ e, pts: r.pts, lbl: null });
  }
  // sequence: a label never sits on a dashed lifeline or on another message's stroke
  const seqAvoid = [...solid, ...lifeBodies(P), ...out.filter(r => r.e.y != null).map(r => wireBox(r.e, r.pts))];
  for (const r of out) if (r.e.label) {
    const w = ctx.measureText(r.e.label).width + 10;
    r.lbl = r.e.y != null ? seqLabel(r.e, r.pts, w, 22, seqAvoid, taken) : placeLabel(r.pts, w, 22, solid, taken);
    taken.push(r.lbl);
  }
  // If an arrow crosses the zone title, look for room on the same line.
  for (const n of S.nodes.values()) if (n.kind === 'zone') {
    zoneTitles.delete(n);
    if (!n.label && !n.sub) continue;
    const pos = P.get(n.id), box = textBox(n), f = fitFor(n, box);
    const width = f.wide;
    for (const fraction of [0, 1, 0.5, 0.25, 0.75]) {
      const x = box.x + Math.max(0, box.w - width) * fraction;
      const area = { x: pos.x + x - 4, y: pos.y + box.y - 2, w: width + 8, h: f.height + 4 };
      if (taken.some(r => overlap(area, r, 2)) || solid.some(r => overlap(area, r)) ||
          out.some(r => pathHits(r.pts, [area]).length)) continue;
      zoneTitles.set(n, { ...box, x });
      break;
    }
  }
  return cachedRoutes = out;
}
// Even while another obstacle moves, many arrows keep the same points.
let edgeInk = new WeakMap();
function edgePolys(e, ideal) {
  const old = edgeInk.get(e);
  if (old && old.seed === e.seed && old.arrow === e.arrow && old.style === e.style && old.end === e.end && old.start === e.start &&
      (old.pts === ideal || (old.pts.length === ideal.length &&
        ideal.every(([x, y], i) => x === old.pts[i][0] && y === old.pts[i][1])))) return old.polys;
  const m = markedLine(rng(e.seed), ideal, startOf(e), endOf(e), e.style === 'dashed');
  const polys = Object.assign(measure(m.polys), { fills: m.fills, paper: m.paper });
  edgeInk.set(e, { seed: e.seed, arrow: e.arrow, style: e.style, end: e.end, start: e.start, pts: ideal, polys });
  return polys;
}
function drawEdge({ e, pts: ideal, lbl }, now, P) {
  const polys = edgePolys(e, ideal);
  const p = e._born ? clamp((now - e._born) / e._dur) : 1;
  A = e._dying ? 1 - clamp((now - e._dying) / 420) : Math.min(P.get(e.from).alpha, P.get(e.to).alpha);
  const c = col(e.color);
  fillMarks(polys, p, c);
  const tip = drawPolys(polys, clamp(p / 0.8), c, 1.6, 0.85);
  if (tip) pencilAt(tip[0], tip[1], now);
  if (lbl && p > 0.6) {
    ctx.font = `14px ${FONT}`;
    const shown = e.label.slice(0, Math.ceil(e.label.length * clamp((p - 0.6) / 0.4)));
    ctx.globalAlpha = A * 0.88; ctx.fillStyle = PAPER; ctx.fillRect(lbl.x, lbl.y, lbl.w, lbl.h);
    ctx.globalAlpha = A * 0.9; ctx.fillStyle = c; ctx.textBaseline = 'top'; ctx.fillText(shown, lbl.x + 5, lbl.y + 2);
  }
  ctx.globalAlpha = 1; A = 1;
}

// hollow markers cover what runs beneath; solid ones get ink
function fillMarks(polys, p, c) {
  if (p < 0.75 || !(polys.paper?.length || polys.fills?.length)) return;
  const a = A * clamp((p - 0.75) / 0.25);
  for (const q of polys.paper || []) { ctx.globalAlpha = a; ctx.fillStyle = PAPER; ctx.fill(pathOf(q)); }
  for (const q of polys.fills || []) { ctx.globalAlpha = a * 0.85; ctx.fillStyle = c; ctx.fill(pathOf(q)); }
  ctx.globalAlpha = A;
}
function pencilAt(x, y, now) { pencil = { x, y, t: now }; }
function drawPencil(now) {
  const age = now - pencil.t; if (age > 700) return;
  const [sx, sy] = toScreen(pencil.x, pencil.y);
  ctx.save(); ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.globalAlpha = clamp(1 - (age - 250) / 450);
  ctx.translate(sx, sy);
  if (theme.halo || theme.id === 'rain2049') {
    ctx.strokeStyle = ctx.fillStyle = theme.accent;
    ctx.lineWidth = 1.5;
    ctx.shadowColor = theme.accent; ctx.shadowBlur = 7;
    ctx.beginPath(); ctx.arc(0, 0, 3, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, 10, 0, Math.PI * 2); ctx.stroke();
    for (let i = 0; i < 4; i++) {
      ctx.fillRect(7, -1, 8, 2); ctx.rotate(Math.PI / 2);
    }
    ctx.restore(); return;
  }
  ctx.rotate(-0.85);
  if (theme.id === 'chalk' || theme.id === 'whiteboard') {
    const chalk = theme.id === 'chalk';
    ctx.fillStyle = chalk ? '#fbf8e8' : '#253953';
    ctx.beginPath(); ctx.roundRect(0, -5, chalk ? 64 : 120, 10, 3); ctx.fill();
    ctx.fillStyle = chalk ? '#c6ccbc' : '#e0e5ea';
    ctx.beginPath(); ctx.roundRect(10, chalk ? 1 : -8, chalk ? 54 : 92, chalk ? 4 : 16, 3); ctx.fill();
    ctx.restore(); return;
  }
  ctx.shadowColor = 'rgba(0,0,0,.18)'; ctx.shadowBlur = 8; ctx.shadowOffsetX = 4; ctx.shadowOffsetY = 6;
  ctx.fillStyle = theme.id === 'notebook' ? '#2b58a9' : theme.mark; ctx.fillRect(22, -7, 92, 14);
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = '#241d1722'; ctx.fillRect(22, 2, 92, 5);
  ctx.fillStyle = '#e8cfa0'; ctx.beginPath(); ctx.moveTo(8, -2.6); ctx.lineTo(22, -7); ctx.lineTo(22, 7); ctx.lineTo(8, 2.6); ctx.fill();
  ctx.fillStyle = '#2a2a2e'; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(8, -2.6); ctx.lineTo(8, 2.6); ctx.fill();
  ctx.fillStyle = '#a9a9b0'; ctx.fillRect(114, -7, 12, 14);
  ctx.fillStyle = '#e88f9a'; ctx.beginPath(); ctx.roundRect(126, -7, 13, 14, [0, 4, 4, 0]); ctx.fill();
  ctx.restore();
}

// ---------------- directing ----------------
function drawSpot(now, P, routes, nodes) {
  if (!spot) return;
  const a = spot.off ? 1 - clamp((now - spot.t0) / 400) : clamp((now - spot.t0) / 400);
  if (spot.off && a <= 0) { spot = null; return; }
  // washes paper over everything and redraws only what is in focus
  ctx.save(); ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.globalAlpha = 0.8 * ease(a); ctx.fillStyle = PAPER; ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.07 * ease(a); ctx.fillStyle = '#2a2418'; ctx.fillRect(0, 0, W, H);
  ctx.restore();
  for (const n of nodes) if (n.kind === 'zone' && spot.ids.has(n.id)) drawNode(n, now, P);
  for (const n of nodes) if (isBranch(n) && spot.ids.has(n.id) && spot.ids.has(n.parent)) drawBranch(n, now, P);
  for (const r of routes) if (spot.ids.has(r.e.from) && spot.ids.has(r.e.to)) drawEdge(r, now, P);
  for (const n of nodes) if (n.kind !== 'zone' && spot.ids.has(n.id)) drawNode(n, now, P);
}
function along(pts, f) { // point at a fraction f of the polyline length (+ the stretch covered)
  const seg = []; let L = 0;
  for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(d); L += d; }
  let want = L * f; const done = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    if (want <= seg[i - 1]) {
      const k = seg[i - 1] ? want / seg[i - 1] : 0;
      const p = [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * k, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * k];
      done.push(p); return { p, done };
    }
    want -= seg[i - 1]; done.push(pts[i]);
  }
  return { p: pts[pts.length - 1], done };
}
function pulse(b, age, c) {
  if (!b || age < 0 || age > 700) return;
  const k = age / 700, g = 6 + k * 18;
  ctx.globalAlpha = 0.55 * (1 - k); ctx.strokeStyle = c; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.roundRect(b.x - g, b.y - g, b.w + g * 2, (b.kind === 'lifeline' ? b.head || 50 : b.h) + g * 2, 12); ctx.stroke();
}
function drawTraces(now, P, routes) {
  if (!traces.length) return;
  const byId = new Map(routes.map(r => [r.e.id, r]));
  for (let i = traces.length - 1; i >= 0; i--) {
    const tr = traces[i], c = col(tr.color);
    if (now > tr.end + 1400) { traces.splice(i, 1); continue; }
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    pulse(P.get(tr.hops[0].from), now - tr.t0, c);
    for (const h of tr.hops) {
      if (now < h.t0) break;
      const r = byId.get(h.edge); if (!r) continue;
      const pts = r.e.from === h.from ? r.pts : [...r.pts].reverse();
      const f = clamp((now - h.t0) / h.dur);
      const { p, done } = along(pts, ease(f));
      // glowing trail that fades slowly once the trip ends
      const fade = now > tr.end ? 1 - clamp((now - tr.end) / 1400) : 1;
      ctx.globalAlpha = 0.42 * fade; ctx.strokeStyle = c; ctx.lineWidth = 6;
      ctx.beginPath(); done.forEach(([x, y], k) => k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.stroke();
      if (f < 1) { // the ball
        ctx.globalAlpha = 0.25; ctx.fillStyle = c; ctx.beginPath(); ctx.arc(p[0], p[1], 13, 0, 7); ctx.fill();
        ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(p[0], p[1], 6.5, 0, 7); ctx.fill();
        ctx.fillStyle = '#fff8e8'; ctx.beginPath(); ctx.arc(p[0] - 2, p[1] - 2, 2, 0, 7); ctx.fill();
      } else pulse(P.get(h.to), now - h.t0 - h.dur, c);
    }
    ctx.restore();
  }
}

function drawMarks(now, P) {
  for (let i = marks.length - 1; i >= 0; i--) {
    const m = marks[i], b = P.get(m.id), age = now - m.t;
    if (!b || age > 3200) { marks.splice(i, 1); continue; }
    const r = rng(m.seed);
    const poly = measure([sketch(r, ellP(b.x + b.w / 2, b.y + b.h / 2, b.w / 2 + 22, b.h / 2 + 20, -0.6, Math.PI * 2 + 0.1, 48), false, 1.6)]);
    A = age > 2400 ? 1 - (age - 2400) / 800 : 1;
    const tip = drawPolys(poly, clamp(age / 550), col(m.color), 2.6, 0.75);
    if (tip) pencilAt(tip[0], tip[1], now);
    A = 1;
  }
}

let grain;
// Fixed backdrop in CSS pixels, generated once per screen size, also used for the PNG.
function nightCity() {
  const sky = document.createElement('canvas'), random = rng(2049);
  sky.width = W; sky.height = H;
  const g = sky.getContext('2d');
  g.fillStyle = PAPER; g.fillRect(0, 0, W, H);
  for (const [x, y, color] of [[0, .73, '#125069'], [.93, .85, '#994117'], [.65, 0, '#381b32']]) {
    const fog = g.createRadialGradient(W*x, H*y, 0, W*x, H*y, Math.min(W*.58, H*.85));
    fog.addColorStop(0, color); fog.addColorStop(1, color + '00');
    g.fillStyle = fog; g.fillRect(0, 0, W, H);
  }
  for (const depth of [.32, .62, .94]) {
    for (let x = 0; x < W;) {
      const w = 12 + Math.floor(random() * 48);
      const h = H * (.035 + random() * .19 * (1.3 - depth) * (.45 + Math.abs(2*x/W - 1)));
      const top = Math.floor(H - h);
      g.globalAlpha = depth; g.fillStyle = '#090d16';
      g.fillRect(x, top, w, h + 1);
      g.fillRect(x + 4, top - 6, w / 2, 6);
      if (random() < .35) g.fillRect(x + 6, top - 22, 1, 22);
      g.fillStyle = random() < .5 ? '#ff9751' : '#65deff';
      g.globalAlpha = depth * .48;
      for (let j = top + 5; j < H; j += 6) {
        if (random() < .25) g.fillRect(x + 4, j, random() * (w - 6), 1);
      }
      x += w + Math.floor(random() * 5);
    }
  }
  g.globalAlpha = .075; g.strokeStyle = '#bcdfff'; g.beginPath();
  for (let i = 0; i < W * H / 1350; i++) {
    const x = random() * W, y = random() * H, length = 4 + random() * 24;
    g.moveTo(x, y); g.lineTo(x - length * .22, y + length);
  }
  g.stroke();
  return ctx.createPattern(sky, 'no-repeat');
}
function makeGrain() {
  if (theme.id === 'rain2049') { grain = nightCity(); return; }
  if (theme.halo) {
    const x = W / 2, y = H / 2;
    grain = ctx.createRadialGradient(x, y, 0, x, y, Math.hypot(x, y));
    grain.addColorStop(0, theme.halo);
    grain.addColorStop(1, PAPER);
    return;
  }
  if (theme.id === 'blueprint' || theme.id === 'whiteboard') { grain = PAPER; return; }
  const g = document.createElement('canvas'), size = 384, random = rng(7429);
  g.width = g.height = size;
  const gx = g.getContext('2d');
  gx.fillStyle = PAPER; gx.fillRect(0, 0, size, size);
  const chalk = theme.id === 'chalk';
  gx.fillStyle = chalk ? '#ecf7df' : '#694e2a';
  for (let i = 0; i < (chalk ? 15000 : 5400); i++) {
    gx.globalAlpha = random() * (chalk ? .067 : .035);
    gx.fillRect(random() * size, random() * size, 1.4, 1.4);
  }
  if (chalk) {
    for (let i = 0; i < 850; i++) {
      gx.globalAlpha = random() * .018;
      gx.fillRect(random() * (size + 100) - 100, random() * size, random() * 100, 1);
    }
  }
  grain = ctx.createPattern(g, 'repeat');
}

const toScreen = (x, y) => [(x - cam.x) * cam.z, (y - cam.y) * cam.z];
const toWorld = (sx, sy) => [sx / cam.z + cam.x, sy / cam.z + cam.y];

// Schedules one frame at a time. Queue pauses may sleep until the next command.
let pendingFrame = false, wakeTimer;
function wake() {
  if (pendingFrame) return;
  clearTimeout(wakeTimer);
  pendingFrame = true;
  requestAnimationFrame(frame);
}
function animating(item, now) {
  return item._tw || item._dying || (item._born && now < item._born + item._dur) ||
    (item._txt && now < item._txt + 600);
}
let grid;
function drawGrid() {
  if (!theme.grid || cam.z <= 0.35) return;
  if (!grid || grid.x !== cam.x || grid.y !== cam.y || grid.z !== cam.z) {
    const xs = [], ys = [];
    const step = theme.id === 'notebook' ? 32 : 40, [x0, y0] = toWorld(0, 0), [x1, y1] = toWorld(W, H);
    for (let x = Math.floor(x0 / step) * step; x < x1; x += step) xs.push((x - cam.x) * cam.z - 1);
    for (let y = Math.floor(y0 / step) * step; y < y1; y += step) ys.push((y - cam.y) * cam.z - 1);
    grid = { ...cam, xs, ys };
  }
  ctx.fillStyle = theme.grid;
  if (theme.id === 'paper') {
    for (const x of grid.xs) for (const y of grid.ys) ctx.fillRect(x, y, 2, 2);
  } else if (theme.id === 'orbital') {
    for (const x of grid.xs) for (const y of grid.ys) {
      ctx.fillRect(x - 2, y, 5, 1);
      ctx.fillRect(x, y - 2, 1, 5);
    }
  } else {
    for (const y of grid.ys) ctx.fillRect(0, y, W, 1);
    if (theme.id !== 'notebook') {
      for (const x of grid.xs) ctx.fillRect(x, 0, 1, H);
    } else {
      ctx.fillStyle = '#cb505550';
      ctx.fillRect(72, 0, 1.5, H);
      ctx.fillRect(76, 0, 1, H);
    }
  }
}
function frame(now) {
  pump(now);
  if (camTw) {
    const t = clamp((now - camTw.t0) / camTw.dur), e = ease(t);
    cam = { x: camTw.f.x + (camTw.to.x - camTw.f.x) * e, y: camTw.f.y + (camTw.to.y - camTw.f.y) * e, z: camTw.f.z + (camTw.to.z - camTw.f.z) * e };
    if (t >= 1) camTw = null;
  }
  // clears deleted items
  for (const [id, n] of S.nodes) if (n._dying && now - n._dying > 430) { S.nodes.delete(id); cachedRoutes = null; if (selected === id) selected = null; }
  for (const [id, e] of S.edges) if (e._dying && now - e._dying > 430) { S.edges.delete(id); cachedRoutes = null; }

  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.fillStyle = grain; ctx.fillRect(0, 0, W, H);
  drawGrid();
  ctx.setTransform(DPR * cam.z, 0, 0, DPR * cam.z, -cam.x * cam.z * DPR, -cam.y * cam.z * DPR);

  const P = new Map();
  for (const n of S.nodes.values()) {
    if (n._tw) cachedRoutes = null; // includes the final frame, when nodePos ends the movement
    const [x, y, moving] = nodePos(n, now);
    if (n.folded && !n._tw) continue; // tucked into a folded branch
    const shown = n._fade ? clamp((now - n._tw.t0) / n._tw.dur) : 1;
    P.set(n.id, { id: n.id, kind: n.kind, head: n.head, x, y, w: n.w, h: n.h + foot(n), moving, alpha: n._dying ? 1 - clamp((now - n._dying) / 420) : n.folded ? 1 - shown : shown });
  }
  countBrood();
  const nodes = [...S.nodes.values()].filter(n => P.has(n.id));
  const routes = routeEdges(P);
  // lifelines stay behind messages: the label background covers the dashes
  const under = n => n.kind === 'zone' || (n.kind === 'lifeline' && !P.get(n.id).moving);
  for (const n of nodes) if (under(n)) drawNode(n, now, P);
  for (const n of nodes) if (isBranch(n)) drawBranch(n, now, P);
  for (const r of routes) drawEdge(r, now, P);
  for (const n of nodes) if (!under(n) && !P.get(n.id).moving) drawNode(n, now, P);
  for (const n of nodes) if (n.kind !== 'zone' && P.get(n.id).moving) drawNode(n, now, P);
  drawSpot(now, P, routes, nodes);
  drawTraces(now, P, routes);
  drawMarks(now, P);
  drawInk();
  drawPencil(now);
  placeOverlays(P);
  details.frame(S.nodes, P, selected, cam, spot);
  document.getElementById('empty').style.opacity = S.nodes.size ? 0 : 1;
  pendingFrame = false;
  if (camTw || marks.length || traces.length || (spot && (spot.off || now < spot.t0 + 400)) ||
      now - pencil.t <= 700 || nodes.some(n => animating(n, now)) ||
      routes.some(r => animating(r.e, now))) wake();
  else if (queue.length) {
    const delay = busyUntil - performance.now();
    if (delay > 20) wakeTimer = setTimeout(wake, delay - 10);
    else wake();
  }
}

// ---------------- operation queue (the "live" part) ----------------
const queue = []; let busyUntil = 0;
function pump(now) {
  while (queue.length && now >= busyUntil) {
    const op = queue.shift();
    const sp = queue.length > 14 ? 0.25 : queue.length > 6 ? 0.5 : 1;
    busyUntil = now + exec(op, now, sp);
  }
}
// Switching tabs does not wait for the animation: apply what is left in the queue and go to the requested view.
let wanted = null;
function catchUp() {
  const now = performance.now();
  while (queue.length) exec(queue.shift(), now, 0.25);
  busyUntil = 0;
}
function goView(v) {
  catchUp();
  wanted = v;
  post('/run', `view ${v}`, false);
  wake();
}
const perimeter = n => 2 * (n.w + n.h);
function exec(op, now, sp) {
  if (op.title != null) showTitle(op.title);
  if (['scene', 'add', 'link', 'set'].includes(op.op)) cachedRoutes = null;
  if (op.op === 'clear' || op.op === 'del' || (op.op === 'add' && (op.node.detail || S.nodes.has(op.node.id))) ||
      (op.op === 'set' && ('detail' in op.props || 'label' in op.props))) details.invalidate();
  const mine = !!op.origin?.startsWith(ORIGIN); // gesture from this screen: the camera stays where the person left it
  switch (op.op) {
    case 'views':
      details.prune(op.views);
      renderViews(op.view, op.views, op.empty || [], goView, tabOptions(op));
      return 0;
    case 'scene': {
      const restore = details.transition(op, activeView, cam, selected);
      const immediate = op.instant || !!op.via || !!restore;
      if (activeView != null) cams.set(activeView, { cam: { ...(camTw ? camTw.to : cam) }, ids: new Set([...S.nodes.values()].filter(n => !n._dying).map(n => n.id)) });
      if (op.view != null) activeView = op.view;
      drag = pan = selected = camTw = sizing = dropOn = ink = chain = null; closeEditor();
      cv.className = '';
      S.nodes.clear(); S.edges.clear(); marks.length = 0; traces.length = 0; spot = null;
      for (const n of Object.values(op.scene.nodes)) {
        if (n.kind === 'line' && !validPoints(n.pts)) continue; // old scenes with incomplete lines
        S.nodes.set(n.id, { ...n, _born: immediate ? 0 : now, _dur: 500 });
      }
      for (const e of Object.values(op.scene.edges)) S.edges.set(e.id, { ...e, _born: immediate ? 0 : now, _dur: 500 });
      caption(op.scene.caption || '', true);
      tips = (op.scene.tips || []).slice(); renderTips(-1);
      if (op.views) renderViews(op.view, op.views, op.empty || [], goView, tabOptions(op));
      if (restore) {
        cam = restore.cam;
        if (S.nodes.has(restore.selected)) selected = restore.selected;
      } else if (op.instant || op.switched) {
        const saved = cams.get(activeView);
        if (saved && keepsCamera(saved)) cam = { ...saved.cam }; else fit(false);
      }
      return immediate ? 0 : 450;
    }
    case 'add': {
      const n = { ...op.node, _born: now, _dur: clamp((320 + perimeter(n0(op.node)) * 1.1) * sp, 200, 1600) };
      if (n.kind === 'zone') n._dur = clamp(700 * sp, 200, 900);
      S.nodes.get(n.id) && S.nodes.delete(n.id);
      S.nodes.set(n.id, n);
      if (mine) { n._dur = 1; if (!ink?.live) ink = null; } else ensureVisible(n);
      if (n.id === chain) { chain = null; selected = n.id; editTopic(null, n); }
      return n._dur * 0.92;
    }
    case 'link': {
      const a = S.nodes.get(op.edge.from), b = S.nodes.get(op.edge.to);
      const len = a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 200;
      const e = { ...op.edge, _born: now, _dur: clamp((260 + len * 0.75) * sp, 180, 950) };
      S.edges.set(e.id, e); return e._dur * 0.9;
    }
    case 'set': {
      const t = S.nodes.get(op.id) || S.edges.get(op.id); if (!t) return 0;
      const pr = op.props;
      if (op.layout) {
        // Every layout move lands in the same frame, followed by a single fit.
        Object.assign(t, pr);
        t._tw = null;
        return 0;
      }
      if (S.nodes.has(op.id) && ((pr.x != null && pr.x !== t.x) || (pr.y != null && pr.y !== t.y))) {
        const [cx, cy] = nodePos(t, now); t._tw = { fx: cx, fy: cy, t0: now, dur: 520 * Math.max(sp, 0.5) };
      }
      if ('folded' in pr && !!pr.folded !== !!t.folded) { t._fade = !!t._tw; if (pr.folded && selected === op.id) selected = null; }
      if (pr.label != null && pr.label !== t.label) t._txt = now;
      Object.assign(t, pr);
      if (S.nodes.has(op.id) && !mine && !t.folded) ensureVisible(t);
      return op.origin || op.autoHeight || op.mind ? 0 : 420 * sp;
    }
    case 'del': for (const id of op.ids) { const t = S.nodes.get(id) || S.edges.get(id); if (t) t._dying = now; } return 380 * sp;
    case 'clear':
      for (const t of [...S.nodes.values(), ...S.edges.values()]) t._dying = now;
      tips = []; renderTips(-1); marks.length = 0; traces.length = 0; spot = null;
      drag = selected = null; cv.className = '';
      caption('', true); return 480;
    case 'say': caption(op.text); return Math.max(250, (op.text || '').length * 14 + 60); // waits for the caption to be written
    case 'tip': { const had = tips.length; tips.push({ text: op.text, color: op.color }); renderTips(tips.length - 1); if (!had) fit(true); return 700 * sp; }
    case 'untip': if (op.all) tips = []; else tips.splice(op.index, 1); renderTips(-1); if (!tips.length) fit(true); return 200;
    case 'focus': if (S.nodes.has(op.id)) marks.push({ id: op.id, t: now, color: op.color, seed: (Math.random() * 1e9) | 0 }); return 550 * sp;
    case 'pause': return op.ms;
    case 'fit': fit(true); return 650;
    case 'zoom': {
      // A lifeline spans the whole diagram: framing all of it would push the camera away.
      // For lifelines, focus means the header and the first messages right below it.
      const focusBox = n => n.kind === 'lifeline'
        ? { kind: 'box', x: n.x - 40, y: n.y, w: n.w + 80, h: Math.min(n.h, (n.head || 56) + 240) } : n;
      // Arrow: frame its stretch. A sequence message sits at height y, between its two lifelines.
      const edgeBox = e => {
        const a = S.nodes.get(e.from), b = S.nodes.get(e.to);
        if (!a || !b) return null;
        if (e.y == null) return [a, b].map(focusBox);
        const xa = a.x + a.w / 2, xb = b.x + b.w / 2, x0 = Math.min(xa, xb), x1 = Math.max(xa, xb);
        return [{ kind: 'box', x: x0 - 60, y: e.y - 70, w: Math.max(x1 - x0, 140) + 120, h: e.from === e.to ? 170 : 120 }];
      };
      const list = op.box ? [{ kind: 'box', ...op.box }] : op.ids.flatMap(id => S.nodes.has(id) ? [focusBox(S.nodes.get(id))] : S.edges.has(id) ? edgeBox(S.edges.get(id)) || [] : []);
      if (list.length) fitTo(list, true, op.box ? 2.4 : 1.7, op.box ? 0 : 120);
      return 750;
    }
    case 'spotlight':
      if (!op.ids.length) { if (spot && !spot.off) spot = { ...spot, off: true, t0: now }; return 350; }
      spot = { ids: new Set(op.ids), t0: spot && !spot.off ? now - 400 : now, off: false };
      return 450;
    case 'trace': {
      let t = now; const sp = Math.max(0.2, op.speed || 1);
      const hops = op.hops.map(h => {
        const a = S.nodes.get(h.from), b = S.nodes.get(h.to);
        const d = a && b ? Math.hypot(a.x + a.w / 2 - b.x - b.w / 2, a.y + a.h / 2 - b.y - b.h / 2) : 300;
        const dur = clamp(450 + d * 0.9, 600, 1500) / sp;
        const hop = { ...h, t0: t, dur }; t += dur + 260 / sp; return hop;
      });
      traces.push({ hops, color: op.color, t0: now, end: t });
      return t - now;
    }
    case 'ack':
      fetch(endpoint('/ack') + '?token=' + encodeURIComponent(op.token), { method: 'POST' }).catch(() => {});
      return 0;
  }
  return 0;
}
const n0 = n => ({ w: n.w, h: n.h });

function bounds(list) {
  if (!list.length) return null;
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const n of list) {
    b.x0 = Math.min(b.x0, n.x); b.y0 = Math.min(b.y0, n.y);
    b.x1 = Math.max(b.x1, n.x + n.w); b.y1 = Math.max(b.y1, n.y + boxOf(n).h);
    if (n.kind === 'line' && (n.label || n.sub)) {
      const box = textBox(n), f = fitFor(n, box);
      b.x1 = Math.max(b.x1, n.x + box.x + f.wide);
      b.y0 = Math.min(b.y0, n.y + box.y + (box.h - f.height) / 2);
      b.y1 = Math.max(b.y1, n.y + box.y + (box.h + f.height) / 2);
    }
  }
  return b;
}
// Where the camera was left in each view and which shapes it had, so coming back to a tab
// (by a click or by the agent) keeps its zoom and position. Lives as long as the page.
// Falls back to fitting when a shape drawn while away is out of sight, or nothing shows anymore.
const cams = new Map();
function keepsCamera({ cam: c, ids }) {
  const x1 = c.x + W / c.z, y1 = c.y + H / c.z;
  const live = [...S.nodes.values()].filter(n => !n._dying && !n.folded);
  const box = n => bounds([n]);
  const inside = b => b.x0 >= c.x && b.x1 <= x1 && b.y0 >= c.y && b.y1 <= y1;
  const touches = b => b.x1 > c.x && b.x0 < x1 && b.y1 > c.y && b.y0 < y1;
  if (live.some(n => !ids.has(n.id) && !inside(box(n)))) return false;
  return live.some(n => touches(box(n)));
}
function fit(animate) { fitTo([...S.nodes.values()].filter(n => !n._dying && !n.folded), animate); }
function fitTo(list, animate, maxZ = 1.3, pad = 0) {
  const b = bounds(list);
  if (!b) return;
  wake();
  const AW = W - (tips.length && !tipsCollapsed && W > 850 ? 360 : 0);
  const z = clamp(Math.min(AW / (b.x1 - b.x0 + 180 + pad), (H - 120) / (b.y1 - b.y0 + 200 + pad)), 0.002, maxZ); // fitting always shows everything, even beyond the wheel's limit
  const to = { z, x: (b.x0 + b.x1) / 2 - AW / 2 / z, y: (b.y0 + b.y1) / 2 - (H + 10) / 2 / z };
  if (animate) camTw = { f: { ...cam }, to, t0: performance.now(), dur: 650 }; else cam = to;
}
function ensureVisible(n) {
  const b = n.kind === 'line' && bounds([n]);
  const [sx, sy] = toScreen(n.x, b ? b.y0 : n.y), [ex, ey] = toScreen(b ? b.x1 : n.x + n.w, b ? b.y1 : n.y + n.h);
  if (sx < 20 || sy < 60 || ex > W - 20 || ey > H - 90) fit(true);
}

let tips = [], tipsCollapsed = innerWidth <= 850;
function updateTipsPanel() {
  document.getElementById('tips').classList.toggle('collapsed', tipsCollapsed);
  document.getElementById('tipsToggle').setAttribute('aria-expanded', String(!tipsCollapsed));
  document.getElementById('tipCount').textContent = tips.length;
}
document.getElementById('tipsToggle').onclick = () => {
  tipsCollapsed = !tipsCollapsed;
  updateTipsPanel();
  fit(true);
};
function renderTips(fresh) {
  const box = document.getElementById('tips'), ol = document.getElementById('tiplist');
  box.classList.toggle('show', tips.length > 0);
  updateTipsPanel();
  ol.innerHTML = '';
  tips.forEach((t, i) => {
    const li = document.createElement('li');
    li.textContent = t.text;
    li.style.setProperty('--c', col(t.color));
    if (i === fresh) { li.className = 'new'; setTimeout(() => li.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 50); }
    ol.appendChild(li);
  });
}

let capTimer = null;
function caption(text, instant) {
  const el = document.getElementById('caption');
  clearInterval(capTimer);
  if (!text) { el.classList.remove('show'); return; }
  el.classList.add('show');
  if (instant) { el.textContent = text; return; }
  let i = 0; el.textContent = '';
  capTimer = setInterval(() => { i += 2; el.textContent = text.slice(0, i); if (i >= text.length) clearInterval(capTimer); }, 28);
}

// ---------------- the user's hand ----------------
// guard: an edit only counts in the view on screen. Switching views is not an edit and skips the check.
async function post(url, data, guard = true, view = activeView) {
  if (activeView === null) return;
  try {
    const response = await fetch(endpoint(url) + (guard ? '?view=' + encodeURIComponent(view) : ''), {
      method: 'POST', body: typeof data === 'string' ? data : JSON.stringify(data),
    });
    const result = await response.json();
    if (!result.ok) throw new Error(result.error || result.errors.join('\n'));
  } catch (err) {
    alert('Edit not saved. ' + err.message);
    if (data.origin?.startsWith(ORIGIN)) location.reload();
  }
}
function segDist(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, t = clamp(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1));
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}
function hit(wx, wy) {
  const ns = [...S.nodes.values()].filter(n => !n._dying && !n.folded).reverse();
  for (const n of ns) if (n.kind !== 'zone' && wx >= n.x - 6 && wx <= n.x + n.w + 6 && wy >= n.y - 6 && wy <= n.y + n.h + (n.kind === 'actor' ? 30 : 6)) {
    // lifeline: can only be grabbed by its header or right on the dashed line
    if (n.kind === 'lifeline' && wy > n.y + (n.head || 50) + 4 && Math.abs(wx - (n.x + n.w / 2)) > 8) continue;
    if (n.kind === 'line' && !n.pts.some((q, i) => i && segDist(wx - n.x, wy - n.y, n.pts[i - 1], q) < Math.max(9, 7 / cam.z))) continue;
    return n;
  }
  for (const n of ns) if (n.kind === 'zone' && wx >= n.x - 8 && wx <= n.x + n.w + 8 && wy >= n.y - 8 && wy <= n.y + n.h + 8 &&
    (wy <= n.y + 40 || wx <= n.x + 12 || wx >= n.x + n.w - 12 || wy >= n.y + n.h - 12)) return n;
  return null;
}
let drag = null, pan = null, sizing = null, ink = null, dropOn = null, pen = false;

// ---- tabs and tools that depend on the server ----
function tabOptions(op) {
  const tools = op.tools === true;
  canFold = op.fold === true;
  for (const id of ['addImage', 'addMind', 'pen']) document.getElementById(id).hidden = !tools;
  return { hidden: op.hidden || [], tools, run: script => post('/run', script, false) };
}

// ---- pencil: freehand anywhere on the board ----
function setPen(on) {
  pen = on;
  document.body.classList.toggle('penOn', on);
  document.getElementById('pen').setAttribute('aria-pressed', String(on));
  if (on) selected = null;
  wake();
}
function drawInk() {
  if (!ink || ink.length < 2) return;
  ctx.globalAlpha = .88; ctx.strokeStyle = col('graphite'); ctx.lineWidth = 1.8 * theme.width; ctx.lineCap = ctx.lineJoin = 'round';
  ctx.stroke(pathOf(ink, false)); ctx.globalAlpha = 1;
}
// Ramer-Douglas-Peucker: keeps only the points that matter to the stroke.
function simplify(pts, tolerance) {
  const keep = new Set([0, pts.length - 1]), todo = [[0, pts.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop(); let far = 0, at = -1;
    for (let i = a + 1; i < b; i++) { const d = segDist(...pts[i], pts[a], pts[b]); if (d > far) { far = d; at = i; } }
    if (far > tolerance) { keep.add(at); todo.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep.has(i));
}
function finishInk() {
  const pts = simplify(ink, .7 / cam.z), xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const x = Math.floor(Math.min(...xs)), y = Math.floor(Math.min(...ys)), w = Math.ceil(Math.max(...xs) - x), h = Math.ceil(Math.max(...ys) - y);
  if (Math.max(w, h) * cam.z < 4) { ink = null; return; }
  const round = v => Math.round(v * 10) / 10;
  ink = pts;
  post('/ops', { origin: ORIGIN + '+', ops: [{ op: 'add', node: { kind: 'line', label: '', x, y, w: Math.max(1, w), h: Math.max(1, h), pts: pts.map(([a, b]) => [round(a - x), round(b - y)]) } }] });
}

// Slides the area to the right until it covers no shape.
function dodge(area) {
  const solid = [...S.nodes.values()].filter(n => !passive(n.kind) && !n._dying && !n.folded).map(boxOf);
  for (let i = 0; i < 200; i++) { const hit = solid.find(b => overlap(area, b, 40)); if (!hit) break; area.x = hit.x + hit.w + 60; }
  return area;
}

// ---- images: button, drop on the board or paste ----
async function addImages(files, at) {
  files = [...files].filter(f => f.type.startsWith('image/'));
  if (!files.length || document.getElementById('addImage').hidden) return;
  const view = activeView, items = [];
  try {
    for (const f of files) {
      const response = await fetch(endpoint('/images'), { method: 'POST', body: f }), out = await response.json();
      if (!out.ok) throw new Error(`${f.name}: ${out.error}`);
      // The browser already honors the photo's rotation; the file header does not.
      const img = pictureFor(out.src); await img.decode();
      const k = Math.min(1, 420 / img.naturalWidth, 420 / img.naturalHeight), stem = f.name.replace(/\.[^.]+$/, '');
      items.push({ kind: 'image', src: out.src, label: /^image$/i.test(stem) ? '' : stem, w: Math.round(img.naturalWidth * k) || 1, h: Math.round(img.naturalHeight * k) || 1 });
    }
  } catch (err) { return alert('Image not added. ' + err.message); }
  // Several screens come in as rows, in the chosen order, with room for arrows.
  const cols = items.length <= 5 ? items.length : Math.ceil(Math.sqrt(items.length * 1.6)), gap = 80, rows = [];
  for (let i = 0; i < items.length; i += cols) rows.push(items.slice(i, i + cols));
  const wide = row => row.reduce((s, n) => s + n.w + gap, -gap), tall = row => Math.max(...row.map(n => n.h));
  const w = Math.max(...rows.map(wide)), h = rows.reduce((s, r) => s + tall(r) + gap + 10, -gap - 10);
  const [cx, cy] = at || toWorld(W / 2, H / 2), area = { x: cx - w / 2, y: cy - h / 2, w, h };
  // A single dropped image stays where it was dropped. A group avoids what is already there.
  if (!at || items.length > 1) dodge(area);
  let y = area.y;
  for (const row of rows) {
    let x = area.x;
    for (const n of row) { n.x = Math.round(x); n.y = Math.round(y); x += n.w + gap; }
    y += tall(row) + gap + 10;
  }
  post('/ops', { ops: items.map(node => ({ op: 'add', node })) }, true, view);
}

// ---- mind map: type right on the drawing ----
const field = document.getElementById('topicInput'), plus = document.getElementById('topicAdd');
let editor = null, chain = null;
const kidsOf = id => [...S.nodes.values()].filter(n => n.kind === 'topic' && n.parent === id && !n._dying).sort((a, b) => a.order - b.order);
function branchIds(id) { const ids = [id]; for (const x of ids) for (const k of kidsOf(x)) ids.push(k.id); return ids; }
const parentSide = n => { const p = S.nodes.get(n.parent); return !p || n.x + n.w / 2 >= p.x + p.w / 2 ? 1 : -1; };
// node: rename. parent: new branch inside it. Neither: new central idea.
function editTopic(node, parent, extra = {}) {
  closeEditor(true);
  const last = parent && kidsOf(parent.id).filter(k => !k.folded).filter(k => !extra.side || k.side === extra.side).at(-1);
  const right = !parent || (parent.level === 0 ? (last || extra).side !== 'left' : parentSide(parent) > 0);
  const [cx, cy] = toWorld(W / 2, H / 2);
  const at = node ? null : !parent ? { x: cx, y: cy, align: 0 } : { x: right ? parent.x + parent.w + 46 : parent.x - 46, y: last ? last.y + last.h + 30 : parent.y + parent.h / 2, align: right ? 1 : -1 };
  editor = { node, parent, extra, at };
  field.value = node ? node.label : '';
  field.placeholder = node || parent ? 'Novo ramo' : 'Ideia central';
  field.hidden = false; placeOverlays(null); field.focus(); field.select();
  wake();
}
function closeEditor(save, next) {
  if (!editor) return;
  const { node, parent, extra, at } = editor, label = field.value.trim();
  editor = null; field.hidden = true; field.blur();
  wake();
  if (!save || !label) return;
  if (node) {
    if (label !== node.label) post('/ops', { ops: [{ op: 'set', id: node.id, props: { label } }] });
    if (next) editTopic(null, node);
    return;
  }
  const id = 't' + Date.now().toString(36);
  if (next) chain = id;
  selected = id;
  post('/ops', { ops: [{ op: 'add', node: { id, kind: 'topic', label, ...extra, ...(parent ? { parent: parent.id } : mapSpot(at)) } }] });
}
// Reserves room for the first branches on both sides of the central idea.
function mapSpot({ x, y }) { const a = dodge({ x: x - 330, y: y - 130, w: 660, h: 260 }); return { x: Math.round(a.x + 240), y: Math.round(y - 28) }; }
function sibling(n) {
  const parent = S.nodes.get(n.parent);
  if (!parent) return editTopic(null, n);
  const list = kidsOf(parent.id).filter(k => parent.level || k.side === n.side), after = list[list.indexOf(n) + 1];
  editTopic(null, parent, { ...(parent.level ? {} : { side: n.side }), ...(after ? { order: (n.order + after.order) / 2 } : {}) });
}
field.addEventListener('keydown', ev => {
  ev.stopPropagation();
  if (ev.key === 'Enter' || ev.key === 'Tab') { ev.preventDefault(); closeEditor(true, ev.key === 'Tab'); }
  else if (ev.key === 'Escape') closeEditor();
});
field.addEventListener('blur', () => closeEditor(true));
plus.onclick = () => { const n = S.nodes.get(selected); if (n) editTopic(null, n); };
// The text field and the new-branch button follow the camera.
function placeOverlays(P) {
  if (editor) {
    const { node, at } = editor, n = node && (S.nodes.get(node.id) || node), width = Math.max(180, n ? n.w * cam.z + 24 : 0);
    const [x, y] = toScreen(n ? n.x + n.w / 2 : at.x, n ? n.y + n.h / 2 : at.y), align = n ? 0 : at.align;
    field.style.width = width + 'px';
    field.style.left = clamp(align ? x - (align < 0 ? width : 0) : x - width / 2, 8, Math.max(8, W - width - 8)) + 'px';
    field.style.top = clamp(y - 20, 60, H - 60) + 'px';
  }
  if (!P) return;
  const n = S.nodes.get(selected), p = n?.kind === 'topic' && !n._dying && !drag && !editor && P.get(selected);
  if (plus.hidden !== !p) plus.hidden = !p;
  if (p) {
    const side = n.parent ? parentSide(n) : 1, room = foldSpot(n) && n.parent ? 20 * cam.z : 0, [x, y] = toScreen(side > 0 ? p.x + p.w : p.x, p.y + p.h / 2);
    plus.style.transform = `translate(${Math.round(x + side * (26 + room) - 12)}px, ${Math.round(y - 12)}px)`;
  }
}
// Dropping a branch: onto another topic changes its parent; beside its siblings changes the order (and the side, for main ones).
function dropTopic(n, orig) {
  const now = performance.now(), parent = S.nodes.get(n.parent), target = dropOn, cx = n.x + n.w / 2, cy = n.y + n.h / 2;
  drag.ids.forEach((id, i) => { // the server sends the final position; until then each shape goes back to its place
    const o = S.nodes.get(id); if (!o) return;
    o._tw = { fx: o.x, fy: o.y, t0: now, dur: 380 }; [o.x, o.y] = orig[i];
  });
  if (target) { if (target !== n.parent) post('/ops', { ops: [{ op: 'set', id: n.id, props: { parent: target } }] }); return; }
  const props = {}, main = parent.level === 0;
  if (main) props.side = cx >= parent.x + parent.w / 2 ? 'right' : 'left';
  const list = kidsOf(parent.id).filter(k => k.id !== n.id && (!main || k.side === props.side)), i = list.findIndex(k => k.y + k.h / 2 > cy);
  const before = i < 0 ? list.at(-1) : list[i - 1], after = i < 0 ? null : list[i];
  props.order = before && after ? (before.order + after.order) / 2 : before ? before.order + 1 : after ? after.order - 1 : n.order;
  post('/ops', { ops: [{ op: 'set', id: n.id, props }] });
}
// Handle on the corner of the selected image, with a locked aspect ratio.
function onHandle(wx, wy) {
  const n = S.nodes.get(selected), r = 11 / cam.z;
  return n?.kind === 'image' && !n._dying && Math.abs(wx - n.x - n.w) < r && Math.abs(wy - n.y - n.h) < r ? n : null;
}
cv.addEventListener('pointerdown', ev => {
  wake();
  cv.setPointerCapture(ev.pointerId);
  const [wx, wy] = toWorld(ev.offsetX, ev.offsetY);
  if (pen && ev.button === 0) { ink = [[wx, wy]]; ink.live = true; return; }
  const grip = ev.button === 0 && onHandle(wx, wy);
  if (grip) { sizing = { n: grip, ratio: grip.w / grip.h }; return; }
  const fold = ev.button === 0 && foldAt(wx, wy);
  if (fold) { toggleFold(fold); return; }
  const n = hit(wx, wy);
  if (n && ev.button === 0) {
    cachedRoutes = null;
    selected = n.id;
    const ids = [n.id];
    if (n.kind === 'zone') for (const o of S.nodes.values()) if (o !== n && o.kind !== 'zone' && o.x + o.w / 2 > n.x && o.x + o.w / 2 < n.x + n.w && o.y + o.h / 2 > n.y && o.y + o.h / 2 < n.y + n.h) ids.push(o.id);
    if (n.kind === 'topic') ids.splice(0, 1, ...branchIds(n.id));
    drag = { ids, sx: wx, sy: wy, orig: ids.map(id => { const o = S.nodes.get(id); return [o.x, o.y]; }), moved: false };
    for (const id of ids) { const o = S.nodes.get(id); o._tw = null; o._drag = true; }
    cv.className = 'grabbing';
  } else { selected = null; pan = { x: ev.clientX, y: ev.clientY, cx: cam.x, cy: cam.y }; cv.className = 'grabbing'; camTw = null; }
});
cv.addEventListener('pointermove', ev => {
  if (drag || pan || sizing || ink?.live) wake();
  const [wx, wy] = toWorld(ev.offsetX, ev.offsetY);
  if (ink?.live) {
    ink.push([wx, wy]);
  } else if (sizing) {
    const { n, ratio } = sizing; cachedRoutes = null;
    n.w = Math.round(Math.max(32, wx - n.x, (wy - n.y) * ratio)); n.h = Math.max(1, Math.round(n.w / ratio));
  } else if (drag) {
    cachedRoutes = null;
    const dx = wx - drag.sx, dy = wy - drag.sy; if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
    drag.ids.forEach((id, i) => { const o = S.nodes.get(id); if (o) { o.x = Math.round(drag.orig[i][0] + dx); o.y = Math.round(drag.orig[i][1] + dy); } });
    const head = S.nodes.get(drag.ids[0]);
    if (head?.kind === 'topic' && S.nodes.has(head.parent)) { // a branch, not the whole map
      const over = [...S.nodes.values()].find(n => n.kind === 'topic' && !n._dying && !n.folded && !drag.ids.includes(n.id) && wx >= n.x - 6 && wx <= n.x + n.w + 6 && wy >= n.y - 6 && wy <= n.y + n.h + 6);
      dropOn = over?.id ?? null;
    }
  } else if (pan) {
    cam.x = pan.cx - (ev.clientX - pan.x) / cam.z; cam.y = pan.cy - (ev.clientY - pan.y) / cam.z;
  } else cv.className = onHandle(wx, wy) ? 'resize' : foldAt(wx, wy) ? 'press' : hit(wx, wy) ? 'grab' : '';
});
cv.addEventListener('pointerup', () => {
  wake();
  if (ink?.live) { finishInk(); return; }
  if (sizing) { const { n } = sizing; sizing = null; post('/ops', { origin: ORIGIN, ops: [{ op: 'set', id: n.id, props: { w: n.w, h: n.h } }] }); return; }
  if (drag) {
    for (const id of drag.ids) { const o = S.nodes.get(id); if (o) o._drag = false; }
    const head = S.nodes.get(drag.ids[0]);
    // A zone may carry part of a mind map: the server rebuilds the rest and this screen has to listen.
    const topics = drag.ids.some(id => S.nodes.get(id)?.kind === 'topic');
    if (drag.moved && head?.kind === 'topic' && S.nodes.has(head.parent)) dropTopic(head, drag.orig);
    else if (drag.moved) post('/ops', { origin: ORIGIN + (topics ? '+' : ''), ops: drag.ids.filter(id => S.nodes.get(id)).map(id => { const o = S.nodes.get(id); return { op: 'set', id, props: { x: o.x, y: o.y } }; }) });
  }
  drag = pan = dropOn = null; cv.className = '';
});
cv.addEventListener('wheel', ev => {
  wake();
  ev.preventDefault(); camTw = null;
  const [wx, wy] = toWorld(ev.offsetX, ev.offsetY);
  const z = clamp(cam.z * Math.exp(-ev.deltaY * 0.0015), Math.min(MIN_Z, cam.z), MAX_Z);
  cam = { z, x: wx - ev.offsetX / z, y: wy - ev.offsetY / z };
}, { passive: false });
cv.addEventListener('dblclick', ev => {
  if (pen) return;
  const [wx, wy] = toWorld(ev.offsetX, ev.offsetY);
  if (foldAt(wx, wy)) return;
  const n = hit(wx, wy);
  if (n?.kind === 'topic') editTopic(n);
  else if (n) { const v = prompt('Text:', n.label); if (v != null) post('/ops', { ops: [{ op: 'set', id: n.id, props: { label: v } }] }); }
  else { const v = prompt('New note:'); if (v) post('/ops', { ops: [{ op: 'add', node: { kind: 'note', label: v, x: wx - 85, y: wy - 50 } }] }); }
});
addEventListener('keydown', ev => {
  if (ev.target.isContentEditable || ev.target.closest?.('input, textarea, select, details[open]')) return;
  if (pen && ev.key === 'Escape') return setPen(false);
  if (details.key(ev)) return;
  const topic = S.nodes.get(selected), plain = !ev.ctrlKey && !ev.metaKey && !ev.altKey;
  if (plain && topic?.kind === 'topic' && ev.target === document.body && ['Tab', 'Enter', 'F2', ' '].includes(ev.key)) {
    ev.preventDefault();
    if (ev.key === ' ') return foldSpot(topic) && toggleFold(topic);
    return ev.key === 'Tab' ? editTopic(null, topic) : ev.key === 'Enter' ? sibling(topic) : editTopic(topic);
  }
  const tool = plain && { i: 'addImage', m: 'addMind', p: 'pen' }[ev.key.toLowerCase()];
  if (tool) { ev.preventDefault(); const b = document.getElementById(tool); if (!b.hidden) b.click(); return; }
  if ((ev.key === 'Delete' || ev.key === 'Backspace') && selected) post('/ops', { ops: [{ op: 'del', ids: [selected] }] });
  else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') post('/run', 'undo');
  else if (ev.key === 'f') fit(true);
  else if (!ev.ctrlKey && !ev.metaKey && !ev.altKey) viewKey(ev);
});
document.getElementById('fit').onclick = () => fit(true);
const picker = document.getElementById('imageFile');
document.getElementById('addImage').onclick = () => picker.click();
picker.onchange = () => { addImages(picker.files); picker.value = ''; };
document.getElementById('addMind').onclick = () => { setPen(false); editTopic(null, null); };
document.getElementById('pen').onclick = () => setPen(!pen);
const hasFiles = ev => ev.dataTransfer?.types.includes('Files');
addEventListener('dragover', ev => { if (hasFiles(ev)) ev.preventDefault(); });
addEventListener('drop', ev => { if (hasFiles(ev)) { ev.preventDefault(); addImages(ev.dataTransfer.files, toWorld(ev.clientX, ev.clientY)); } });
addEventListener('paste', ev => { if (!ev.target.closest?.('input, textarea')) addImages(ev.clipboardData?.files || []); });
const zoomBy = k => { const z = clamp(cam.z * k, Math.min(MIN_Z, cam.z), MAX_Z), cx = W / 2, cy = H / 2, [wx, wy] = toWorld(cx, cy);
  wake();
  camTw = { f: { ...cam }, to: { z, x: wx - cx / z, y: wy - cy / z }, t0: performance.now(), dur: 250 }; };
document.getElementById('zin').onclick = () => zoomBy(1.25);
document.getElementById('zout').onclick = () => zoomBy(0.8);
document.getElementById('undo').onclick = () => post('/run', 'undo');
document.getElementById('clear').onclick = () => confirm('Clear everything in this view?') && post('/run', 'clear');
document.getElementById('png').onclick = () => cv.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = `pencilwright-${session}-${Date.now()}.png`; a.click(); });

// ---------------- connection ----------------
function connect() {
  const dot = document.getElementById('dot');
  const es = new EventSource(endpoint('/events'));
  es.onopen = () => dot.classList.add('on');
  es.onerror = () => dot.classList.remove('on');
  es.onmessage = m => {
    const { ops, origin } = JSON.parse(m.data);
    if (origin === ORIGIN) return; // already applied by this user's own hand
    if (ops[0]?.instant) { queue.length = 0; busyUntil = 0; }
    else if (wanted !== null && ops[0]?.op === 'scene' && ops[0].view === wanted) { catchUp(); wanted = null; }
    for (const op of ops) queue.push(origin ? { ...op, origin } : op);
    wake();
  };
}
function resize() {
  if (W > 850 && innerWidth <= 850) {
    tipsCollapsed = true;
    updateTipsPanel();
  }
  DPR = devicePixelRatio || 1; W = innerWidth; H = innerHeight;
  cv.width = W * DPR; cv.height = H * DPR; makeGrain();
  grid = null;
  wake();
}
addEventListener('resize', resize);
cv.addEventListener('contextrestored', resize);
document.fonts?.addEventListener('loadingdone', () => { fitCache.clear(); cachedRoutes = null; wake(); });
setupBoards();
setupThemes(next => {
  theme = next; FONT = theme.font; PAPER = theme.paper;
  cache.clear(); fitCache.clear(); edgeInk = new WeakMap(); cachedRoutes = null;
  renderTips(-1);
  resize();
});
connect();
