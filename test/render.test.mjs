import test from 'node:test';
import assert from 'node:assert/strict';

// Manual clock to test the client's real queue without a browser.
test('the board sleeps while idle and wakes on SSE, pause, zoom and resize', async t => {
  let stream, timer, now = 1000;
  const frames = [], requests = [], events = {};
  const choices = ['paper', 'chalk', 'blueprint', 'whiteboard', 'rain2049', 'orbital', 'synthwave', 'editorial', 'notebook'].map(pick => ({
    dataset: { pick }, setAttribute(name, value) { this[name] = value; },
  }));
  const prefs = new Map([['pencilwright.theme.main', 'chalk']]);
  const noop = () => {};
  const ctx = new Proxy({ createRadialGradient: () => ({ addColorStop: noop }) }, { get: (obj, key) => obj[key] ?? noop });
  const element = {
    style: {}, classList: { toggle: noop, remove: noop },
    getContext: () => ctx, setAttribute: noop, querySelectorAll: () => choices, querySelector: () => ({ focus: noop }),
    addEventListener: (event, fn) => { events[event] = fn; },
  };
  const mocks = {
    Path2D: class { moveTo() {} lineTo() {} closePath() {} },
    document: { getElementById: () => element, createElement: () => element, addEventListener: noop,
      documentElement: { dataset: {}, style: { setProperty: noop } } },
    devicePixelRatio: 1, innerWidth: 800, innerHeight: 600,
    localStorage: { getItem: key => prefs.get(key), setItem: (key, value) => prefs.set(key, value) },
    addEventListener: element.addEventListener,
    EventSource: class { constructor() { stream = this; } },
    performance: { now: () => now },
    requestAnimationFrame: fn => frames.push(fn),
    setTimeout: fn => { timer = fn; },
    clearTimeout: () => { timer = null; },
    fetch: async url => { requests.push(url); },
  };
  for (const [key, value] of Object.entries(mocks)) {
    const prev = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => {
      if (prev) Object.defineProperty(globalThis, key, prev);
      else delete globalThis[key];
    });
    Object.defineProperty(globalThis, key, { configurable: true, value });
  }
  const tick = ms => {
    now += ms;
    assert.equal(frames.length, 1);
    frames.shift()(now);
  };
  const send = (...ops) => stream.onmessage({ data: JSON.stringify({ ops }) });
  await import('../public/app.js');
  tick(0);
  assert.equal(document.documentElement.dataset.theme, 'chalk');
  for (const button of choices) {
    button.onclick();
    tick(16);
    assert.equal(document.documentElement.dataset.theme, button.dataset.pick);
    assert.equal(prefs.get('pencilwright.theme.main'), button.dataset.pick);
    assert.deepEqual(choices.filter(b => b['aria-pressed'] === 'true'), [button]);
    assert.equal(frames.length, 0);
  }
  assert.equal(frames.length, 0);
  send({ op: 'pause', ms: 600 }, { op: 'ack', token: 'test' });
  tick(10);
  assert.equal(frames.length, 0);
  assert.equal(requests.length, 0);
  timer();
  tick(600);
  assert.deepEqual(requests, ['/ack?token=test']);
  assert.equal(frames.length, 0);
  events.wheel({ preventDefault: noop, deltaY: -30, offsetX: 30, offsetY: 50 });
  events.resize();
  tick(16);
  assert.equal(frames.length, 0);
  send({ op: 'spotlight', ids: ['a'] });
  tick(16);
  tick(410);
  assert.equal(frames.length, 0);
  send({ op: 'spotlight', ids: [] });
  tick(50);
  tick(410);
  assert.equal(frames.length, 0);

  let scale, offset, right;
  ctx.measureText = s => ({ width: s.length * 9 });
  ctx.setTransform = (z, b, c, d, x) => { scale = z; offset = x; };
  ctx.fillText = (s, x) => { if (s.startsWith('Processing')) right = offset + (x + ctx.measureText(s).width) * scale; };
  const axis = { id: 'axis', kind: 'line', label: 'Processing time', x: 0, y: 0, w: 1000, h: 1,
    pts: [[0, 0], [1000, 0]], fields: [], seed: 1 };
  send({ op: 'scene', instant: true, scene: { nodes: { axis, bad: { kind: 'line', id: 'bad' } }, edges: {} } });
  tick(20);
  assert.ok(right > 0 && right < innerWidth, 'the axis label fits on screen');
});
