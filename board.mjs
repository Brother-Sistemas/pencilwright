import fs from 'node:fs';
import { layout, mindLayout } from './layout.mjs';
import { IMAGE_NAME, importImage } from './images.mjs';
import { lint, boxOf, overlap, textBox, textFit, approxMeasure, passive, MARKS, validPoints, validPort, messageBottom, contains } from './public/geom.js';

// grows the box until the text fits at a comfortable size (>= 16px); never shrinks it
const NO_GROW = new Set(['zone', 'text', 'actor', 'circle', 'line', 'image', 'topic']);
function grow(n) {
  if (NO_GROW.has(n.kind)) return {};
  const t = { ...n }, before = { w: n.w, h: n.h, head: n.head };
  for (let i = 0; i < 8; i++) {
    const f = textFit(t.label, t.sub, textBox(t), approxMeasure, { min: 16 });
    if (f.overflow <= 0 && !f.tooWide) break;
    if (f.tooWide || (textBox(t).lines === 1)) { t.w += 20; continue; }
    const add = Math.ceil(f.overflow) + 4;
    if (t.kind === 'lifeline') t.head = (t.head || 50) + add; else t.h += add;
  }
  const props = {};
  for (const k of ['w', 'h', 'head']) if (t[k] !== before[k]) props[k] = t[k];
  return props;
}

// ---------- model ----------
const SIZES = {
  box: [160, 80], service: [170, 90], db: [130, 110], queue: [170, 70], cache: [150, 80],
  actor: [80, 120], cloud: [190, 120], lb: [170, 100], note: [170, 100], text: [200, 40],
  zone: [420, 300], hexagon: [230, 200], class: [210, 0], lifeline: [150, 520],
  usecase: [200, 96], terminator: [150, 60], io: [180, 80],
  circle: [64, 64], diamond: [140, 90], line: [1, 1], image: [320, 200], topic: [180, 56],
};
// The Portuguese names come from the project's first version and still work.
const ALIAS = {
  database: 'db', banco: 'db', balancer: 'lb', loadbalancer: 'lb', 'load-balancer': 'lb', balanceador: 'lb',
  person: 'actor', user: 'actor', usuario: 'actor', boundary: 'zone', layer: 'zone', camada: 'zone', group: 'zone',
  component: 'service', container: 'service', servico: 'service', system: 'box', hex: 'hexagon', fila: 'queue',
  nota: 'note', classe: 'class', texto: 'text', nuvem: 'cloud', rect: 'box', ellipse: 'circle', decision: 'diamond', traco: 'line',
  imagem: 'image', img: 'image', foto: 'image', topico: 'topic', mind: 'topic',
};

// One instance per board. History, write queue and ACKs are never global.
export function createBoard(SAVE) {
  // several views (tabs); `scene` is always the current one
  let store = load();
  let saved = JSON.stringify(store, null, 1);
  let scene = store.boards[store.current];
  let histories = new Map();
  const beforeLayout = new WeakSet();
  const clients = new Set();

  function readStore(file) {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
    const valid = s => record(s?.nodes) && record(s.edges) && (s.tips == null || Array.isArray(s.tips));
    if (record(d?.boards) && typeof d.current === 'string' && Object.hasOwn(d.boards, d.current)
        && Object.values(d.boards).every(valid)) return d;
    if (valid(d)) return { current: 'architecture', boards: { architecture: d } };
    throw new Error('Invalid scene format');
  }
  function load() {
    try { return readStore(SAVE); }
    catch (err) {
      try {
        const backup = readStore(SAVE + '.bak');
        console.warn('Scene recovered from scene.json.bak:', err.message);
        return backup;
      } catch (other) {
        if (err.code !== 'ENOENT' || other.code !== 'ENOENT')
          throw new Error('Could not load the scene or its backup: ' + err.message);
        return { current: 'architecture', boards: { architecture: blank() } };
      }
    }
  }
  function blank() { return { nodes: {}, edges: {}, caption: '', tips: [] }; }
  async function replaceFile(file, data) {
    const tmp = file + '.' + process.pid + '.tmp';
    try {
      await fs.promises.writeFile(tmp, data);
      await fs.promises.rename(tmp, file);
    } catch (err) {
      try { await fs.promises.unlink(tmp); } catch { /* keep the original failure */ }
      throw err;
    }
  }
  // Scene reads and writes share one queue. /ack and waiting for the screen stay out of it.
  let pending = Promise.resolve();
  function serialized(task) {
    const result = pending.then(task);
    pending = result.catch(() => {});
    return result;
  }
  const conflictsByScene = new WeakMap();
  function conflicts(target = scene) {
    if (!conflictsByScene.has(target)) conflictsByScene.set(target, lint(target));
    return conflictsByScene.get(target);
  }
  async function commit(change, origin = null) {
    const before = new Map(histories);
    let result;
    try {
      result = change();
      store.boards[store.current] = scene;
      const next = result.ops.some(op => !TRANSIENT.has(op.op)) ? JSON.stringify(store, null, 1) : saved;
      if (next !== saved) {
        await replaceFile(SAVE + '.bak', saved);
        await replaceFile(SAVE, next);
        saved = next;
      }
    } catch (err) {
      store = JSON.parse(saved);
      scene = store.boards[store.current];
      histories = before;
      throw err;
    }
    const { ops, ...response } = result;
    if (ops.length) broadcast(ops, origin);
    return { ...response, applied: ops.length };
  }
  // empty: views with nothing drawn; the screen hides them from the bar (except the current one)
  const isEmpty = b => !b || (!Object.keys(b.nodes).length && !Object.keys(b.edges).length && !b.caption && !(b.tips || []).length);
  // Tab order lives outside the object: numeric keys such as "1" ignore insertion order.
  function viewNames() {
    const order = (store.order || []).filter(v => Object.hasOwn(store.boards, v)), known = new Set(order);
    return [...order, ...Object.keys(store.boards).filter(v => !known.has(v))];
  }
  const viewInfo = () => ({ view: store.current, views: viewNames(), hidden: store.hidden || [], title: store.title || '', detailNavigation: true, tools: true, fold: true,
    empty: Object.keys(store.boards).filter(v => v !== store.current && isEmpty(store.boards[v])) });
  function switchView(name) {
    store.boards[store.current] = scene;
    if (!Object.hasOwn(store.boards, name)) Object.defineProperty(store.boards, name,
      { value: blank(), writable: true, enumerable: true, configurable: true });
    scene = store.boards[name];
    store.current = name;
    // copy of the state RIGHT NOW (it is sent at the end of the script, when the scene has already changed)
    return { op: 'scene', scene: JSON.parse(JSON.stringify(scene)), ...viewInfo() };
  }
  function snapshot() {
    const history = histories.get(store.current) ?? [];
    // Versions share untouched items. "set" replaces the whole item.
    const prev = { ...scene, nodes: { ...scene.nodes }, edges: { ...scene.edges }, tips: [...(scene.tips || [])] };
    histories.set(store.current, [...history.slice(-149), prev]);
  }
  const seed = () => (Math.random() * 2 ** 31) | 0;

  function kindOf(k) { k = String(k || 'box').toLowerCase(); k = ALIAS[k] || k; return SIZES[k] ? k : 'box'; }
  function uid(base) { let id = base, i = 2; while (scene.nodes[id] || scene.edges[id]) id = `${base}${i++}`; return id; }
  function splitFields(v) { return v == null ? [] : Array.isArray(v) ? v : String(v).split(/\s*[;|]\s*/).filter(Boolean); }

  function pair(value) {
    const parts = String(value).split(',');
    if (parts.length !== 2 || parts.some(p => !p.trim() || !Number.isFinite(Number(p))))
      throw new Error('expected a pair of coordinates x,y');
    return parts.map(Number);
  }
  function validateOp(op) {
    const values = op.node ?? op.props ?? op.edge ?? {};
    // An id such as __proto__ would reach the object's prototype instead of a shape.
    const id = op.node?.id ?? op.edge?.id ?? op.id;
    if (id != null && String(id) in Object.prototype) throw new Error(`"${id}" is a reserved id`);
    for (const key of ['x', 'y', 'w', 'h', 'head']) {
      if (!Object.hasOwn(values, key) || (op.edge && key === 'y' && values.y === null)) continue;
      if (!Number.isFinite(values[key]) || (['w', 'h', 'head'].includes(key) && values[key] <= 0))
        throw new Error('invalid ' + key);
    }
    if (Object.hasOwn(values, 'detail')) {
      if (!op.node && !Object.hasOwn(scene.nodes, op.id)) throw new Error('detail needs a shape');
      if (typeof values.detail !== 'string' || /[\s;"=]/.test(values.detail) || values.detail === store.current)
        throw new Error('detail: use the name of another view, without spaces');
    }
    if (Object.hasOwn(values, 'members')) {
      if (!Array.isArray(values.members) || values.members.some(id => typeof id !== 'string' || !Object.hasOwn(scene.nodes, id)))
        throw new Error('invalid members: use move ZONE around=a,b');
      const nested = new Set(values.members);
      for (const id of nested) {
        if (id === (op.node?.id ?? op.id)) throw new Error('around: cycle between zones');
        const child = scene.nodes[id];
        if (child?.kind === 'zone') for (const member of child.members ?? []) nested.add(member);
      }
    }
    const kind = kindOf(values.kind ?? scene.nodes[op.id]?.kind);
    if (Object.hasOwn(values, 'src') ? !IMAGE_NAME.test(values.src) : (op.node || values.kind) && kind === 'image' && !scene.nodes[op.id]?.src)
      throw new Error('image without a file: use file=C:/path/screen.png');
    if (values.parent) {
      if (kind !== 'topic' || scene.nodes[values.parent]?.kind !== 'topic') throw new Error('parent: use the id of another mind map topic');
      for (let p = values.parent; p; p = scene.nodes[p]?.parent) if (p === (op.node?.id ?? op.id)) throw new Error('parent: a topic cannot be inside itself');
    }
    if (Object.hasOwn(values, 'collapsed') && (kind !== 'topic' || typeof values.collapsed !== 'boolean')) throw new Error('use fold ID or unfold ID on a mind map topic');
    if (values.side && !['left', 'right'].includes(values.side)) throw new Error('side: use left or right');
    if (values.order != null && !Number.isFinite(values.order)) throw new Error('invalid order');
    if (op.op === 'pause' && (!Number.isFinite(op.ms) || op.ms < 0)) throw new Error('invalid pause');
    for (const key of ['end', 'start']) if (typeof values[key] === 'string' && !MARKS.has(values[key]))
      throw new Error(`${key}=${values[key]} does not exist (use: ${[...MARKS].join(', ')})`);
    if ('out' in values || 'in' in values || (op.props && scene.edges[op.id] && 'y' in values)) {
      const edge = op.edge ?? { ...scene.edges[op.id], ...values };
      if (!op.edge && !scene.edges[op.id]) throw new Error('ports need a link');
      for (const key of ['out', 'in']) if (edge[key] !== undefined && !validPort(edge[key]))
        throw new Error(`${key}: use auto, left, right, top or bottom, optionally with :0 to :100`);
      if ((edge.y != null || edge.from === edge.to) && [edge.out, edge.in].some(p => p && p !== 'auto'))
        throw new Error('ports do not apply to loops or sequence messages');
    }
    const pts = Object.hasOwn(values, 'pts') ? values.pts : scene.nodes[op.id]?.pts;
    if ((values.kind === 'line' || Object.hasOwn(values, 'pts')) && !validPoints(pts))
      throw new Error('invalid line: use line [id] x1,y1 x2,y2 ...');
  }

  function normNode(n) {
    const kind = kindOf(n.kind);
    const fields = splitFields(n.fields);
    let [w, h] = SIZES[kind];
    if (kind === 'class') h = 48 + Math.max(1, fields.length) * 22 + 10;
    return {
      id: n.id || uid(kind), kind, label: n.label ?? n.id ?? '', sub: n.sub || '',
      x: Math.round(n.x ?? 0), y: Math.round(n.y ?? 0), w: Math.round(n.w ?? w), h: Math.round(n.h ?? h),
      color: n.color || (kind === 'zone' ? 'gray' : kind === 'topic' ? '' : 'graphite'), fill: n.fill || '', fields, seed: n.seed ?? seed(),
      ...(n.detail ? { detail: n.detail } : {}),
      ...(kind === 'line' ? { pts: n.pts, style: n.style || 'solid', end: n.end || 'none', start: n.start || 'none' } : {}),
      ...(kind === 'image' ? { src: n.src } : {}),
      ...(kind === 'topic' ? { parent: n.parent || '', side: n.side || '', order: n.order ?? null } : {}),
    };
  }
  // free line: absolute points become a box (x,y,w,h) plus points relative to it
  function linePoints(abs) {
    const x = Math.min(...abs.map(q => q[0])), y = Math.min(...abs.map(q => q[1]));
    return { x, y, w: Math.max(1, Math.max(...abs.map(q => q[0])) - x), h: Math.max(1, Math.max(...abs.map(q => q[1])) - y),
      pts: abs.map(([a, b]) => [a - x, b - y]) };
  }

  // Imports the file and returns its size on the board: up to 420 px by default, always keeping the aspect ratio.
  function imageProps(kv, width) {
    const { src, w, h } = importImage(kv.file), k = Math.min(1, 420 / w, 420 / h);
    if (kv.w != null && kv.h != null) return { src, w: Number(kv.w), h: Number(kv.h) };
    if (kv.h != null) return { src, w: Math.max(1, Math.round(kv.h * w / h)), h: Number(kv.h) };
    const W = Number(kv.w ?? width ?? Math.max(1, Math.round(w * k)));
    return { src, w: W, h: Math.max(1, Math.round(W * h / w)) };
  }
  // Changing parents drops the old side, color and order. The new branch sets its own.
  function reparent(op) {
    const n = scene.nodes[op.id];
    if (op.op === 'set' && n?.kind === 'topic' && op.props && 'parent' in op.props && op.props.parent !== n.parent)
      op.props = { side: '', color: '', order: null, ...op.props };
  }
  // Rearranges the mind maps touched. Items already in the batch get their final position; the rest become "set".
  function settleMind(list) {
    if (!list.some(op => op.op === 'del' || (op.op === 'add' && op.node.kind === 'topic') || (op.op === 'set' && scene.nodes[op.id]?.kind === 'topic'))) return [];
    const moves = [];
    // A topic that gains a branch unfolds, so the new one is not born hidden.
    for (const op of list) for (let p = scene.nodes[(op.node ?? op.props)?.parent]; p; p = scene.nodes[p.parent]) if (p.collapsed) {
      const open = { op: 'set', id: p.id, props: { collapsed: false }, mind: true };
      apply(open); moves.push(open);
    }
    for (const [id, props] of mindLayout(scene.nodes)) {
      const n = scene.nodes[id], diff = Object.fromEntries(Object.entries(props).filter(([k, v]) => n[k] !== v));
      if (!Object.keys(diff).length) continue;
      const own = list.findLast(op => ['add', 'set'].includes(op.op) && (op.node?.id ?? op.id) === id);
      if (own) { Object.assign(own.node ?? own.props, diff); scene.nodes[id] = { ...n, ...diff }; }
      else { const op = { op: 'set', id, props: diff, mind: true }; apply(op); moves.push(op); }
    }
    return moves;
  }

  function overlaps(x, y, w, h) {
    return Object.values(scene.nodes).some(o => !passive(o.kind) &&
      x < o.x + o.w + 40 && x + w + 40 > o.x && y < o.y + o.h + 40 && y + h + 40 > o.y);
  }
  function autoPlace(w, h) {
    for (let row = 0; row < 40; row++) for (let col = 0; col < 7; col++) {
      const x = 120 + col * 240, y = 120 + row * 190;
      if (!overlaps(x, y, w, h)) return [x, y];
    }
    return [120, 120];
  }

  // Resolves position: at=x,y | x= y= | right-of= left-of= below= above= (gap=) | around=a,b,c (pad=)
  function place(node, kv, isNew) {
    const gap = Number(kv.gap ?? 90);
    const rel = [['right-of', 'r'], ['left-of', 'l'], ['below', 'b'], ['above', 'a']].find(([k]) => kv[k]);
    if (kv.around) {
      const ids = String(kv.around).split(',').map(s => s.trim());
      const ns = ids.map(i => scene.nodes[i]).filter(Boolean);
      if (!ns.length) throw new Error(`around: no node found (${kv.around})`);
      const pad = Number(kv.pad ?? node.pad ?? 40);
      if (node.kind === 'zone') {
        if (ns.length !== ids.length || ids.includes(node.id))
          throw new Error('around: check the IDs of the zone members');
        node.members = [...new Set(ids)];
        node.pad = pad;
      }
      const x0 = Math.min(...ns.map(n => n.x)), y0 = Math.min(...ns.map(n => n.y));
      const x1 = Math.max(...ns.map(n => n.x + n.w)), y1 = Math.max(...ns.map(n => n.y + n.h));
      node.x = x0 - pad; node.y = y0 - pad - 30; node.w = x1 - x0 + pad * 2; node.h = y1 - y0 + pad * 2 + 30;
      return;
    }
    if (rel) {
      const ref = scene.nodes[kv[rel[0]]];
      if (!ref) throw new Error(`${rel[0]}: node "${kv[rel[0]]}" does not exist`);
      const cy = ref.y + (ref.h - node.h) / 2, cx = ref.x + (ref.w - node.w) / 2;
      if (rel[1] === 'r') { node.x = ref.x + ref.w + gap; node.y = cy; }
      if (rel[1] === 'l') { node.x = ref.x - gap - node.w; node.y = cy; }
      if (rel[1] === 'b') { node.x = cx; node.y = ref.y + ref.h + gap; }
      if (rel[1] === 'a') { node.x = cx; node.y = ref.y - gap - node.h; }
    }
    if (kv.at != null) [node.x, node.y] = pair(kv.at);
    if (kv.x != null) node.x = Number(kv.x);
    if (kv.y != null && !rel) node.y = Number(kv.y);
    if (kv.dx) node.x += Number(kv.dx);
    if (kv.dy) node.y += Number(kv.dy);
    if (isNew && !node.parent && !rel && !kv.at && kv.x == null && kv.y == null) [node.x, node.y] = autoPlace(node.w, node.h);
    node.x = Math.round(node.x); node.y = Math.round(node.y);
    // nudge: a relative position that lands on another shape slides until it finds room
    if (rel && !passive(node.kind) && kv.nudge !== 'false') {
      const others = Object.values(scene.nodes).filter(o => !passive(o.kind) && o.id !== node.id).map(boxOf);
      const free = (x, y) => !others.some(o => overlap({ ...boxOf(node), x, y }, o, 20));
      const horiz = rel[1] === 'r' || rel[1] === 'l';
      for (let k = 1; k < 30 && !free(node.x, node.y); k++) {
        const d = Math.ceil(k / 2) * 30 * (k % 2 ? 1 : -1);
        const [x, y] = horiz ? [node.x, node.y + d] : [node.x + d, node.y];
        if (free(x, y)) { node.x = x; node.y = y; break; }
      }
    }
  }

  // ---------- apply concrete operations ----------
  function apply(op) {
    if (['add', 'link', 'set', 'del'].includes(op.op)) conflictsByScene.delete(scene);
    switch (op.op) {
      case 'add': scene.nodes[op.node.id] = op.node; break;
      case 'link': scene.edges[op.edge.id] = op.edge; break;
      case 'set': {
        const items = scene.nodes[op.id] ? scene.nodes : scene.edges;
        const t = items[op.id];
        if (!t) throw new Error(`"${op.id}" does not exist`);
        items[op.id] = { ...t, ...op.props }; break;
      }
      case 'del': {
        for (const id of op.ids) { delete scene.nodes[id]; delete scene.edges[id]; }
        // A new node with the same ID does not inherit the old membership.
        for (const z of Object.values(scene.nodes)) if (z.kind === 'zone' && z.members) {
          const members = z.members.filter(id => Object.hasOwn(scene.nodes, id));
          if (members.length !== z.members.length) scene.nodes[z.id] = { ...z, members };
        }
        break;
      }
      case 'clear': scene = blank(); break;
      case 'say': scene.caption = op.text; break;
      case 'tip': (scene.tips ||= []).push({ text: op.text, color: op.color }); break;
      case 'untip': if (op.all) scene.tips = []; else (scene.tips || []).splice(op.index, 1); break;
      case 'scene': if (!op.switched) scene = op.scene; break;
    }
  }
  function delIds(ids) {
    const set = new Set(ids.filter(i => scene.nodes[i] || scene.edges[i]));
    // deleting a topic takes its whole branch
    for (const id of set) if (scene.nodes[id]?.kind === 'topic') for (const n of Object.values(scene.nodes)) if (n.kind === 'topic' && n.parent === id) set.add(n.id);
    for (const e of Object.values(scene.edges)) if (set.has(e.from) || set.has(e.to)) set.add(e.id);
    return [...set];
  }
  function broadcast(ops, origin = null) {
    const data = `data: ${JSON.stringify({ ops, origin })}\n\n`;
    for (const c of clients) c.write(data);
  }

  // ---------- DSL ----------
  function tokenize(line) {
    const re = /([A-Za-z_][\w.-]*)=(?:"((?:[^"\\]|\\.)*)"|(\S+))|"((?:[^"\\]|\\.)*)"|(\S+)/g;
    const out = []; let m;
    const un = s => s.replace(/\\n/g, '\n').replace(/\\(.)/g, '$1');
    while ((m = re.exec(line))) {
      if (m[1]) out.push({ k: m[1].toLowerCase(), v: m[2] != null ? un(m[2]) : m[3] });
      else if (m[4] != null) out.push({ s: un(m[4]) });
      else out.push({ w: m[5] });
    }
    return out;
  }
  const ARROWS = { '->': ['end', 'solid'], '-->': ['end', 'dashed'], '<-': ['start', 'solid'], '<--': ['start', 'dashed'],
    '<->': ['both', 'solid'], '<-->': ['both', 'dashed'], '--': ['none', 'solid'], '---': ['none', 'dashed'], '..': ['none', 'dashed'] };

  // Settles the position before saving and broadcasting. Manual messages are never moved.
  function autoMessage(op, step = 60) {
    const edge = op.edge ?? { ...scene.edges[op.id], ...op.props };
    if (![edge.from, edge.to].every(id => scene.nodes[id]?.kind === 'lifeline'))
      throw new Error('y=auto needs a lifeline at both ends');
    const spacing = Number(step);
    if (!Number.isSafeInteger(spacing) || spacing < 40) throw new Error('step must be an integer >= 40');
    const lives = Object.values(scene.nodes).filter(n => n.kind === 'lifeline');
    let bottom = Math.max(...lives.map(n => n.y + (n.head || 50)));
    for (const e of Object.values(scene.edges)) {
      if (e.y != null && e.id !== edge.id) bottom = Math.max(bottom, messageBottom(e));
    }
    edge.y = bottom + spacing;
    if (op.props) op.props.y = edge.y;
    const end = messageBottom(edge) + 40;
    if (!Number.isSafeInteger(Math.ceil(end))) throw new Error('automatic y out of range');
    validateOp(op); // an invalid port must not leave the lifelines longer
    const growth = lives.filter(n => n.y + n.h < end).map(n =>
      ({ op: 'set', id: n.id, props: { h: Math.ceil(end - n.y) }, autoHeight: true }));
    return [...growth, op];
  }

  function visible(id) {
    if (scene.nodes[id]?.folded) throw new Error(`"${id}" is inside a folded branch: use unfold first`);
  }
  function spotlightIds(words) {
    const ids = new Set(words);
    for (const id of ids) {
      const z = scene.nodes[id];
      if (z?.kind === 'topic') for (const n of Object.values(scene.nodes)) if (n.kind === 'topic' && n.parent === id) ids.add(n.id);
      if (z?.kind !== 'zone') continue;
      // Free zones and old scenes have no member list.
      const members = z.members ?? Object.values(scene.nodes)
        .filter(n => n.kind !== 'zone' && contains(z, n)).map(n => n.id);
      for (const member of members) if (Object.hasOwn(scene.nodes, member)) ids.add(member);
    }
    return [...ids];
  }

  function compile(line) {
    const t = tokenize(line);
    if (!t.length) return [];
    const cmd = (t[0].w || '').toLowerCase();
    const kv = {}; const words = []; const strs = [];
    for (const x of t.slice(1)) { if (x.k) kv[x.k] = x.v; else if (x.s != null) strs.push(x.s); else words.push(x.w); }
    const flag = f => words.includes(f) || kv[f] === 'true';

    switch (cmd) {
      case 'add': case 'node': case 'mind': case 'mapa': {
        let [kind, id] = cmd === 'mind' || cmd === 'mapa' ? ['topic', words[0]] : words;
        if (!id && kind && !SIZES[kindOf(kind)] && !ALIAS[kind]) { id = kind; kind = 'box'; }
        if (id && scene.nodes[id]) throw new Error(`id "${id}" already exists (use set/move)`);
        const node = normNode({ id: id || undefined, kind, label: strs[0] ?? kv.label ?? id ?? '', sub: strs[1] ?? kv.sub,
          color: kv.color, fill: kv.fill, fields: kv.fields, w: kv.w, h: kv.h, detail: kv.detail,
          parent: kv.parent, side: kv.side, order: kv.order == null ? null : Number(kv.order),
          ...(kv.file ? imageProps(kv) : {}) });
        if (!id) node.id = uid(node.kind);
        place(node, kv, true);
        if (kv.h == null && kv.w == null) Object.assign(node, grow(node));
        return [{ op: 'add', node }];
      }
      case 'link': case 'edge': case 'arrow': {
        const ai = words.findIndex(w => ARROWS[w]);
        let from, to, arrow = 'end', style = 'solid';
        if (ai > 0) { from = words[ai - 1]; to = words[ai + 1]; [arrow, style] = ARROWS[words[ai]]; }
        else [from, to] = words;
        if (arrow === 'start') { [from, to] = [to, from]; arrow = 'end'; }
        for (const n of [from, to]) if (!scene.nodes[n]) throw new Error(`link: node "${n}" does not exist`);
        if (scene.nodes[from].kind === 'line' || scene.nodes[to].kind === 'line') throw new Error('link: a free line cannot take arrows');
        if (flag('dashed') || kv.style === 'dashed') style = 'dashed';
        const id = kv.id || uid(`${from}>${to}`);
        const edge = { id, from, to, label: strs[0] ?? kv.label ?? '', arrow, style, color: kv.color || 'graphite',
          route: kv.route || (flag('elbow') ? 'elbow' : 'straight'), y: kv.y != null ? Number(kv.y) : null, seed: seed() };
        if (kv.out != null) edge.out = kv.out;
        if (kv.in != null) edge.in = kv.in;
        if (kv.end) edge.end = kv.end;
        if (kv.start) edge.start = kv.start;
        const op = { op: 'link', edge };
        return kv.y === 'auto' ? autoMessage(op, kv.step) : [op];
      }
      case 'line': case 'traco': { // line [id] x1,y1 x2,y2 ... ["label"] [dashed] [arrow] [end=] [start=] [color=]
        const coords = words.filter(w => /^-?[\d.]+,-?[\d.]+$/.test(w)), rest = words.filter(w => !coords.includes(w));
        const id = rest.find(w => !['dashed', 'arrow'].includes(w));
        if (coords.length < 2) throw new Error('line: give at least two points x,y');
        if (id && (scene.nodes[id] || scene.edges[id])) throw new Error(`id "${id}" already exists`);
        const node = normNode({ id: id || uid('line'), kind: 'line', label: strs[0] ?? kv.label ?? '', color: kv.color,
          ...linePoints(coords.map(pair)), style: flag('dashed') || kv.style === 'dashed' ? 'dashed' : 'solid',
          end: kv.end || (flag('arrow') ? 'arrow' : 'none'), start: kv.start || 'none' });
        return [{ op: 'add', node }];
      }
      case 'move': case 'mv': {
        const n = scene.nodes[words[0]];
        if (!n) throw new Error(`move: "${words[0]}" does not exist`);
        if (n.kind === 'topic' && scene.nodes[n.parent]?.kind === 'topic') throw new Error('move: move the central topic; to change branches use set ID parent=OTHER');
        const tmp = { ...n };
        if (words[1]) kv.at = words[1];
        if (kv.by != null) [kv.dx, kv.dy] = pair(kv.by);
        place(tmp, kv, false);
        const props = { x: tmp.x, y: tmp.y, w: tmp.w, h: tmp.h };
        if (n.kind === 'zone' && kv.around) Object.assign(props, { members: tmp.members, pad: tmp.pad });
        return [{ op: 'set', id: n.id, props }];
      }
      case 'set': {
        const id = words[0];
        const tgt = scene.nodes[id] || scene.edges[id];
        if (!tgt) throw new Error(`set: "${id}" does not exist`);
        const automatic = kv.y === 'auto' && !scene.nodes[id];
        const props = {};
        if (strs[0] != null) props.label = strs[0];
        for (const [k, v] of Object.entries(kv)) {
          if (automatic && k === 'step') continue;
          if (k === 'file') continue;
          if (['w', 'h', 'x', 'y', 'head', 'order'].includes(k)) props[k] = Number(v);
          else if (k === 'fields') props.fields = splitFields(v);
          else if (k === 'kind') props.kind = kindOf(v);
          else props[k] = v;
        }
        if (kv.file) Object.assign(props, imageProps(kv, tgt.kind === 'image' ? tgt.w : null));
        if (props.fields && tgt.kind === 'class' && kv.h == null) props.h = 48 + Math.max(1, props.fields.length) * 22 + 10;
        if (scene.nodes[id] && (props.label != null || props.sub != null || props.w != null) && props.h == null)
          Object.assign(props, grow({ ...tgt, ...props }));
        const op = { op: 'set', id, props };
        reparent(op);
        return automatic ? autoMessage(op, kv.step) : [op];
      }
      case 'del': case 'rm': case 'remove': case 'delete': {
        const ids = delIds(words);
        if (!ids.length) throw new Error(`del: nothing found (${words.join(' ')})`);
        return [{ op: 'del', ids }];
      }
      case 'clear': return [{ op: 'clear' }];
      case 'fold': case 'unfold': { // folds or unfolds mind map branches
        const closing = cmd === 'fold', topics = Object.values(scene.nodes).filter(n => n.kind === 'topic');
        const parents = new Set(topics.map(n => n.parent).filter(Boolean));
        if (!words.length) throw new Error(cmd + ': give the topic id or all');
        for (const id of words) if (id !== 'all' && !parents.has(id)) throw new Error(`${cmd}: "${id}" is not a topic with branches`);
        // fold all leaves the central idea and the main branches in sight
        const ids = words[0] === 'all' ? topics.filter(n => parents.has(n.id) && (!closing || n.parent)).map(n => n.id) : words;
        return ids.filter(id => !!scene.nodes[id].collapsed !== closing).map(id => ({ op: 'set', id, props: { collapsed: closing } }));
      }
      case 'fittext': { // resizes every box in the view (or the listed ones) so the text fits
        const ids = words.length ? words : Object.keys(scene.nodes);
        const res = ids.map(id => scene.nodes[id] && { id, props: grow(scene.nodes[id]) }).filter(Boolean);
        // lifelines: every header at the same height (the tallest), so the row stays aligned
        const lifes = Object.values(scene.nodes).filter(n => n.kind === 'lifeline');
        if (lifes.length > 1) {
          const top = Math.max(...lifes.map(n => res.find(r => r.id === n.id)?.props.head ?? n.head ?? 50));
          for (const n of lifes) {
            let r = res.find(x => x.id === n.id); if (!r) res.push(r = { id: n.id, props: {} });
            if ((n.head ?? 50) !== top) r.props.head = top; else delete r.props.head;
          }
        }
        return res.filter(x => Object.keys(x.props).length).map(x => ({ op: 'set', ...x }));
      }
      case 'enter': {
        const id = kv.id ?? words[0], target = scene.nodes[id]?.detail;
        if (!target) throw new Error('enter: this shape has no detail view');
        if (target === store.current || !Object.hasOwn(store.boards, target) || isEmpty(store.boards[target]))
          throw new Error(`enter: view "${target}" is empty or missing`);
        return [{ ...switchView(target), via: id, noHistory: true, switched: true }];
      }
      case 'view': case 'visao': {
        const name = words[0];
        if (!name) throw new Error('view: give the view name');
        if (name === store.current) return [];
        return [{ ...switchView(name), noHistory: true, switched: true }];
      }
      case 'tabs': case 'abas': { // leaves the drawings alone (except del); the tab bar belongs to the whole board
        const [action, ...names] = words, hidden = store.hidden || [];
        const must = v => { if (v == null || !Object.hasOwn(store.boards, v)) throw new Error(`tabs: view "${v ?? ''}" does not exist`); return v; };
        const info = (op = { op: 'views' }) => [{ ...op, ...viewInfo(), noHistory: true }];
        if (action === 'show' && names[0] === 'all') { store.hidden = []; return info(); }
        if (!names.length) throw new Error('tabs: use move, hide, show or del and the view name');
        names.forEach(must);
        switch (action) {
          case 'move': {
            const ref = must(kv.before ?? kv.after), name = names[0];
            if (ref === name) return [];
            const order = viewNames().filter(v => v !== name);
            order.splice(order.indexOf(ref) + (kv.before != null ? 0 : 1), 0, name);
            store.order = order;
            return info();
          }
          case 'hide': store.hidden = [...new Set([...hidden, ...names])]; return info();
          case 'show': store.hidden = hidden.filter(v => !names.includes(v)); return info();
          case 'del': {
            const all = viewNames(), left = all.filter(v => !names.includes(v)), at = all.indexOf(store.current);
            if (!left.length) throw new Error('tabs: the board needs at least one view');
            let op;
            if (names.includes(store.current)) {
              const good = left.filter(v => !hidden.includes(v) && !isEmpty(store.boards[v]));
              op = { ...switchView(good.find(v => all.indexOf(v) > at) ?? good.at(-1) ?? left[0]), switched: true };
            }
            for (const v of names) { delete store.boards[v]; histories.delete(v); }
            store.hidden = hidden.filter(v => !names.includes(v));
            if (store.order) store.order = store.order.filter(v => !names.includes(v));
            return info(op);
          }
          default: throw new Error('tabs: use move, hide, show or del');
        }
      }
      case 'say': return [{ op: 'say', text: strs[0] ?? words.join(' ') }];
      case 'tip': case 'dica': return [{ op: 'tip', text: strs[0] ?? words.join(' '), color: kv.color || 'orange' }];
      case 'untip': {
        const w = words[0] || 'all';
        if (w === 'all') return [{ op: 'untip', all: true }];
        const i = Number(w) - 1;
        if (!(scene.tips || [])[i]) throw new Error(`untip: there is no tip ${w}`);
        return [{ op: 'untip', index: i }];
      }
      case 'focus': case 'highlight': visible(words[0]); return [{ op: 'focus', id: words[0], color: kv.color || 'red' }];
      case 'pause': case 'wait': return [{ op: 'pause', ms: Number(words[0] || 600) }];
      case 'layout': {
        if (words.length !== 1 || strs.length) throw new Error('use layout grid or layout flow');
        return [...layout(scene, words[0], kv), { op: 'fit' }];
      }
      case 'fit': return [{ op: 'fit' }];
      // ---- directing: these change where the audience looks, not the drawing ----
      case 'trace': case 'fluxo': { // trace a -> b -> c [color=] : a ball travels along the existing arrows
        const ids = words.filter(w => !ARROWS[w]);
        if (ids.length < 2) throw new Error('trace: give the path, e.g. trace web -> api -> db');
        for (const id of ids) if (!scene.nodes[id]) throw new Error(`trace: node "${id}" does not exist`);
        const hops = []; let lastY = kv.after != null ? Number(kv.after) : -Infinity; // after=<y>: starts below that height
        const es = Object.values(scene.edges);
        for (let i = 1; i < ids.length; i++) {
          const [a, b] = [ids[i - 1], ids[i]];
          const fwd = es.filter(x => x.from === a && x.to === b), back = es.filter(x => x.from === b && x.to === a);
          // sequence diagram: several arrows between the same pair; follow time (the next one below)
          const next = list => list.filter(x => x.y != null && x.y > lastY).sort((p, q) => p.y - q.y)[0];
          const e = next(fwd) || next(back) || fwd[0] || back[0];
          if (e?.y != null) lastY = e.y;
          if (!e) throw new Error(`trace: no arrow between "${a}" and "${b}" (create it with link ${a} -> ${b})`);
          hops.push({ edge: e.id, from: a, to: b });
        }
        return [{ op: 'trace', hops, color: kv.color || 'orange', speed: Number(kv.speed || 1) }];
      }
      case 'spotlight': case 'destaque': {
        if (!words.length || words[0] === 'off') return [{ op: 'spotlight', ids: [] }];
        for (const id of words) if (!scene.nodes[id]) throw new Error(`spotlight: node "${id}" does not exist`);
        for (const id of words) visible(id);
        return [{ op: 'spotlight', ids: spotlightIds(words) }];
      }
      case 'zoom': {
        // Free camera: zoom at=x,y [w=500 h=300] frames any rectangle on the board.
        if (kv.at != null) {
          const [x, y] = String(kv.at).split(',').map(Number), w = Number(kv.w ?? 500), h = Number(kv.h ?? 300);
          if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) throw new Error('zoom: use at=x,y [w=500 h=300]');
          return [{ op: 'zoom', ids: [], box: { x, y, w, h } }];
        }
        if (!words.length || words[0] === 'out') return [{ op: 'fit' }];
        for (const id of words) if (!scene.nodes[id] && !scene.edges[id]) throw new Error(`zoom: "${id}" is neither a shape nor an arrow`);
        for (const id of words) visible(id);
        return [{ op: 'zoom', ids: words }];
      }
      case 'await': case 'aguarda': return [{ op: 'ack', token: Math.random().toString(36).slice(2) }];
      case 'undo': {
        const history = histories.get(store.current);
        const prev = history?.at(-1);
        if (!prev) throw new Error('nothing to undo');
        histories.set(store.current, history.slice(0, -1));
        // A rollback may still need this version if the disk fails.
        const restore = { op: 'scene', scene: structuredClone(prev), noHistory: true };
        return beforeLayout.has(prev) ? [restore, { op: 'fit' }] : [restore];
      }
      default: throw new Error(`unknown command: ${cmd}`);
    }
  }

  function splitLines(text) {
    // splits on newlines and on ';' outside quotes
    const out = [];
    for (const raw of String(text).split(/\r?\n/)) {
      let cur = '', q = false;
      for (let i = 0; i < raw.length; i++) {
        const c = raw[i];
        if (c === '"' && raw[i - 1] !== '\\') q = !q;
        if (c === ';' && !q) { out.push(cur); cur = ''; } else cur += c;
      }
      out.push(cur);
    }
    return out.map(s => s.trim()).filter(s => s && !s.startsWith('#') && !s.startsWith('//'));
  }

  const TRANSIENT = new Set(['focus', 'pause', 'fit', 'trace', 'spotlight', 'zoom', 'ack']);
  function runScript(text) {
    const lines = splitLines(text);
    const ops = [], errors = [];
    const snapshots = new Set(), changed = new Set();
    for (const line of lines) {
      const first = ops.length;
      try {
        const compiled = compile(line);
        for (const op of compiled) {
          validateOp(op);
          if (op.op === 'scene' && !op.switched) snapshots.delete(store.current);
          if (!snapshots.has(store.current) && !op.noHistory && op.op !== 'say' && !TRANSIENT.has(op.op)) {
            snapshot(); snapshots.add(store.current);
          }
          if (op.layout) beforeLayout.add(histories.get(store.current).at(-1));
          apply(op);
          if (!op.switched && !TRANSIENT.has(op.op)) changed.add(store.current);
          delete op.noHistory; ops.push(structuredClone(op));
        }
        ops.splice(first, 0, ...structuredClone(settleMind(ops.slice(first))));
      } catch (e) {
        errors.push(`${line}  →  ${e.message}`);
        // A command meant for the detail view must never edit the origin by mistake.
        if (/^enter(?:\s|$)/i.test(line)) break;
      }
    }
    // On a view change, switchView stores the previous one. The current one is only stored on commit.
    changed.add(store.current);
    for (const name of changed) if (!Object.hasOwn(store.boards, name)) changed.delete(name);
    const issues = changed.size === 1 ? conflicts() : [...changed].flatMap(name =>
      conflicts(name === store.current ? scene : store.boards[name]).map(msg => `[view ${name}] ${msg}`));
    return { ops, ok: !errors.length, errors, conflicts: issues, acks: ops.filter(o => o.op === 'ack').map(o => o.token) };
  }

  function lineSummary(n) {
    if (!validPoints(n.pts)) return ' [invalid line, remove it with del]';
    if (n.pts.length > 24) return ` freehand (${n.pts.length} points)`;
    return ' pts=' + n.pts.map(([a, b]) => `${a + n.x},${b + n.y}`).join(' ') +
      ` style=${n.style} start=${n.start} end=${n.end}`;
  }

  function summary() {
    const ns = Object.values(scene.nodes), es = Object.values(scene.edges);
    const L = [`current view: ${store.current}   (views: ${viewNames().map(v => (store.hidden || []).includes(v) ? v + ' [hidden]' : v).join(', ')})`, `nodes (${ns.length}):`];
    for (const n of ns) L.push(`  ${n.id}  ${n.kind}  "${n.label}"${n.sub ? ` sub="${n.sub}"` : ''}  @${n.x},${n.y}  ${n.w}x${n.h}` +
      `${n.detail ? ' detail=' + n.detail + (!Object.hasOwn(store.boards, n.detail) || isEmpty(store.boards[n.detail]) ? ' (pending)' : '') : ''}` +
      `${n.kind === 'zone' && n.members ? ' around=' + n.members.join(',') + ' pad=' + n.pad : ''}` +
      `${n.kind === 'topic' && n.parent ? ' parent=' + n.parent + (n.side ? ' side=' + n.side : '') : ''}${n.collapsed ? ' [folded branch]' : ''}${n.folded ? ' [hidden]' : ''}` +
      `${n.kind === 'line' ? lineSummary(n) : ''}${n.color && n.color !== 'graphite' ? ' color=' + n.color : ''}${n.fill ? ' fill=' + n.fill : ''}${n.fields.length ? ' fields=' + n.fields.join(';') : ''}`);
    L.push(`edges (${es.length}):`);
    for (const e of es) L.push(`  ${e.id}: ${e.from} ${e.arrow === 'both' ? '<->' : e.arrow === 'none' ? '--' : '->'} ${e.to}` +
      `${e.label ? ` "${e.label}"` : ''}${e.style === 'dashed' ? ' dashed' : ''}${e.route !== 'straight' ? ' route=' + e.route : ''}${e.y != null ? ' y=' + e.y : ''}${e.out ? ' out=' + e.out : ''}${e.in ? ' in=' + e.in : ''}${e.end ? ' end=' + e.end : ''}${e.start ? ' start=' + e.start : ''}`);
    if (scene.caption) L.push(`caption: "${scene.caption}"`);
    (scene.tips || []).forEach((t, i) => L.push(`tip ${i + 1}: ${t.text}`));
    const c = conflicts();
    L.push(c.length ? `conflicts (${c.length}):\n  ${c.join('\n  ')}` : 'conflicts: none');
    return L.join('\n');
  }

  // ---------- waiting for the screen (await) ----------
  // await becomes an 'ack' op at the end of the browser queue; when the screen reaches it, it answers on /ack.
  const waiting = new Map();
  function waitAck(token, ms) {
    return new Promise(resolve => {
      const timer = setTimeout(() => { waiting.delete(token); resolve(false); }, ms);
      waiting.set(token, () => { clearTimeout(timer); waiting.delete(token); resolve(true); });
    });
  }

  function applyEdits(ops) {
    if (ops.length) snapshot();
    for (const op of ops) {
      if (!['add', 'set', 'del'].includes(op.op)) throw new Error('Invalid operation');
      if (op.op === 'add') {
        validateOp(op);
        op.node = normNode(op.node);
      }
      if (op.op === 'del') op.ids = delIds(op.ids);
      reparent(op);
      validateOp(op);
      apply(op);
    }
    return { ok: true, ops: [...settleMind(ops), ...ops] };
  }

  async function handle(req, res, url, send, body) {
    if (req.method === 'POST' && url.pathname === '/title') {
      const title = (await body(req)).trim();
      if (!title || title.length > 60) return send(res, 400, { ok: false, error: 'Use a title of 1 to 60 characters.' });
      return send(res, 200, await serialized(() => commit(() => {
        store.title = title;
        return { ok: true, ops: [{ op: 'title', title }] };
      })));
    }
    if (req.method === 'GET' && url.pathname === '/events') {
      return await serialized(() => {
        if (res.destroyed) return;
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(`data: ${JSON.stringify({ ops: [{ op: 'scene', scene, instant: true, ...viewInfo() }] })}\n\n`);
        clients.add(res);
        const ka = setInterval(() => res.write(': ka\n\n'), 20000);
        res.on('close', () => { clients.delete(res); clearInterval(ka); });
      });
    }
    if (req.method === 'POST' && ['/run', '/ops'].includes(url.pathname)) {
      const data = await body(req);
      const view = url.searchParams.get('view');
      const out = await serialized(() => {
        if ((view !== null || url.pathname === '/ops') && view !== store.current) return null;
        if (url.pathname === '/run') return commit(() => runScript(data));
        const { ops = [], origin } = JSON.parse(data || '{}');
        return commit(() => applyEdits(ops), origin);
      });
      if (!out) return send(res, 409, { ok: false, error: 'The view changed. Try again in the view you want.' });
      if (url.pathname === '/run') {
        out.clients = clients.size;
        const acks = out.acks || []; delete out.acks;
        if (acks.length && clients.size) {
          const ms = Math.min(Number(url.searchParams.get('timeout')) || 120000, 600000);
          out.shown = await waitAck(acks[acks.length - 1], ms);
          if (!out.shown) out.errors = [...out.errors, 'await: the screen did not confirm in time (background tab?)'];
        } else if (acks.length) out.shown = false;
      }
      return send(res, 200, out);
    }
    if (req.method === 'POST' && url.pathname === '/ack') {
      waiting.get(url.searchParams.get('token'))?.();
      return send(res, 200, { ok: true });
    }
    if (url.pathname === '/clients') return send(res, 200, String(clients.size), 'text/plain');
    if (url.pathname === '/scene') return await serialized(() => send(res, 200, summary(), 'text/plain; charset=utf-8'));
    if (url.pathname === '/scene.json') return await serialized(() => send(res, 200, scene));
    return send(res, 405, 'Invalid method');
  }
  return { handle, clientCount: () => clients.size, title: () => store.title || '' };
}
