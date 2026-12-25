// Stands in for the server on the static site: replays recorded drawings and accepts simple edits.
(() => {
  const request = fetch('views.json').then(r => r.json());
  const layout = import('./layout.js'); // the same mind map layout the server uses
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let views, current, scene, stream;
  const start = new URLSearchParams(location.search).get('view') || '02-c4-containers';
  try { localStorage.getItem('pencilwright.theme.main') ?? localStorage.setItem('pencilwright.theme.main', 'whiteboard'); } catch { /* storage unavailable */ }

  const emit = (ops, origin = null) => setTimeout(() => stream?.onmessage?.({ data: JSON.stringify({ ops, origin }) }));
  const find = name => views.find(v => v.name === name);
  const info = name => ({ view: name, views: views.map(v => v.name), hidden: [], empty: [], title: '', detailNavigation: true, tools: false, fold: true });
  function show(view, extra = {}) {
    current = view;
    scene = structuredClone(view.scene);
    // the full scene for people who prefer less motion, and when entering a detail; otherwise it draws itself
    if (still || extra.via || extra.instant) return emit([{ op: 'scene', scene: view.scene, switched: true, ...info(view.name), ...extra }, { op: 'fit' }]);
    const [first, ...rest] = view.ops;
    emit([{ ...first, ...info(view.name) }, ...rest]);
  }
  // Mirrors applyEdits in board.mjs for the edits the client can make here.
  function edit(ops, mindLayout) {
    const { nodes, edges } = scene, isTopic = id => nodes[id]?.kind === 'topic';
    const apply = op => {
      if (op.op === 'add') nodes[op.node.id] = op.node;
      else if (op.op === 'set') { const items = nodes[op.id] ? nodes : edges; if (items[op.id]) items[op.id] = { ...items[op.id], ...op.props }; }
      else for (const id of op.ids) { delete nodes[id]; delete edges[id]; }
    };
    const touched = ops.some(op => op.op === 'del' ? op.ids.some(isTopic) : op.node?.kind === 'topic' || isTopic(op.id));
    for (const op of ops) {
      if (op.op === 'add') op.node = { id: 'n' + Math.random().toString(36).slice(2), w: 170, h: 100, sub: '', color: op.node.kind === 'topic' ? '' : 'graphite', fill: '', fields: [], seed: 1, ...(op.node.kind === 'topic' ? { parent: '', side: '', order: null } : {}), ...op.node };
      if (op.op === 'del') {
        const ids = new Set(op.ids);
        for (const id of ids) for (const n of Object.values(nodes)) if (isTopic(id) && n.parent === id) ids.add(n.id);
        for (const e of Object.values(edges)) if (ids.has(e.from) || ids.has(e.to)) ids.add(e.id);
        op.ids = [...ids];
      }
      if (op.op === 'set' && isTopic(op.id) && 'parent' in op.props && op.props.parent !== nodes[op.id].parent) op.props = { side: '', color: '', order: null, ...op.props };
      apply(op);
    }
    if (!touched) return ops;
    const moves = [], move = (id, props) => { const op = { op: 'set', id, props, mind: true }; apply(op); moves.push(op); };
    for (const op of ops) for (let p = nodes[(op.node ?? op.props)?.parent]; p; p = nodes[p.parent]) if (p.collapsed) move(p.id, { collapsed: false });
    for (const [id, props] of mindLayout(nodes)) {
      const diff = Object.fromEntries(Object.entries(props).filter(([k, v]) => nodes[id][k] !== v));
      if (!Object.keys(diff).length) continue;
      const own = ops.findLast(op => op.op !== 'del' && (op.node?.id ?? op.id) === id);
      if (!own) { move(id, diff); continue; }
      Object.assign(own.node ?? own.props, diff);
      nodes[id] = { ...nodes[id], ...diff };
    }
    return [...moves, ...ops];
  }
  window.EventSource = class {
    constructor() {
      stream = this;
      request.then(data => {
        views = data;
        this.onopen?.();
        // the client expects an instant scene when it connects
        const blank = { nodes: {}, edges: {}, caption: '', tips: [] };
        emit([{ op: 'scene', scene: blank, instant: true, ...info(find(start) ? start : views[0].name) }]);
        show(find(start) ?? views[0]);
      });
    }
  };
  const real = window.fetch;
  window.fetch = async (url, options) => {
    if (options?.method !== 'POST') return real(url, options);
    const body = String(options.body ?? '');
    if (String(url).startsWith('/run')) {
      const [, command, rest = ''] = /^(\S+)\s*(.*)$/.exec(body) ?? [];
      if (command === 'view' && find(rest)) show(find(rest));
      if (command === 'enter') {
        const id = JSON.parse(rest.slice(3)), target = find(scene.nodes[id]?.detail);
        if (target) show(target, { via: id });
      }
    } else if (String(url).startsWith('/ops')) {
      const { ops, origin } = JSON.parse(body);
      const { mindLayout } = await layout;
      emit(structuredClone(edit(ops, mindLayout)), origin ?? null);
    }
    return new Response('{"ok":true}');
  };
  // On the page the wheel scrolls; with Ctrl or Cmd it zooms the board.
  addEventListener('wheel', event => { if (!event.ctrlKey && !event.metaKey) event.stopImmediatePropagation(); }, { capture: true, passive: true });
})();
