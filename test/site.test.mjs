// The landing page demo replaces the server. Mind map edits must leave the same scene as the real board.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBoard } from '../board.mjs';
import { mindLayout } from '../layout.mjs';

test('the demo arranges mind maps like the board', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pencilwright-demo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const board = createBoard(path.join(dir, 'scene.json'));
  const call = async (method, route, body = '') => {
    let result;
    await board.handle({ method }, {}, new URL(route, 'http://localhost'), (_, status, data) => { result = data; }, async () => body);
    return structuredClone(result);
  };
  await call('POST', '/run', fs.readFileSync(new URL('../gallery/19-mind-map.pencil', import.meta.url), 'utf8'));
  const start = await call('GET', '/scene.json'), name = '19-mind-map';

  const shown = structuredClone(start.nodes);
  const window = { fetch: async () => ({ json: async () => [{ name, ops: [], scene: start }] }) };
  const source = fs.readFileSync(new URL('../site/demo.js', import.meta.url), 'utf8').replace("import('./layout.js')", 'Promise.resolve(module)');
  assert.ok(source.includes('Promise.resolve(module)'));
  new Function('window', 'fetch', 'matchMedia', 'location', 'localStorage', 'addEventListener', 'module', source)(
    window, window.fetch, () => ({ matches: true }), { search: '?view=' + name }, { getItem: () => '' }, () => {}, { mindLayout });
  const stream = new window.EventSource();
  await new Promise(done => setTimeout(done, 30));
  stream.onmessage = event => {
    for (const op of JSON.parse(event.data).ops) {
      if (op.op === 'add') shown[op.node.id] = op.node;
      if (op.op === 'set') Object.assign(shown[op.id], op.props);
      if (op.op === 'del') for (const id of op.ids) delete shown[id];
    }
  };
  const set = (id, props) => [{ op: 'set', id, props }];
  const steps = {
    fold: set('orders', { collapsed: true }),
    'fold the center': set('center', { collapsed: true }),
    'unfold the center': set('center', { collapsed: false }),
    unfold: set('orders', { collapsed: false }),
    rename: set('cart', { label: 'a much longer shopping cart' }),
    'fold before moving': set('payments', { collapsed: true }),
    'move into a folded branch': set('cart', { parent: 'payments' }),
    drag: set('center', { x: 100, y: 50 }),
    add: [{ op: 'add', node: { id: 'refund', kind: 'topic', label: 'refund', parent: 'payments' } }],
    delete: [{ op: 'del', ids: ['orders'] }],
  };
  const places = nodes => Object.fromEntries(Object.values(nodes).map(({ id, x, y, w, h, parent, side, color, order, level, collapsed = false, folded = false }) =>
    [id, { x, y, w, h, parent, side, color, order, level, collapsed, folded }]).sort());
  for (const [step, ops] of Object.entries(steps)) {
    await call('POST', '/ops?view=' + name, JSON.stringify({ ops }));
    await window.fetch('/ops', { method: 'POST', body: JSON.stringify({ ops }) });
    await new Promise(done => setTimeout(done, 5));
    assert.deepEqual(places(shown), places((await call('GET', '/scene.json')).nodes), step);
  }
});
