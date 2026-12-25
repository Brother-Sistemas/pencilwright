import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { dataDir, resolveSession } from '../sessions.mjs';
import { layout, layoutMetrics } from '../layout.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { edgePath, lint, neighbors, obstacleIndex, segHits } from '../public/geom.js';

const root = fileURLToPath(new URL('../', import.meta.url));
async function start(t, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pencilwright-test-'));
  fs.mkdirSync(path.join(dir, 'public'));
  for (const name of ['server.mjs', 'board.mjs', 'layout.mjs', 'sessions.mjs', 'images.mjs', 'mcp.mjs', 'pencilwright.mjs', 'lousa.mjs', 'public/geom.js', 'public/package.json'])
    fs.copyFileSync(path.join(root, name), path.join(dir, name));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: dir, env: { ...process.env, PENCILWRIGHT_PORT: '0', PENCILWRIGHT_DATA: dir }, windowsHide: true,
  });
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      const exit = once(child, 'exit');
      child.kill();
      await exit;
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const line = await new Promise((resolve, reject) => {
    child.stdout.once('data', resolve);
    child.once('exit', code => reject(new Error('Server exited with code ' + code)));
    child.once('error', reject);
  });
  const base = 'http://127.0.0.1:' + String(line).trim().split(':').pop();
  const post = (body, route = '/run') => fetch(base + route, { method: 'POST', body });
  return {
    base, post, dir, pid: child.pid,
    run: async script => (await post(script)).json(),
    scene: async () => (await fetch(base + '/scene.json')).json(),
    disk: (name = 'scene.json') => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')),
  };
}

test('identity follows the conversation, not the turn number', () => {
  const env = { CODEX_THREAD_ID: 'a' };
  const first = resolveSession({ env });
  assert.equal(first, resolveSession({ env: {}, meta: { threadId: 'a' } }));
  assert.notEqual(first, resolveSession({ env, meta: { threadId: 'b' } }));
  assert.notEqual(first, resolveSession({ env: { CLAUDE_CODE_SESSION_ID: 'a' } }));
  assert.equal(first, resolveSession({ env: {}, meta: { 'x-codex-turn-metadata': '{"thread_id":"a","turn_id":5}' } }));
  assert.equal(resolveSession({ env: {}, cli: true }), 'main');
  assert.equal(resolveSession({ env, session: 'lesson' }), 'lesson');
  assert.throws(() => resolveSession({ env, session: '../lesson' }));
});

test('two MCP processes and two conversations in one process never mix boards', async t => {
  const { base, dir, scene } = await start(t);
  function connect(name) {
    const env = { ...process.env, PENCILWRIGHT_PORT: new URL(base).port, PENCILWRIGHT_NO_OPEN: '1' };
    for (const k of ['CODEX_THREAD_ID', 'CODEX_SESSION_ID', 'CLAUDE_CODE_SESSION_ID', 'PENCILWRIGHT_SESSION', 'LOUSA_SESSION']) delete env[k];
    const child = spawn(process.execPath, [path.join(dir, 'mcp.mjs')], { env, windowsHide: true });
    const lines = createInterface({ input: child.stdout });
    t.after(() => child.kill());
    let id = 0;
    return async (script, threadId, session) => {
      const send = async (method, params) => {
        const pending = once(lines, 'line', { signal: AbortSignal.timeout(5000) });
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
        return JSON.parse((await pending)[0]).result;
      };
      if (!id) await send('initialize', { clientInfo: { name } });
      const result = await send('tools/call', { name: script ? 'draw' : 'scene', arguments: { script, session }, _meta: { threadId } });
      assert.ok(!result.isError, result.content[0].text);
      return result.content[0].text;
    };
  }
  const a = connect('codex'), b = connect('claude-code'), c = connect('claude-code');
  await Promise.all([a('add box x "One"', 't1'), b('add box x "Two"'), c('add box x "Three"')]);
  await a('add box x "Four"', 't2');
  assert.match(await a(null, 't1'), /"One"/);
  assert.match(await a(null, 't2'), /"Four"/);
  assert.match(await b(), /"Two"/);
  assert.match(await c(), /"Three"/);
  await a('add box x "Shared"', 't1', 'lesson');
  assert.match(await b(null, null, 'lesson'), /"Shared"/);
  assert.match(await b(), /"Two"/);
  assert.deepEqual((await scene()).nodes, {});
});

test('sessions keep SSE, confirmations, edits, history, title and storage apart', async t => {
  const { base, post, dir } = await start(t);
  const a = '/s/blue', b = '/s/green';
  const read = async id => (await fetch(base + id + '/scene.json')).json();
  const reader = (await fetch(base + a + '/events')).body.getReader();
  const event = async () => JSON.parse(new TextDecoder().decode((await reader.read()).value).slice(6)).ops;
  await event();
  const other = await (await post('add box x "Green"; await', b + '/run')).json();
  assert.equal(other.shown, false);
  let done = false;
  const pending = post('add box x "Blue"; await', a + '/run?timeout=4000').then(r => { done = true; return r.json(); });
  const [add, ack] = await event();
  assert.equal(add.node.label, 'Blue');
  await post('', b + '/ack?token=' + ack.token);
  await post('view other; add box x "Other"; undo; view architecture', b + '/run');
  assert.equal(done, false);
  await post('', a + '/ack?token=' + ack.token);
  assert.equal((await pending).shown, true);
  await reader.cancel();
  await post(JSON.stringify({ ops: [{ op: 'set', id: 'x', props: { x: 99 } }] }), a + '/ops?view=architecture');
  assert.equal((await read(a)).nodes.x.x, 99);
  assert.notEqual((await read(b)).nodes.x.x, 99);
  await post('undo', a + '/run');
  await post('My lesson', a + '/title');
  const list = await (await fetch(base + '/sessions')).json();
  assert.equal(list.find(x => x.id === 'blue').title, 'My lesson');
  assert.equal((await read(b)).nodes.x.label, 'Green');
  const file = fs.readFileSync(path.join(dir, 'sessions', 'board-blue.json'), 'utf8');
  assert.equal(JSON.parse(file).boards.architecture.nodes.x.label, 'Blue');
  assert.equal(fs.existsSync(path.join(dir, 'scene.json')), false);
  assert.equal((await post('clear', '/s/a%2Fb/run')).status, 400);
});

test('20 concurrent writes preserve the scene and the previous backup', async t => {
  const { run, scene, disk } = await start(t);
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) =>
    run('tip "' + i + 'ç'.repeat((20 - i) * 300) + '"')));
  assert.ok(results.every(r => r.ok));
  const final = await scene();
  assert.equal(final.tips.length, 20);
  assert.ok(final.tips.every(tip => !tip.text.includes('�')));
  assert.deepEqual(disk().boards.architecture, final);
  assert.deepEqual(disk('scene.json.bak').boards.architecture.tips, final.tips.slice(0, -1));
});

test('effects reuse conflicts and write nothing, but the caption persists', async t => {
  const { run, scene, disk, post, dir, base } = await start(t);
  const first = await run('add box a at=0,0; add box b at=10,0; link a -> b');
  assert.ok(first.conflicts.length);
  const modified = () => fs.statSync(path.join(dir, 'scene.json'), { bigint: true }).mtimeNs;
  const before = modified();
  const shown = await run('focus a; zoom b; spotlight a; trace a -> b; fit; pause 200');
  assert.deepEqual(shown.conflicts, first.conflicts);
  assert.equal(modified(), before);
  await run('say "saved"');
  assert.equal(disk().boards.architecture.caption, 'saved');
  const edit = { ops: [{ op: 'set', id: 'b', props: { x: 450 } }] };
  assert.ok((await post(JSON.stringify(edit), '/ops?view=architecture')).ok);
  assert.deepEqual((await run('fit')).conflicts, []);
  assert.match(await (await fetch(base + '/scene')).text(), /conflicts: none/);
  for (const cmd of ['undo', 'view other', 'view architecture', 'del a', 'undo', 'clear', 'undo']) {
    const r = await run(cmd);
    assert.ok(r.ok);
    assert.deepEqual(r.conflicts, lint(await scene()), cmd);
  }
});

test('history shares items without changing earlier versions', async t => {
  const { run, scene } = await start(t);
  await run('add class a fields="name;id"; add db b; link a -> b id=e; tip "original"');
  const original = await scene();
  await run('set a fields="total"; set e "changed"; untip all; tip "new"');
  const second = await scene();
  await run('move a 100,300; del b; tip "another"');
  await run('undo');
  assert.deepEqual(await scene(), second);
  await run('undo');
  assert.deepEqual(await scene(), original);
});

test('a failed undo preserves history and frees the queue', async t => {
  const { run, scene, pid, dir } = await start(t);
  await run('add box a');
  const prev = await scene();
  await run('set a "fresh"');
  const tmp = path.join(dir, 'scene.json.' + pid + '.tmp');
  fs.mkdirSync(tmp);
  assert.equal((await run('undo; del a')).ok, false);
  assert.equal((await scene()).nodes.a.label, 'fresh');
  fs.rmdirSync(tmp);
  assert.ok((await run('undo')).ok);
  assert.deepEqual(await scene(), prev);
});

test('the fast rejection respects borders and obstacles in the way', () => {
  const box = { x: 10, y: 10, w: 100, h: 60 };
  assert.equal(segHits([-10, 13], [150, 13], box), true);
  assert.equal(segHits([150, 12], [-10, 12], box), false);
  assert.equal(segHits([30, 100], [30, -20], box), true);
  const boxes = new Map([['a', { ...box, id: 'a' }], ['b', { ...box, id: 'b', x: 500 }]]);
  const edge = { from: 'a', to: 'b' };
  assert.equal(edgePath(edge, boxes).pts.length, 2);
  boxes.set('c', { ...box, id: 'c', x: 250 });
  const path = edgePath(edge, boxes);
  assert.ok(path.pts.length > 2);
  assert.deepEqual(path.hits, []);
});

test('the spatial index keeps routes and conflict order', () => {
  const boxes = new Map();
  for (let i = 0; i < 100; i++) boxes.set(i, {
    id: i, kind: i % 17 ? 'box' : 'zone', x: (i % 10 - 5) * 245, y: (Math.floor(i / 10) - 5) * 190,
    w: i % 7 ? 170 : 360, h: i % 9 ? 90 : 300,
  });
  const index = obstacleIndex(boxes);
  assert.ok(index);
  for (let i = 0; i < 100; i++) {
    const e = { from: i, to: (i + 45) % 100, route: i % 2 ? 'elbow' : 'straight' };
    assert.deepEqual(edgePath(e, boxes, index), edgePath(e, boxes));
  }
  boxes.get(1).w = 1e7;
  assert.equal(obstacleIndex(boxes), null);
});

test('truncated JSON is recovered from the backup without losing the good copy', async t => {
  const backup = { nodes: {}, edges: {}, caption: 'saved', tips: [] };
  const { scene, run, disk } = await start(t, {
    'scene.json': '{', 'scene.json.bak': JSON.stringify(backup),
  });
  assert.deepEqual(await scene(), backup);
  await run('say "new"');
  assert.deepEqual(disk('scene.json.bak').boards.architecture, backup);
});

test('with no valid copy the server refuses to start', async t => {
  await assert.rejects(start(t, { 'scene.json': '{', 'scene.json.bak': '{}' }), /exited with code 1/);
});

test('a failed write rolls back memory and history', async t => {
  const { dir, pid, run, scene, disk } = await start(t);
  await run('add box a');
  const tmp = path.join(dir, 'scene.json.' + pid + '.tmp');
  fs.mkdirSync(tmp);
  assert.equal((await run('clear')).ok, false);
  assert.ok((await scene()).nodes.a);
  assert.ok(disk().boards.architecture.nodes.a);
  fs.rmdirSync(tmp);
  await run('undo');
  assert.deepEqual((await scene()).nodes, {});
});

test('SSE keeps the position and label of each step', async t => {
  const { base, run } = await start(t);
  const reader = (await fetch(base + '/events')).body.getReader();
  await reader.read();
  await run('add box a at=0,0; pause 1000; move a 500,0; add box b; link a -> b "1" id=e; set e "2"');
  const { ops } = JSON.parse(new TextDecoder().decode((await reader.read()).value).slice(6));
  await reader.cancel();
  assert.equal(ops[0].node.x, 0);
  assert.equal(ops[2].props.x, 500);
  assert.equal(ops[4].edge.label, '1');
  assert.equal(ops[5].props.label, '2');
});

test('undo is per view, even within one script', async t => {
  const { run, scene } = await start(t);
  await run('add box a; view B; add box b; view architecture; add box c');
  assert.ok((await run('undo')).ok);
  assert.deepEqual((await scene()).nodes, {});
  await run('view B');
  assert.ok((await scene()).nodes.b);
  assert.ok((await run('undo')).ok);
  assert.deepEqual((await scene()).nodes, {});
});

test('a stale screen cannot change another view with the same ID', async t => {
  const { run, post, scene } = await start(t);
  await run('add box a; view B; add box a');
  const del = JSON.stringify({ ops: [{ op: 'del', ids: ['a'] }] });
  for (const route of ['/ops', '/ops?view=architecture'])
    assert.equal((await post(del, route)).status, 409);
  assert.equal((await post('clear', '/run?view=architecture')).status, 409);
  assert.ok((await scene()).nodes.a);
  assert.equal((await post(del, '/ops?view=B')).status, 200);
  assert.deepEqual((await scene()).nodes, {});
});

test('invalid coordinates and sizes do not change the scene', async t => {
  const { run, scene, post } = await start(t);
  await run('add box a at=-10,20');
  const before = await scene();
  for (const cmd of ['add box b at=10', 'move a by=1,', 'move a abc,2', 'set a h=-1',
    'set a x=NaN', 'add box b w=Infinity', 'link a -> a y=foo', 'pause xyz'])
    assert.equal((await run(cmd)).applied, 0, cmd);
  const res = await post(JSON.stringify({ ops: [{ op: 'set', id: 'a', props: { y: null } }] }), '/ops?view=architecture');
  assert.equal(res.ok, false);
  assert.deepEqual(await scene(), before);
});

test('elbow keeps orthogonal segments even when the diagonal is clear', () => {
  const boxes = new Map([['a', { id: 'a', x: 0, y: 0, w: 160, h: 80 }],
    ['b', { id: 'b', x: 450, y: 220, w: 160, h: 80 }]]);
  const { pts } = edgePath({ from: 'a', to: 'b', route: 'elbow' }, boxes);
  assert.ok(pts.length >= 3);
  assert.ok(pts.slice(1).every(([x, y], i) => x === pts[i][0] || y === pts[i][1]));
});

test('trace follows existing arrows either way and rejects a path without one', async t => {
  const { run } = await start(t);
  await run('add box a; add box b right-of=a; add box c right-of=b; link a -> b id=ab; link c -> b id=cb');
  const ok = await run('trace a -> b -> c');
  assert.equal(ok.ok, true);
  const bad = await run('trace a -> c');
  assert.equal(bad.ok, false);
  assert.match(bad.errors[0], /no arrow between "a" and "c"/);
  assert.equal((await run('trace a -> x')).ok, false);
});

test('trace, spotlight and zoom stay out of undo', async t => {
  const { run, scene } = await start(t);
  await run('add box a; add box b right-of=a; link a -> b');
  await run('add box c below=a');
  assert.ok((await run('trace a -> b; spotlight a b; zoom a; spotlight off; zoom out')).ok);
  await run('undo');
  const s = await scene();
  assert.ok(s.nodes.a && s.nodes.b && !s.nodes.c);
});

test('await only answers after the screen confirms', async t => {
  const { base, run } = await start(t);
  const reader = (await fetch(base + '/events')).body.getReader();
  await reader.read();
  let done = false;
  const pending = run('add box a; await').then(r => { done = true; return r; });
  const { ops } = JSON.parse(new TextDecoder().decode((await reader.read()).value).slice(6));
  const ack = ops.find(o => o.op === 'ack');
  assert.ok(ack);
  await new Promise(r => setTimeout(r, 150));
  assert.equal(done, false);
  await fetch(base + '/ack?token=' + ack.token, { method: 'POST' });
  const r = await pending;
  await reader.cancel();
  assert.equal(r.shown, true);
});

test('await with no screen connected answers right away', async t => {
  const { run } = await start(t);
  const r = await run('add box a; await');
  assert.equal(r.ok, true);
  assert.equal(r.shown, false);
});

test('trace in a sequence follows time when a pair has several arrows', async t => {
  const { base, run } = await start(t);
  await run('add lifeline h; add lifeline r right-of=h; link h -> r "query" y=100 id=q; link r -> h "no" y=150 id=n; link h -> r "saved" y=300 id=s');
  const reader = (await fetch(base + '/events')).body.getReader();
  await reader.read();
  await run('trace h -> r -> h -> r');
  const { ops } = JSON.parse(new TextDecoder().decode((await reader.read()).value).slice(6));
  assert.deepEqual(ops[0].hops.map(h => h.edge), ['q', 'n', 's']);
  await run('trace h -> r after=200');
  const next = JSON.parse(new TextDecoder().decode((await reader.read()).value).slice(6));
  await reader.cancel();
  assert.equal(next.ops[0].hops[0].edge, 's');
});

test('sequence: labels avoid dashed lines and arrows; lint reports what does not fit', () => {
  const life = (id, x) => ({ id, kind: 'lifeline', x, y: 0, w: 160, h: 700, head: 60, label: id });
  const msg = (id, from, to, y, label) => ({ id, from, to, y, label, arrow: 'end' });
  const nodes = { a: life('a', 0), b: life('b', 250), c: life('c', 500),
    cap: { id: 'cap', kind: 'text', x: 40, y: 640, w: 500, h: 30, label: 'caption' } };
  const base = { nodes, edges: {
    m1: msg('m1', 'a', 'b', 120, 'short'),
    m2: msg('m2', 'a', 'c', 180, 'passes b'),
    m3: msg('m3', 'a', 'a', 240, 'loop'),
    m4: msg('m4', 'a', 'b', 262, 'right below the loop'),
    m5: msg('m5', 'a', 'b', 340, 'a label far too long to fit between two lifelines that are neighbors'),
  } };
  const out = lint(base);
  assert.ok(out.some(s => s.includes('cap covers lifeline a')), out.join('\n'));
  assert.ok(out.some(s => s.startsWith('cramped messages') && s.includes('a->a') && s.includes('a->b')), out.join('\n'));
  assert.ok(out.some(s => s.includes('label "a label far') && s.includes('lifeline')), out.join('\n'));
  assert.ok(!out.some(s => s.includes('"short"') || s.includes('"passes b"')), out.join('\n'));
});

test('loop, arrowheads and free line', async t => {
  const { run, scene } = await start(t);
  const r = await run([
    'add box a at=100,100; add box b at=500,100',
    'link a -> a "retry" id=loop',
    'link a -> b id=ab end=filled-diamond start=zero-many',
    'line axis 100,400 700,400 "time" arrow',
    'line signal 100,300 200,300 200,260 400,260 dashed',
  ].join('\n'));
  assert.equal(r.ok, true, r.errors.join('\n'));
  const s = await scene();
  assert.deepEqual([s.edges.ab.end, s.edges.ab.start], ['filled-diamond', 'zero-many']);
  assert.deepEqual({ x: s.nodes.axis.x, y: s.nodes.axis.y, end: s.nodes.axis.end }, { x: 100, y: 400, end: 'arrow' });
  assert.deepEqual(s.nodes.signal.pts, [[0, 40], [100, 40], [100, 0], [300, 0]]);
  // the line collides with nothing and the loop crosses no boxes
  assert.deepEqual(r.conflicts, []);
  assert.equal((await run('link a -> b end=arrowish')).ok, false);
  assert.equal((await run('link a -> axis')).ok, false);
  assert.equal((await run('line x 10,10')).ok, false);
  const loop = edgePath(s.edges.loop, new Map(Object.values(s.nodes).map(n => [n.id, { ...n }])));
  assert.ok(loop.pts.length === 5 && loop.pts[0][1] < 100);
});

test('lines need points on every entry path and keep their marks in the summary', async t => {
  const { base, run, post, scene } = await start(t);
  await run('add box a; line axis 0,10 100,10 dashed start=one end=zero-many');
  const before = await scene();
  for (const cmd of ['add line x', 'add traco x', 'set a kind=line', 'set axis pts=x'])
    assert.equal((await run(cmd)).ok, false, cmd);
  const bad = await post(JSON.stringify({ ops: [{ op: 'add', node: { id: 'x', kind: 'line' } }] }), '/ops?view=architecture');
  assert.equal(bad.ok, false);
  assert.deepEqual(await scene(), before);
  assert.match(await (await fetch(base + '/scene')).text(), /pts=0,10 100,10 style=dashed start=one end=zero-many/);
});

test('loops on one state take different corners before growing', async t => {
  const { run, scene } = await start(t);
  await run('add box a;' + 'link a -> a;'.repeat(5));
  const s = await scene(), boxes = new Map(Object.entries(s.nodes)), edges = Object.values(s.edges);
  const nb = neighbors(edges, boxes);
  const paths = edges.map(e => edgePath(e, boxes, null, nb).pts);
  assert.equal(new Set(paths.slice(0, 4).map(p => p[2].join())).size, 4);
  assert.equal(new Set(paths.map(p => JSON.stringify(p))).size, 5);
});

test('ports keep their face and relative height after move and resize', async t => {
  const { run, scene, base } = await start(t);
  await run('add box a at=0,0; add box b at=600,0; add box wall at=300,0');
  const plain = await scene();
  for (const cmd of ['link a -> b out=left:101', 'link a -> b in=side', 'link a -> a out=right', 'link a -> b in=left y=90'])
    assert.equal((await run(cmd)).ok, false, cmd);
  assert.deepEqual(await scene(), plain);
  const r = await run('link a -> b id=ab out=right:25 in=left:75 end=triangle; move a by=10,20; set a h=120');
  assert.deepEqual(r.errors, []);
  const s = await scene(), boxes = new Map(Object.entries(s.nodes));
  const path = edgePath(s.edges.ab, boxes);
  assert.deepEqual(path.pts[0], [177, 50]);
  assert.deepEqual(path.pts.at(-1), [593, 60]);
  assert.deepEqual(path.hits, []);
  assert.match(await (await fetch(base + '/scene')).text(), /out=right:25 in=left:75/);
  assert.equal((await run('set ab in=bad')).ok, false);
  assert.equal((await run('set ab out=auto in=auto')).ok, true);
  assert.deepEqual(edgePath((await scene()).edges.ab, boxes).pts, edgePath({ from: 'a', to: 'b' }, boxes).pts);
});

test('16 face combinations on both axes keep clear orthogonal segments', () => {
  const sides = ['left', 'right', 'top', 'bottom'];
  for (const [x, y] of [[350, 0], [0, 220], [220, 0]]) {
    const boxes = new Map([['a', { id: 'a', x: 0, y: 0, w: 160, h: 80 }], ['b', { id: 'b', x, y, w: 160, h: 80 }]]);
    for (const out of sides) for (const input of sides) {
      const { pts, hits } = edgePath({ from: 'a', to: 'b', out, in: input }, boxes);
      assert.deepEqual(hits, []);
      for (let i = 1; i < pts.length; i++)
        assert.ok((pts[i][0] === pts[i - 1][0]) !== (pts[i][1] === pts[i - 1][1]));
    }
  }
});

test('level layout arranges branches, keeps shapes and undoes in one step', async t => {
  const { run, scene } = await start(t);
  await run('add terminator done; add io a; add usecase b; add box root; link root -> a; link root -> b; link a -> done; link b -> done');
  const original = await scene();
  for (const dir of ['right', 'down']) {
    const result = await run('layout flow dir=' + dir);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.conflicts, []);
    const { nodes, edges } = await scene();
    assert.deepEqual(edges, original.edges);
    assert.deepEqual([nodes.done.kind, nodes.a.kind, nodes.b.kind], ['terminator', 'io', 'usecase']);
    const k = dir === 'right' ? 'x' : 'y';
    for (const { from, to } of Object.values(edges)) assert.ok(nodes[from][k] < nodes[to][k]);
    assert.equal((await run('layout flow dir=' + dir)).applied, 1); // just the fit
    await run('undo');
    assert.deepEqual(await scene(), original);
  }
});

test('layout rejects cycles and manual coordinates without mutating; grid accepts cycles', async t => {
  const { run, scene } = await start(t);
  await run('add box a; add actor b; add db c; link a -> b; link b -> a');
  const original = await scene();
  for (const cmd of ['layout flow', 'layout flow dir=up', 'layout grid cols=0', 'layout grid gap=-1', 'layout grid foo=2']) {
    assert.equal((await run(cmd)).ok, false);
    assert.deepEqual(await scene(), original);
  }
  assert.deepEqual((await run('layout grid cols=2 gap=90')).conflicts, []);
  const { a, b, c } = (await scene()).nodes;
  assert.equal(c.x, a.x);
  assert.equal(c.y, b.y + b.h + 30 + 90);
  for (const cmd of ['add zone z at=0,0', 'line l 0,0 20,0', 'add lifeline p', 'link a -> b y=150']) {
    await run(cmd);
    const before = await scene();
    assert.equal((await run('layout grid')).ok, false);
    assert.deepEqual(await scene(), before);
    await run('undo');
  }
});

test('an aligned elbow avoids useless bends but still goes around obstacles', () => {
  const a = { id: 'a', x: 0, y: 0, w: 160, h: 80 };
  const boxes = new Map([['a', a], ['b', { ...a, id: 'b', x: 600 }]]);
  const e = { from: 'a', to: 'b', route: 'elbow' };
  assert.deepEqual(edgePath(e, boxes).pts, [[167, 40], [593, 40]]);
  boxes.set('c', { ...a, id: 'c', x: 300 });
  const detour = edgePath(e, boxes);
  assert.ok(detour.pts.length > 2);
  assert.deepEqual(detour.hits, []);
});

test('the diagonal leaves the diamond and ellipse outline with 7px of clearance', () => {
  for (const kind of ['diamond', 'usecase']) {
    const a = { id: 'a', kind, x: 0, y: 0, w: 100, h: 100 };
    const b = { ...a, id: 'b', x: 200, y: 200 };
    const { pts } = edgePath({ from: 'a', to: 'b' }, new Map([['a', a], ['b', b]]));
    const distance = Math.hypot(pts[0][0] - 50, pts[0][1] - 50);
    assert.ok(Math.abs(distance - (kind === 'diamond' ? 50 / Math.SQRT2 : 50) - 7) < 1e-6);
  }
});

async function readEffects(base, run, script) {
  const reader = (await fetch(base + '/events')).body.getReader();
  try {
    await reader.read();
    const result = await run(script);
    assert.ok(result.ok, result.errors.join('\n'));
    assert.ok(result.applied);
    return JSON.parse(new TextDecoder().decode((await reader.read()).value).slice(6)).ops;
  } finally { await reader.cancel(); }
}

test('the whole gallery and the automatic sequence variant pass on an isolated server', async t => {
  const { run, scene, base } = await start(t);
  const dir = path.join(root, 'gallery');
  const examples = fs.readdirSync(dir).filter(f => f.endsWith('.pencil'));
  assert.ok(examples.length >= 25);
  for (const name of examples) {
    const script = fs.readFileSync(path.join(dir, name), 'utf8');
    const result = await run(script);
    assert.deepEqual([...result.errors, ...result.conflicts], [], name);
    const s = await scene();
    // Fixed set, so a new refusal cannot pass as a manual example. 21 is out ("try again" is a cycle), so is 24 (in gitflow position means branch and time), and 19 is a native mind map that arranges itself.
    if (/^(01|02|03|05|06|07|10|11|13|16|17|18|25)-/.test(name)) {
      for (const dir of ['right', 'down']) {
        const copy = structuredClone(s);
        for (const op of layout(copy, 'flow', { dir })) Object.assign(copy.nodes[op.id], op.props);
        assert.deepEqual(layoutMetrics(copy), { count: 0, issues: 0 }, name + ' ' + dir);
        assert.deepEqual(layout(copy, 'flow', { dir }), [], name + ' must be stable');
      }
    }
    for (const z of Object.values(s.nodes).filter(n => n.members)) {
      const [spot] = await readEffects(base, run, 'spotlight ' + z.id);
      assert.deepEqual(spot.ids, [z.id, ...z.members]);
    }
    if (name === '09-sequence.pencil') {
      const auto = await run(script.replace(/y=\d+/g, 'y=auto').replaceAll('h=720', 'h=180'));
      assert.deepEqual([...auto.errors, ...auto.conflicts], []);
      const variant = await scene();
      assert.deepEqual(Object.values(variant.edges).map(e => e.y), [170, 230, 290, 376, 436, 496, 556, 616, 676]);
      assert.deepEqual([...new Set(Object.values(variant.nodes).filter(n => n.kind === 'lifeline').map(n => n.h))], [656]);
    }
  }
});

test('y=auto accounts for headers, manual messages and loops, and preserves trace order and undo', async t => {
  const { base, run, scene } = await start(t);
  await run('add lifeline a at=0,10 h=140; add lifeline b at=300,20 h=160; set b head=80');
  const initial = await scene();
  for (const script of ['link a -> b y=auto step=39', 'link a -> b y=auto out=right', 'link a -> b y=auto end=wrong']) {
    assert.equal((await run(script)).applied, 0);
    assert.deepEqual(await scene(), initial);
  }
  const ops = await readEffects(base, run, 'link a -> b y=auto id=q; link b -> b y=260 id=loop; link b -> a y=auto step=50 id=r; trace a -> b -> b -> a');
  assert.deepEqual(ops.filter(op => op.edge).map(op => op.edge.y), [160, 260, 336]);
  assert.deepEqual(ops.at(-1).hops.map(h => h.edge), ['q', 'loop', 'r']);
  assert.equal((await scene()).nodes.a.h, 366);
  await run('undo');
  assert.deepEqual(await scene(), initial);
});

test('a conflict between parallel messages names both IDs and a fix that works', async t => {
  const { run, scene } = await start(t);
  await run('add lifeline a; add lifeline b right-of=a');
  const r = await run('link a -> b y=240 id=first; link a -> b y=245 id=second');
  assert.match(r.conflicts[0], /id=first.*id=second.*set second y=auto/);
  const fixed = await run('set second y=auto');
  assert.deepEqual([...fixed.errors, ...fixed.conflicts], []);
  assert.equal((await scene()).edges.second.y, 300);
});

test('linked zones persist and expand nested members without capturing neighbors or reused IDs', async t => {
  const { base, run, scene, disk } = await start(t);
  await run('add box a at=0,0; add box b at=600,0; add box c at=300,0; add zone z around=a,b pad=50; add zone group around=z');
  const saved = disk();
  const fresh = await start(t, { 'scene.json': JSON.stringify(saved) });
  assert.match(await (await fetch(fresh.base + '/scene')).text(), /around=a,b pad=50/);
  const [s] = await readEffects(fresh.base, fresh.run, 'spotlight group a');
  assert.deepEqual(s.ids, ['group', 'a', 'z', 'b']);
  assert.equal((await run('move z around=group')).applied, 0);
  await run('move z around=a,c');
  assert.deepEqual((await scene()).nodes.z.members, ['a', 'c']);
  await run('undo');
  await run('del b; add box b at=600,0');
  const [spot] = await readEffects(base, run, 'spotlight z');
  assert.deepEqual(spot.ids, ['z', 'a']);
  await run('undo');
  assert.deepEqual((await scene()).nodes.z.members, ['a', 'b']);
});

test('spotlight on a free zone uses full containment and does not change the scene', async t => {
  const { base, run, scene } = await start(t);
  await run('add zone manual at=0,0 w=400 h=300; add box a at=50,50; add box b at=350,50');
  const before = await scene();
  const [spot, off] = await readEffects(base, run, 'spotlight manual; spotlight off');
  assert.deepEqual(spot.ids, ['manual', 'a']);
  assert.deepEqual(off.ids, []);
  assert.deepEqual(await scene(), before);
});

test('conflicts name the earlier view even when the script ends in another', async t => {
  const { run } = await start(t);
  const r = await run('view A; add box a at=0,0; add box b at=0,0; view B; add box a');
  assert.deepEqual(r.conflicts, ['[view A] overlap: a and b']);
  const fixed = await run('view A; move b 300,0; view B');
  assert.deepEqual(fixed.conflicts, []);
});

// Raw request: fetch does not allow changing Host, which is exactly what DNS rebinding does.
function raw(base, route, { method = 'GET', headers = {}, body } = {}) {
  const { hostname, port } = new URL(base);
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname, port, path: route, method, headers }, res => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', c => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, data }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

test('the old variable, CLI, board and header names still work', async t => {
  assert.equal(resolveSession({ env: { LOUSA_SESSION: 'older' } }), 'older');
  assert.equal(resolveSession({ env: { LOUSA_SESSION: 'older', PENCILWRIGHT_SESSION: 'newer' } }), 'newer');
  assert.equal(resolveSession({ session: 'principal' }), 'main');
  const { base, dir } = await start(t);
  const headers = (await fetch(base + '/clients')).headers;
  assert.equal(headers.get('x-lousa-session'), 'main');
  assert.equal(headers.get('x-pencilwright-session'), 'main');
  const env = { ...process.env, LOUSA_PORT: new URL(base).port };
  for (const k of ['PENCILWRIGHT_PORT', 'PENCILWRIGHT_SESSION', 'LOUSA_SESSION']) delete env[k];
  const cli = spawn(process.execPath, ['lousa.mjs', '--session', 'lesson', '--scene'], { cwd: dir, env, windowsHide: true });
  let out = '';
  cli.stdout.on('data', chunk => { out += chunk; });
  const [code] = await once(cli, 'close');
  assert.equal(code, 0);
  assert.match(out, /^Board lesson · /);
});

test('another site or a forged Host can neither read nor write the board', async t => {
  const { base, run, scene } = await start(t);
  await run('add box secret "client architecture"');
  const port = new URL(base).port;
  // external site in the browser: POST text/plain triggers no preflight
  const csrf = await raw(base, '/s/target/run', { method: 'POST', body: 'clear',
    headers: { Origin: 'https://evil.example', 'Content-Type': 'text/plain' } });
  assert.equal(csrf.status, 403);
  assert.equal((await raw(base, '/run', { method: 'POST', body: 'clear', headers: { Origin: 'null' } })).status, 403);
  // DNS rebinding: external domain pointed at 127.0.0.1
  for (const route of ['/scene.json', '/sessions', '/events', '/'])
    assert.equal((await raw(base, route, { headers: { Host: `rebind.example:${port}` } })).status, 403, route);
  assert.equal((await raw(base, '/scene.json', { headers: { Host: 'localhost:1' } })).status, 403);
  assert.ok((await scene()).nodes.secret, 'the drawing stays intact');
  // the board itself, MCP and CLI keep working
  for (const host of [`localhost:${port}`, `127.0.0.1:${port}`, `target.localhost:${port}`]) {
    const own = await raw(base, '/s/target/run', { method: 'POST', body: 'add box ok' + host.length,
      headers: { Host: host, Origin: `http://${host}` } });
    assert.equal(own.status, 200, host);
  }
  assert.equal((await raw(base, '/scene.json')).status, 200);
});

test('the browser cannot load the board from inside another page, but links still open it', async t => {
  const { base } = await start(t);
  const get = (site, mode, dest, route = '/') => raw(base, route, { headers: { 'Sec-Fetch-Site': site, 'Sec-Fetch-Mode': mode, 'Sec-Fetch-Dest': dest } });
  // <img>, <script> and <iframe> send no Origin; another local port counts as same-site
  for (const site of ['cross-site', 'same-site']) {
    assert.equal((await get(site, 'no-cors', 'image', '/scene.json')).status, 403, site);
    assert.equal((await get(site, 'no-cors', 'empty', '/s/new-board/scene')).status, 403, site);
    assert.equal((await get(site, 'navigate', 'iframe')).status, 403, site);
    assert.equal((await get(site, 'navigate', 'document', '/clients')).status, 200, site);
  }
  assert.equal((await get('same-origin', 'cors', 'empty', '/scene.json')).status, 200);
  assert.equal((await get('none', 'navigate', 'document', '/clients')).status, 200);
});

test('every response carries the security headers', async t => {
  const { base } = await start(t);
  for (const route of ['/clients', '/scene.json', '/missing']) {
    const { headers } = await fetch(base + route);
    assert.match(headers.get('content-security-policy'), /default-src 'none'.*script-src 'self';.*frame-ancestors 'none'/, route);
    assert.equal(headers.get('x-frame-options'), 'DENY', route);
    assert.equal(headers.get('x-content-type-options'), 'nosniff', route);
    assert.equal(headers.get('cross-origin-resource-policy'), 'same-origin', route);
    assert.equal(headers.get('access-control-allow-origin'), null, route);
  }
});

test('reserved ids never reach the prototype', async t => {
  const { run, post, scene } = await start(t);
  await run('add box a');
  const before = await scene();
  for (const id of ['__proto__', 'constructor', 'toString']) {
    assert.equal((await run('add box ' + id)).ok, false, id);
    assert.equal((await run('set ' + id + ' polluted=yes')).ok, false, id);
    assert.equal((await run('link a -> a id=' + id)).ok, false, id);
    const ops = '{"ops":[{"op":"add","node":{"id":"' + id + '","kind":"box"}}]}';
    assert.equal((await post(ops, '/ops?view=architecture')).ok, false, id);
  }
  assert.deepEqual(await scene(), before);
});

test('boards live in the user folder unless the clone already has them', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pencilwright-data-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(dataDir(dir, {}), path.join(os.homedir(), '.pencilwright'));
  assert.equal(dataDir(dir, { PENCILWRIGHT_DATA: dir }), path.resolve(dir));
  fs.writeFileSync(path.join(dir, 'scene.json'), '{}');
  assert.equal(dataDir(dir, {}), dir);
});

test('a body over 1 MB is refused without taking the server down', async t => {
  const { post, run } = await start(t);
  const big = await post('say "' + 'x'.repeat(1024 * 1024 + 10) + '"');
  assert.equal(big.status, 413);
  assert.equal((await run('add box alive')).ok, true);
});

test('flow untangles the X in both directions without changing topology or gap', async t => {
  const { run, scene } = await start(t);
  await run('add box a at=0,0; add box b at=0,200; add box c at=400,0; add box d at=400,200; link a -> d; link b -> c');
  const before = await scene();
  assert.equal(layoutMetrics(before).count, 1);
  for (const dir of ['right', 'down']) {
    const result = await run('layout flow dir=' + dir + ' gap=88');
    assert.deepEqual(result.errors, []);
    const after = await scene(), { a, d } = after.nodes;
    assert.deepEqual(after.edges, before.edges);
    assert.deepEqual(layoutMetrics(after), { count: 0, issues: 0 });
    assert.equal(dir === 'right' ? d.x - a.x - a.w : d.y - a.y - a.h, 88);
    await run('undo');
    assert.deepEqual(await scene(), before);
  }
});

test('flow and grid resize nested zones and preserve margins, IDs and history', async t => {
  const { run, scene, disk } = await start(t);
  await run('add actor a; add service b; add db c; add queue d; add box e; add box f; ' +
    'add zone inner around=a,b pad=35; add zone outer around=inner,c pad=48; add zone other around=d,e pad=42; ' +
    'link a -> b; link b -> c; link c -> d; link d -> e; link e -> f; move b by=1300,800');
  const initial = await scene();
  for (const cmd of ['layout flow', 'layout flow dir=down', 'layout grid cols=2']) {
    const r = await run(cmd);
    assert.deepEqual(r.errors, [], cmd);
    const after = await scene(), ns = after.nodes;
    assert.deepEqual(after.edges, initial.edges);
    assert.deepEqual(disk().boards.architecture, after);
    for (const z of [ns.inner, ns.outer, ns.other]) {
      assert.deepEqual(z.members, initial.nodes[z.id].members);
      const children = z.members.map(id => ns[id]);
      assert.equal(Math.min(...children.map(n => n.x)) - z.x, z.pad);
      assert.equal(Math.min(...children.map(n => n.y)) - z.y, z.pad + 30);
      assert.equal(z.x + z.w - Math.max(...children.map(n => n.x + n.w)), z.pad);
      assert.equal(z.y + z.h - Math.max(...children.map(n => n.y + n.h + (n.kind === 'actor' ? 30 : 0))), z.pad);
    }
    const axis = cmd.endsWith('down') ? 'y' : 'x', size = axis === 'x' ? 'w' : 'h';
    if (cmd.includes('flow')) {
      assert.ok(ns.outer[axis] + ns.outer[size] < ns.other[axis]);
      assert.ok(ns.other[axis] + ns.other[size] < ns.f[axis]);
    }
    assert.equal((await run(cmd)).applied, 1, 'just the fit');
    await run('undo');
    assert.deepEqual(await scene(), initial);
  }
});

test('shared members and cycles between zones are rejected with no partial moves', async t => {
  const { run, scene } = await start(t);
  await run('add box a; add box b; add box c; add zone z around=a,b; add zone w around=b,c');
  const ambiguous = await scene();
  for (const cmd of ['layout grid', 'layout flow']) {
    assert.equal((await run(cmd)).applied, 0);
    assert.deepEqual(await scene(), ambiguous);
  }
  await run('move w around=c; link a -> c; link c -> b');
  const cycle = await scene();
  assert.equal((await run('layout flow')).applied, 0);
  assert.deepEqual(await scene(), cycle);
  assert.equal((await run('layout grid')).ok, true);
});

test('a pending detail neither creates a view nor applies commands to the origin', async t => {
  const { base, run, scene, disk } = await start(t);
  await run('view overview; add service api detail=internals');
  const summary = () => fetch(base + '/scene').then(r => r.text());
  assert.match(await summary(), /detail=internals \(pending\)/);
  for (const command of ['enter api; clear', 'enter missing; clear', 'set api detail=overview', 'set api detail="x; clear"']) {
    assert.equal((await run(command)).applied, 0, command);
    assert.equal((await scene()).nodes.api.detail, 'internals');
  }
  assert.ok(!Object.hasOwn(disk().boards, 'internals'));
  await run('view internals; view overview');
  assert.equal((await run('enter api')).ok, false);
  await run('view internals; add box orders; view overview');
  assert.doesNotMatch(await summary(), /pending/);
  const [op] = await readEffects(base, run, 'enter api');
  assert.equal(op.via, 'api');
  assert.equal(op.view, 'internals');
  assert.ok(op.scene.nodes.orders);
  assert.equal(disk().current, 'internals');
  await run('undo');
  assert.deepEqual((await scene()).nodes, {});
  await run('view overview');
  assert.equal((await run('enter api')).ok, false);
});

test('a link made on screen persists, can be removed and undone, and respects view and session', async t => {
  const { post, run, scene, disk } = await start(t);
  await run('view target; add box a; view origin; add box b');
  const edit = JSON.stringify({ ops: [{ op: 'set', id: 'b', props: { detail: 'target' } }] });
  assert.equal((await post(edit, '/ops?view=target')).status, 409);
  assert.equal((await post(edit, '/ops?view=origin')).status, 200);
  const fresh = await start(t, { 'scene.json': JSON.stringify(disk()) });
  assert.ok((await fresh.run('enter b')).ok);
  assert.ok((await fresh.scene()).nodes.a);
  await run('set b detail=""');
  assert.equal((await run('enter b')).ok, false);
  await run('undo');
  assert.equal((await scene()).nodes.b.detail, 'target');
  const other = await (await post('add box b detail=target; enter b', '/s/other/run')).json();
  assert.equal(other.ok, false);
  assert.ok((await run('enter b')).ok);
});

test('the gallery connects context, containers, components and sequence', async t => {
  const { run, scene } = await start(t);
  for (const file of ['01-c4-context', '02-c4-containers', '03-components', '09-sequence']) {
    assert.ok((await run(fs.readFileSync(path.join(root, 'gallery', file + '.pencil'), 'utf8'))).ok);
  }
  const result = await run('view 01-c4-context; enter shop; enter api; enter svc');
  assert.deepEqual(result.errors, []);
  assert.equal((await scene()).nodes.api.kind, 'lifeline');
});

// Minimal PNG: signature, IHDR with the size, and the rest does not matter to the server.
function png(w, h, salt = 0) {
  const b = Buffer.alloc(40, salt);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(b);
  b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  return b;
}

test('images come from the browser or a file, take links and arrows, and non-images are refused', async t => {
  const { base, post, run, scene, dir } = await start(t);
  const up = await (await post(png(800, 400), '/images')).json();
  assert.deepEqual([up.ok, up.w, up.h], [true, 800, 400]);
  const got = await fetch(base + '/images/' + up.src);
  assert.equal(got.headers.get('content-type'), 'image/png');
  assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(Buffer.from(await got.arrayBuffer()), png(800, 400));
  assert.equal((await post('<svg onload="alert(1)"></svg>'.padEnd(60), '/images')).status, 400);
  for (const name of ['..%2f..%2fscene.json', 'x.png', up.src + '.bak']) assert.equal((await fetch(base + '/images/' + name)).status, 404, name);
  assert.equal((await raw(base, '/images', { method: 'POST', body: 'x', headers: { Origin: 'https://outside.example' } })).status, 403);

  const file = path.join(dir, 'screen one.png').replaceAll('\\', '/');
  fs.writeFileSync(file, png(1000, 2000, 1));
  const r = await run(`view internals\nadd box x\nview architecture\nadd image a "Login" file="${file}" detail=internals\nadd image b "Home" file="${file}" w=100 right-of=a\nlink a -> b "enter"`);
  assert.deepEqual([r.errors, r.conflicts], [[], []]);
  let s = await scene();
  assert.deepEqual([s.nodes.a.w, s.nodes.a.h, s.nodes.b.w, s.nodes.b.h], [210, 420, 100, 200]);
  assert.equal(s.nodes.a.src, s.nodes.b.src);
  assert.equal((await run('enter a')).ok, true);
  await run('view architecture');
  const bad = await run('add image c\nadd image d file=screen.png\nset b src=../../x.png');
  assert.equal(bad.errors.length, 3);
  const forged = await post(JSON.stringify({ ops: [{ op: 'add', node: { kind: 'image', src: '../x' } }] }), '/ops?view=architecture');
  assert.equal(forged.status, 500);
  s = await scene();
  assert.deepEqual(Object.keys(s.nodes), ['a', 'b']);
});

test('tabs: order, hiding and deletion persist, and a hidden view still opens through a link', async t => {
  const { base, run, scene, disk } = await start(t);
  await run('add box z\nview 2\nadd box two\nview 1\nadd box one\nview b\nadd box bb');
  const names = async () => (await (await fetch(base + '/scene')).text()).match(/views: (.*)\)/)[1];
  assert.equal((await run('tabs move b before=architecture\ntabs move 1 after=2')).ok, true);
  assert.equal(await names(), '2, 1, b, architecture');
  await run('tabs hide 1 2');
  assert.deepEqual(disk().hidden, ['1', '2']);
  await run('set bb detail=1\nenter bb');
  assert.ok((await scene()).nodes.one, 'a hidden view opens through the link');
  await run('tabs show 2');
  assert.equal(await names(), '2, 1 [hidden], b, architecture');
  // deleting the current view moves to a visible neighbor with a drawing
  const del = await run('tabs del 1');
  assert.equal(del.ok, true);
  assert.equal(await names(), '2, b, architecture');
  assert.ok((await scene()).nodes.bb);
  assert.deepEqual([disk().hidden, Object.hasOwn(disk().boards, '1')], [[], false]);
  assert.equal((await run('tabs del 2 b architecture')).ok, false);
  assert.equal((await run('tabs hide nothing')).ok, false);
  assert.equal((await run('tabs move b before=nothing')).ok, false);
  // editing and deleting the same view in one script does not break the conflict report
  assert.equal((await run('view b\nadd box tmp\nview 2\ntabs del b')).ok, true);
  assert.equal(await names(), '2, architecture');
});

test('a mind map arranges itself, follows its root, changes parents and deletes whole branches', async t => {
  const { run, scene, post } = await start(t);
  const r = await run('mind r "Idea" at=500,400\nmind a "A" parent=r\nmind b "B" parent=r\nmind c "C" parent=r\nmind a1 "leaf" parent=a\nmind a2 "another leaf, much longer, that has to wrap onto two lines" parent=a\nmind a11 "grandchild" parent=a1');
  assert.deepEqual([r.errors, r.conflicts], [[], []]);
  let n = (await scene()).nodes;
  const mid = x => x.x + x.w / 2;
  assert.deepEqual([n.a.side, n.b.side], ['right', 'left']);
  assert.ok(mid(n.a) > mid(n.r) && mid(n.b) < mid(n.r) && n.a1.x > n.a.x + n.a.w && n.a11.x > n.a1.x + n.a1.w);
  assert.deepEqual([n.r.level, n.a.level, n.a1.level, n.a11.level], [0, 1, 2, 3]);
  assert.equal(new Set([n.a.color, n.b.color, n.c.color]).size, 3);
  // dragging the root moves everything by the same distance
  const ops = Object.values(n).map(x => ({ op: 'set', id: x.id, props: { x: x.x + 37, y: x.y - 11 } }));
  const moved = await (await post(JSON.stringify({ ops }), '/ops?view=architecture')).json();
  assert.equal(moved.applied, ops.length, 'no extra corrections');
  const before = n; n = (await scene()).nodes;
  assert.deepEqual([n.a11.x - before.a11.x, n.a11.y - before.a11.y], [37, -11]);
  // changing parents recolors and repositions; a cycle is rejected
  await run('set a1 parent=b');
  n = (await scene()).nodes;
  assert.ok(n.a11.x < n.a1.x && n.a1.x < n.b.x);
  const bad = await run('set b parent=a11\nset b parent=r2\nmove a 0,0\nlayout flow');
  assert.equal(bad.errors.length, 4);
  // order among siblings
  await run('mind b0 "before" parent=b order=0');
  n = (await scene()).nodes;
  assert.ok(n.b0.y < n.a1.y);
  await run('del b');
  n = (await scene()).nodes;
  assert.deepEqual(Object.keys(n).sort(), ['a', 'a2', 'c', 'r']);
  await run('undo');
  assert.equal(Object.keys((await scene()).nodes).length, 8);
});

test('a folded branch leaves the drawing, frees its space, persists and unfolds when it gains a branch', async t => {
  const { run, scene, disk, post, base } = await start(t);
  await run('mind r "R" at=500,400\nmind a "A" parent=r side=right\nmind b "B" parent=r side=right\nmind a1 "one" parent=a\nmind a2 "two" parent=a\nmind a3 "three" parent=a\nmind a11 "grandchild" parent=a1\nadd box x "Outside" at=100,900\nlink x -> a1 "links"');
  const open = (await scene()).nodes;
  const r = await run('fold a');
  assert.deepEqual([r.errors, r.conflicts], [[], []]);
  let n = (await scene()).nodes;
  assert.deepEqual(['a1', 'a2', 'a3', 'a11'].map(id => n[id].folded), [true, true, true, true]);
  assert.ok(!n.a.folded && n.b.y - n.a.y < open.b.y - open.a.y, 'the sibling moves up');
  assert.equal(disk().boards.architecture.nodes.a.collapsed, true);
  assert.match(await (await fetch(base + '/scene')).text(), /a11 .*\[hidden\]/);
  for (const cmd of ['spotlight a1', 'zoom a11', 'focus a2', 'fold a11', 'fold x', 'set a collapsed=yes']) assert.equal((await run(cmd)).ok, false, cmd);
  // dragging the root with the branch folded still needs no corrections
  const ops = Object.values(n).filter(x => x.kind === 'topic').map(x => ({ op: 'set', id: x.id, props: { x: x.x + 15, y: x.y + 9 } }));
  assert.equal((await (await post(JSON.stringify({ ops }), '/ops?view=architecture')).json()).applied, ops.length);
  await run('undo\nunfold a');
  n = (await scene()).nodes;
  for (const id of Object.keys(open)) assert.deepEqual([n[id].x, n[id].y, !!n[id].folded], [open[id].x, open[id].y, false], id);
  // fold inside and outside: unfolding the outer one keeps the inner one folded
  await run('fold a1 a\nunfold a');
  n = (await scene()).nodes;
  assert.deepEqual([n.a1.folded, n.a11.folded], [false, true]);
  await run('fold a\nmind a12 "new" parent=a1');
  n = (await scene()).nodes;
  assert.deepEqual(['a', 'a1'].map(id => n[id].collapsed), [false, false]);
  assert.ok(!n.a12.folded && !n.a11.folded);
  await run('fold all');
  n = (await scene()).nodes;
  assert.deepEqual(Object.values(n).filter(x => x.kind === 'topic' && !x.folded).map(x => x.id), ['r', 'a', 'b']);
  await run('unfold all\nfold r');
  n = (await scene()).nodes;
  assert.deepEqual(Object.values(n).filter(x => x.kind === 'topic' && !x.folded).map(x => x.id), ['r']);
  await run('del r');
  assert.deepEqual(Object.keys((await scene()).nodes), ['x']);
});
