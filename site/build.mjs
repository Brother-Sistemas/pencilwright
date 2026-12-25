// node site/build.mjs: builds the landing page and its demo into _site/.
// The demo is the real client. Its server is replaced by operations recorded from the gallery.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBoard } from '../board.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = path.join(root, '_site'), demo = path.join(out, 'demo');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(demo, { recursive: true });
for (const file of ['index.html', 'page.js', 'og.png']) if (fs.existsSync(path.join(root, 'site', file))) fs.copyFileSync(path.join(root, 'site', file), path.join(out, file));
fs.cpSync(path.join(root, 'site', 'video'), path.join(out, 'video'), { recursive: true });
for (const file of ['logo.svg', 'favicon.svg']) fs.copyFileSync(path.join(root, 'docs', 'assets', file), path.join(out, file));
fs.copyFileSync(path.join(root, 'site', 'demo.js'), path.join(demo, 'demo.js'));
for (const file of ['app.js', 'boards.js', 'geom.js', 'views.js']) fs.copyFileSync(path.join(root, 'public', file), path.join(demo, file));

fs.writeFileSync(path.join(demo, 'layout.js'), fs.readFileSync(path.join(root, 'layout.mjs'), 'utf8').replace('./public/geom.js', './geom.js'));

const page = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
const tag = '<script type="module" src="/app.js"></script>';
if (!page.includes(tag)) throw new Error('public/index.html changed: update site/build.mjs');
fs.writeFileSync(path.join(demo, 'index.html'), page
  .replace(tag, '<script src="demo.js"></script>\n<script type="module" src="./app.js"></script>')
  .replace('</head>', `<meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; base-uri 'none'; form-action 'none'">
<style>#boards, #undo, #clear, #detailEdit, #viewsFold { display:none !important; } canvas { touch-action:pan-y !important; }</style>
</head>`));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pencilwright-site-'));
const views = [];
try {
  const board = createBoard(path.join(dir, 'scene.json'));
  let last = [];
  const screen = { writeHead() {}, on() {}, write(text) { if (text.startsWith('data: ')) last = JSON.parse(text.slice(6)).ops; } };
  const call = (method, route, body = '') => {
    let result;
    return Promise.resolve(board.handle({ method }, screen, new URL(route, 'http://localhost'), (_, status, data) => { result = data; }, async () => body)).then(() => result);
  };
  await call('GET', '/events');
  const gallery = path.join(root, 'gallery');
  for (const file of fs.readdirSync(gallery).filter(f => f.endsWith('.pencil')).sort()) {
    const result = await call('POST', '/run', fs.readFileSync(path.join(gallery, file), 'utf8'));
    if (!result.ok || result.conflicts.length) throw new Error(file + ': ' + [...result.errors, ...result.conflicts].join('; '));
    views.push({ name: file.slice(0, -7), ops: last, scene: await call('GET', '/scene.json') });
  }
} finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); }
fs.writeFileSync(path.join(demo, 'views.json'), JSON.stringify(views));
console.log(`_site ready: ${views.length} views`);
process.exit(0); // the recorded screen keeps a timer alive
