// node bench/diagrams.mjs: CPU only, no server, disk or browser.
import { lint } from '../public/geom.js';
import { layout } from '../layout.mjs';

function median(fn) {
  const samples = [];
  for (let i = 0; i < 90; i++) {
    const start = performance.now();
    fn();
    if (i >= 19) samples.push(performance.now() - start);
  }
  return samples.sort((a, b) => a - b)[35].toFixed(3);
}

for (const count of [12, 120]) {
  const scene = { nodes: {}, edges: {} };
  for (let i = 0; i < count; i++) {
    const id = String(i);
    scene.nodes[id] = { id, kind: 'box', x: i % 6 * 260, y: Math.floor(i / 6) * 180, w: 160, h: 80, label: 'API ' + i };
    if (i) scene.edges[id] = { id, from: String(i - 1), to: id, route: 'elbow' };
  }
  const moves = layout(scene, 'flow', {});
  const after = structuredClone(scene);
  for (const { id, props } of moves) Object.assign(after.nodes[id], props);
  console.table([{
    boxes: count,
    'lint original (ms)': median(() => lint(scene)),
    'layout flow (ms)': median(() => layout(scene, 'flow', {})),
    'lint after (ms)': median(() => lint(after)),
    'conflicts before': lint(scene).length,
    'conflicts after': lint(after).length,
  }]);
}
