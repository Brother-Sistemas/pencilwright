// node gallery/load.mjs [filter]: draws each example in its own view of the "gallery" board
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(dir, '..', 'pencilwright.mjs');
const run = (args, input) => spawnSync(process.execPath, [cli, '--session', 'gallery', ...args], { input, encoding: 'utf8' });
const filter = process.argv[2] || '';
const files = fs.readdirSync(dir).filter(f => f.endsWith('.pencil') && f.includes(filter)).sort();
let problems = 0;
for (const f of files) {
  const r = run([], fs.readFileSync(path.join(dir, f)));
  const scene = run(['--scene']).stdout;
  const conflicts = scene.slice(scene.indexOf('conflicts'));
  const ok = r.status === 0 && conflicts.startsWith('conflicts: none');
  if (!ok) problems++;
  console.log(`${ok ? '✓' : '✗'} ${f}${ok ? '' : '\n' + (r.stderr || '') + (r.status ? r.stdout : '') + conflicts}`);
}
console.log(`\n${files.length} views, ${problems} with problems · ${run(['--url']).stdout.trim()}`);
process.exitCode = problems ? 1 : 0;
