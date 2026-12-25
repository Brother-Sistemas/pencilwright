// Stands in for the server on the static site: replays recorded drawings and accepts simple edits.
(() => {
  const request = fetch('views.json').then(r => r.json());
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let views, current, stream;
  const start = new URLSearchParams(location.search).get('view') || '02-c4-containers';
  try { localStorage.getItem('pencilwright.theme.main') ?? localStorage.setItem('pencilwright.theme.main', 'whiteboard'); } catch { /* storage unavailable */ }

  const emit = (ops, origin = null) => setTimeout(() => stream?.onmessage?.({ data: JSON.stringify({ ops, origin }) }));
  const find = name => views.find(v => v.name === name);
  const info = name => ({ view: name, views: views.map(v => v.name), hidden: [], empty: [], title: '', detailNavigation: true, tools: false, fold: true });
  function show(view, extra = {}) {
    current = view;
    // the full scene for people who prefer less motion, and when entering a detail; otherwise it draws itself
    if (still || extra.via || extra.instant) return emit([{ op: 'scene', scene: view.scene, switched: true, ...info(view.name), ...extra }, { op: 'fit' }]);
    const [first, ...rest] = view.ops;
    emit([{ ...first, ...info(view.name) }, ...rest]);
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
        const id = JSON.parse(rest.slice(3)), target = find(current.scene.nodes[id]?.detail);
        if (target) show(target, { via: id });
      }
    } else if (String(url).startsWith('/ops')) {
      const { ops, origin } = JSON.parse(body);
      for (const op of ops) {
        if (op.op === 'add') op.node = { id: 'n' + Math.random().toString(36).slice(2), w: 170, h: 100, sub: '', color: 'graphite', fill: '', fields: [], seed: 1, ...op.node };
        if (op.op === 'del') op.ids = [...op.ids, ...Object.values(current.scene.edges).filter(e => op.ids.includes(e.from) || op.ids.includes(e.to)).map(e => e.id)];
      }
      emit(ops, origin ?? null);
    }
    return new Response('{"ok":true}');
  };
  // On the page the wheel scrolls; with Ctrl or Cmd it zooms the board.
  addEventListener('wheel', event => { if (!event.ctrlKey && !event.metaKey) event.stopImmediatePropagation(); }, { capture: true, passive: true });
})();
