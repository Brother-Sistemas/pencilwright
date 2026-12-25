// node bench/gallery.mjs: rebuilds the gallery away from the user's boards.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBoard } from '../board.mjs';
import { layout, layoutMetrics } from '../layout.mjs';

function measure(scene) {
  const { count, issues } = layoutMetrics(scene);
  return count + '/' + issues;
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pencilwright-bench-'));
const gallery = new URL('../gallery/', import.meta.url);
const rows = [];
try {
  for (const file of fs.readdirSync(gallery).filter(f => f.endsWith('.pencil')).sort()) {
    const board = createBoard(path.join(dir, file + '.json'));
    const script = fs.readFileSync(new URL(file, gallery), 'utf8');
    const call = async (method, endpoint) => {
      let result;
      await board.handle({ method }, {}, new URL(endpoint, 'http://localhost'), (_, status, body) => {
        if (status !== 200) throw new Error(String(status));
        result = body;
      }, () => script);
      return result;
    };
    const run = await call('POST', '/run');
    if (!run.ok) throw new Error(run.errors.join('\n'));
    const original = await call('GET', '/scene.json');
    const row = { example: file.slice(0, -7), original: measure(original) };
    for (const dir of ['right', 'down']) {
      const scene = structuredClone(original);
      try {
        for (const op of layout(scene, 'flow', { dir })) Object.assign(scene.nodes[op.id], op.props);
        row[dir] = measure(scene);
      } catch (error) {
        if (!error.message.startsWith('layout')) throw error;
        row[dir] = error.message.includes('cycle') ? 'cycle' : 'manual';
      }
    }
    rows.push(row);
  }
  console.log('Segment crossings / lint conflicts');
  console.table(rows);
  const runs = rows.flatMap(row => [row.right, row.down]).filter(value => value.includes('/'));
  const totals = runs.reduce(([c, i], value) => {
    const [crossings, issues] = value.split('/').map(Number);
    return [c + crossings, i + issues];
  }, [0, 0]);
  console.log(`${rows.length} originals, ${runs.length} layouts, ${totals[0]} crossings, ${totals[1]} conflicts`);
} finally {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
