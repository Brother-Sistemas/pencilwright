import { approxMeasure, boxOf, lint, topicStyle, wrapText } from './public/geom.js';

// Topological sort by level. Creation order breaks ties inside a layer.
function levels(boxes, edges) {
  const next = new Map(boxes.map(b => [b.id, []]));
  const degree = new Map(boxes.map(b => [b.id, 0]));
  for (const { from, to } of edges) {
    if (from === to) continue;
    next.get(from).push(to);
    degree.set(to, degree.get(to) + 1);
  }
  const ready = boxes.filter(b => !degree.get(b.id)).map(b => b.id);
  const rank = new Map(ready.map(id => [id, 0]));
  for (const id of ready) {
    for (const to of next.get(id)) {
      degree.set(to, degree.get(to) - 1);
      if (!degree.get(to)) {
        rank.set(to, rank.get(id) + 1);
        ready.push(to);
      }
    }
  }
  if (ready.length !== boxes.length) throw new Error('layout flow: cycle between nodes, use layout grid');
  const groups = [];
  for (const b of boxes) (groups[rank.get(b.id)] ??= []).push(b);
  return groups;
}

// A zone is one block at its parent's level. Each edge joins the direct children
// of the smallest group holding both ends. The original IDs stay intact.
function hierarchy(boxes, edges, grid, cols) {
  if (!boxes.some(b => b.kind === 'zone') && !grid)
    return [{ children: boxes, edges, layers: levels(boxes, edges) }];
  const items = new Map(boxes.map(b => [b.id, b]));
  const root = { children: [], edges: [] };
  const groups = [root];
  for (const b of boxes) if (b.kind === 'zone') {
    if (!Array.isArray(b.members) || !b.members.length || !Number.isFinite(b.pad) || b.pad < 0)
      throw new Error('layout: free or empty zone, set its members with move ' + b.id + ' around=a,b');
    b.edges = [];
    b.children = b.members.map(id => {
      const child = items.get(id);
      if (!child || child.parent) throw new Error('layout: member missing or in more than one zone: ' + id);
      child.parent = b;
      return child;
    });
  }
  for (const b of boxes) if (!b.parent) {
    root.children.push(b);
    b.parent = root;
  }
  root.depth = 0;
  let visited = 0;
  for (const g of groups) for (const b of g.children) {
    b.depth = g.depth + 1;
    visited++;
    if (b.children) groups.push(b);
  }
  if (visited !== boxes.length) throw new Error('layout: cycle between zones');
  if (!grid) for (const e of edges) {
    let a = items.get(e.from), b = items.get(e.to);
    if (!a || !b) throw new Error('layout: missing end on arrow ' + e.id);
    while (a.depth > b.depth) a = a.parent;
    while (b.depth > a.depth) b = b.parent;
    while (a.parent !== b.parent) { a = a.parent; b = b.parent; }
    if (a !== b) a.parent.edges.push({ from: a.id, to: b.id });
  }
  for (const g of groups) {
    if (!grid) g.layers = levels(g.children, g.edges);
    else {
      const width = cols ?? Math.ceil(Math.sqrt(g.children.length));
      g.layers = [];
      for (let i = 0; i < g.children.length; i += width) g.layers.push(g.children.slice(i, i + width));
    }
  }
  return groups;
}

// Places in local coordinates from the inside out, then adds the origins.
function place(groups, down, grid, gap, x0, y0, align) {
  const flat = groups.length === 1;
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i], pad = g.pad ?? 0;
    const left = i ? pad : x0, top = i ? pad + 30 : y0;
    const cell = grid ? Math.max(...g.children.map(b => b.w)) : 0;
    const spans = g.layers.map(layer => layer.reduce((s, b) => s + (down ? b.w : b.h) + gap, -gap));
    const span = Math.max(...spans);
    let depth = 0;
    for (const [j, layer] of g.layers.entries()) {
      const size = Math.max(...layer.map(b => down ? b.h : b.w));
      let cross = grid ? 0 : (span - spans[j]) * align;
      for (const b of layer) {
        b.x = left + Math.round(down ? cross : depth + (size - b.w) / 2);
        b.y = top + Math.round(down ? depth + (size - b.h) / 2 : cross);
        cross += (grid ? cell : down ? b.w : b.h) + gap;
      }
      depth += size + gap;
    }
    if (i === 0) break;
    g.w = Math.max(...g.children.map(b => b.x + b.w)) + pad;
    g.h = Math.max(...g.children.map(b => b.y + b.h)) + pad;
  }
  if (flat) return;
  for (const g of groups.slice(1)) for (const b of g.children) {
    b.x += g.x;
    b.y += g.y;
  }
}

// Strict intersections between segments of different edges. Touches and
// collinear segments do not count as crossings.
function crossings(routes) {
  const segments = [];
  let count = 0;
  const side = ([x, y], [u, v], [a, b]) => (u - x) * (b - y) - (v - y) * (a - x);
  for (const { e, r } of routes) for (let i = 1; i < r.pts.length; i++) {
    const p = r.pts[i - 1], q = r.pts[i];
    for (const [a, b, other] of segments) {
      if (e !== other && side(a, b, p) * side(a, b, q) < 0 && side(p, q, a) * side(p, q, b) < 0) count++;
    }
    segments.push([p, q, e]);
  }
  return count;
}

// Stable sort by the mean position of the neighbors in the sweep direction.
function sweep(groups, reverse) {
  for (const g of groups) {
    const near = new Map(g.children.map(b => [b.id, []]));
    for (const { from, to } of g.edges) near.get(reverse ? from : to).push(reverse ? to : from);
    const positions = new Map();
    for (const layer of reverse ? [...g.layers].reverse() : g.layers) {
      const centers = new Map(layer.map((b, i) => {
        const ns = near.get(b.id);
        return [b, ns.length ? ns.reduce((sum, id) => sum + positions.get(id), 0) / ns.length : (i + .5) / layer.length];
      }));
      layer.sort((a, b) => centers.get(a) - centers.get(b));
      layer.forEach((b, i) => positions.set(b.id, (i + .5) / layer.length));
    }
  }
}

export function layoutMetrics(scene) {
  let count;
  const issues = lint(scene, undefined, routes => { count = crossings(routes); }).length;
  return { count, issues };
}

function optimize(groups, scene, boxes, position, gap, allowSpacing) {
  const layers = [];
  for (const g of groups) for (const layer of g.layers) if (layer.length > 1) layers.push(layer);
  const edges = Object.values(scene.edges);
  // Skips rerouting on very large graphs or when there are no alternatives.
  if (!edges.length || !layers.length || edges.length > 256 || boxes.length > 256) return;
  const nodes = Object.fromEntries(boxes.map(b => [b.id, { ...scene.nodes[b.id] }]));
  let best, order;
  function evaluate(distance, align) {
    if (best) position(distance, align); // the first evaluation uses the initial arrangement
    for (const b of boxes) {
      const n = nodes[b.id];
      n.x = b.x; n.y = b.y;
      if (b.children) { n.w = b.w; n.h = b.h; }
    }
    const { count, issues } = layoutMetrics({ nodes, edges });
    if (!best || (count <= best.count && issues <= best.issues && (count < best.count || issues < best.issues))) {
      best = { count, issues, distance, align };
      order = layers.map(l => [...l]);
    }
    return !best.count && !best.issues;
  }
  if (evaluate(gap, .5)) return;
  if (allowSpacing && best.issues) {
    const wider = Math.min(320, Math.max(...edges.map(e => (e.label?.length || 0) * 8 + 24)));
    if (wider > gap && evaluate(wider, .5)) return;
  }
  for (const reverse of [false, true]) {
    sweep(groups, reverse);
    if (evaluate(best.distance, best.align)) return;
  }
  layers.forEach((l, i) => l.splice(0, l.length, ...order[i]));
  // A narrow layer can leave a free corridor for long links.
  for (const align of [0, 1]) if (evaluate(best.distance, align)) return;
  // Keeps the local search to small diagrams.
  if (edges.length <= 40 && boxes.length <= 40) {
    for (const layer of layers) for (let i = 1; i < layer.length; i++) {
      const prev = best;
      [layer[i - 1], layer[i]] = [layer[i], layer[i - 1]];
      if (evaluate(best.distance, best.align)) return;
      if (prev === best) [layer[i - 1], layer[i]] = [layer[i], layer[i - 1]];
    }
  }
  position(best.distance, best.align);
}

// ---------- mind map ----------
// Topics only store parent, side and order. Position, size, level and branch color come from here,
// always from the center of the root topic: the map rearranges itself on every change.
const BRANCH = ['blue', 'orange', 'green', 'purple', 'red', 'teal', 'brown'];
function topicSize(n, level) {
  const { size, padX, padY, maxW } = topicStyle(level), sub = Math.max(10, Math.round(size * .78));
  const wide = (text, px) => text ? wrapText(text, maxW, s => approxMeasure(s, px, true)) : [];
  const L = wide(n.label || ' ', size), S = wide(n.sub, sub);
  return {
    w: Math.ceil(Math.max(level < 2 ? 70 : 40, ...L.map(l => approxMeasure(l, size, true)), ...S.map(l => approxMeasure(l, sub, true)))) + 2 * padX + 8, // slack: handwriting is wider than the estimate
    h: L.length * Math.round(size * 1.28) + (S.length ? 3 + S.length * Math.round(sub * 1.32) : 0) + 2 * padY,
  };
}
export function mindLayout(nodes) {
  const topics = Object.values(nodes).filter(n => n.kind === 'topic'), out = new Map(), kids = new Map();
  const isTopic = id => !!id && nodes[id]?.kind === 'topic';
  for (const n of topics) if (isTopic(n.parent)) kids.set(n.parent, [...(kids.get(n.parent) || []), n]);
  for (const list of kids.values()) {
    list.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || 0);
    let last = 0;
    for (const n of list) out.set(n.id, { order: last = n.order ?? Math.floor(last) + 1 });
  }
  const gapY = level => level === 1 ? 26 : 12, gapX = level => level === 1 ? 84 : 46;
  // Height of the whole branch, bottom up.
  function size(n, level) {
    const own = topicSize(n, level), list = kids.get(n.id) || [];
    out.set(n.id, { ...out.get(n.id), ...own, level });
    const inner = list.reduce((s, k) => s + size(k, level + 1), 0) + gapY(level + 1) * Math.max(0, list.length - 1);
    const sum = n.collapsed ? 0 : inner; // a folded branch only takes up its own topic
    const tall = level ? Math.max(own.h, sum) : 0;
    out.get(n.id).tall = tall;
    return tall;
  }
  function spread(list, level, parent, dir, cy) {
    const tall = list.reduce((s, k) => s + out.get(k.id).tall, 0) + gapY(level) * Math.max(0, list.length - 1);
    let y = cy - tall / 2;
    for (const n of list) {
      const p = out.get(n.id);
      p.x = dir > 0 ? parent.x + parent.w + gapX(level) : parent.x - gapX(level) - p.w;
      const mid = y + p.tall / 2;
      p.y = mid - p.h / 2;
      y += p.tall + gapY(level);
      if (!n.collapsed) spread(kids.get(n.id) || [], level + 1, p, dir, mid);
    }
  }
  for (const root of topics) if (!isTopic(root.parent)) {
    size(root, 0);
    const r = out.get(root.id), list = kids.get(root.id) || [];
    // Side and color are stored once chosen: a new branch does not shuffle the old ones.
    const load = { right: 0, left: 0 }, used = new Set(list.map(n => n.color).filter(Boolean));
    for (const n of list) if (n.side) load[n.side] += out.get(n.id).tall;
    list.forEach((n, i) => {
      const p = out.get(n.id);
      p.side = n.side || (load.left < load.right ? 'left' : 'right');
      if (!n.side) load[p.side] += p.tall + gapY(1);
      p.color = n.color || BRANCH.find(c => !used.has(c)) || BRANCH[i % BRANCH.length];
      used.add(p.color);
    });
    // Computed relative to the center and rounded before adding the origin: dragging the map leaves branches alone.
    r.x = -Math.round(r.w / 2); r.y = -Math.round(r.h / 2);
    if (!root.collapsed) for (const side of ['right', 'left'])
      spread(list.filter(n => out.get(n.id).side === side), 1, r, side === 'right' ? 1 : -1, 0);
    const cx = Math.round(root.x + root.w / 2), cy = Math.round(root.y + root.h / 2);
    // Topics inside a folded branch wait at its center: that is where they reappear when it unfolds.
    const shift = (n, inside) => {
      const p = out.get(n.id);
      p.x = inside ? inside.x - Math.round(p.w / 2) : Math.round(p.x) + cx;
      p.y = inside ? inside.y - Math.round(p.h / 2) : Math.round(p.y) + cy;
      if (inside || n.folded) p.folded = !!inside;
      const next = inside || (n.collapsed && { x: p.x + Math.round(p.w / 2), y: p.y + Math.round(p.h / 2) });
      for (const k of kids.get(n.id) || []) shift(k, next);
    };
    shift(root);
  }
  for (const p of out.values()) delete p.tall;
  return out;
}

// Computes everything before publishing any move.
export function layout(scene, mode, options) {
  const boxes = Object.values(scene.nodes).map(n => n.kind === 'zone'
    ? { ...boxOf(n), members: n.members, pad: n.pad } : boxOf(n));
  const edges = Object.values(scene.edges);
  const grid = mode === 'grid';
  if (!grid && mode !== 'flow') throw new Error('use layout grid or layout flow');
  const allowed = grid ? ['cols', 'gap'] : ['dir', 'gap'];
  for (const key of Object.keys(options)) if (!allowed.includes(key)) throw new Error('layout: invalid option ' + key);
  const gap = Number(options.gap ?? 96), cols = Number(options.cols ?? Math.ceil(Math.sqrt(boxes.length || 1)));
  if (!Number.isSafeInteger(gap) || gap < 0 || !Number.isSafeInteger(cols) || cols < 1)
    throw new Error('layout: use an integer gap >= 0 and an integer cols >= 1');
  if (!grid && !['right', 'down'].includes(options.dir ?? 'right')) throw new Error('layout flow: use dir=right or dir=down');
  if (!boxes.length) return [];
  if (boxes.some(b => b.kind === 'line' || b.kind === 'lifeline') || edges.some(e => e.y != null))
    throw new Error('layout: the view contains lines or sequences with manual positions');
  if (boxes.some(b => b.kind === 'topic')) throw new Error('layout: mind maps already arrange themselves');
  const groups = hierarchy(boxes, edges, grid, options.cols == null ? null : cols);
  const down = grid || options.dir === 'down';
  const x0 = Math.min(...boxes.map(b => b.x)), y0 = Math.min(...boxes.map(b => b.y));
  const position = (distance, align = .5) => place(groups, down, grid, distance, x0, y0, align);
  position(gap);
  if (!grid) optimize(groups, scene, boxes, position, gap, !down && options.gap == null);
  const moves = [];
  for (const { id, x, y, w, h, children } of boxes) {
    const n = scene.nodes[id];
    if (!Number.isSafeInteger(Math.ceil(x)) || !Number.isSafeInteger(Math.ceil(y)) ||
        (children && (!Number.isSafeInteger(Math.ceil(w)) || !Number.isSafeInteger(Math.ceil(h)))))
      throw new Error('layout: position out of range');
    if (x === n.x && y === n.y && (!children || (w === n.w && h === n.h))) continue;
    moves.push({ op: 'set', id, props: children ? { x, y, w, h } : { x, y }, layout: true });
  }
  return moves;
}
