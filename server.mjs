// Pencilwright server: owns the scene, interprets the DSL and broadcasts operations live (SSE).
// No dependencies: just Node 18+.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBoard } from './board.mjs';
import { dataDir, main, sessionName, setting } from './sessions.mjs';
import { IMAGE_MIME, IMAGE_NAME, MAX_IMAGE, readImage, storeImage } from './images.mjs';
const DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA = dataDir(DIR);
fs.mkdirSync(DATA, { recursive: true, mode: 0o700 }); // drawings may describe private systems
const PORT = Number(setting('PORT') || 4317);
// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css' };
// Bounded body: a giant upload must not exhaust the server's memory.
const MAX_BODY = 1024 * 1024;
async function body(req) {
  req.setEncoding('utf8');
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (Buffer.byteLength(data) > MAX_BODY) throw Object.assign(new Error('body over 1 MB'), { status: 413 });
  }
  return data;
}
async function bytes(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_IMAGE) throw Object.assign(new Error('image over 20 MB'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}
async function images(req, res, name) {
  if (req.method === 'POST' && !name) {
    const data = await bytes(req);
    try { return send(res, 200, { ok: true, ...storeImage(data) }); }
    catch (err) { return send(res, 400, { ok: false, error: err.message }); }
  }
  if (req.method !== 'GET' || !IMAGE_NAME.test(name)) return send(res, 404, 'not found', 'text/plain');
  let data;
  try { data = await readImage(name); } catch { return send(res, 404, 'not found', 'text/plain'); }
  // The name is the content hash: it never changes.
  res.writeHead(200, { 'Content-Type': IMAGE_MIME[name.split('.')[1]], 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
  res.end(data);
}
// Only this machine talks to the board. Host blocks DNS rebinding (an external domain pointed at
// 127.0.0.1); Origin blocks other sites open in the browser, which can send POST text/plain without a preflight.
// MCP and CLI send no Origin; board tabs send their own origin (localhost or <name>.localhost).
const LOCAL = /^(?:localhost|127\.0\.0\.1|\[::1\]|[a-z0-9][a-z0-9-]{0,47}\.localhost)$/;
function trusted(req) {
  const port = String(req.socket.localPort);
  const hostOk = h => { const m = /^(.+):(\d+)$/.exec(h || ''); return !!m && m[2] === port && LOCAL.test(m[1].toLowerCase()); };
  if (!hostOk(req.headers.host)) return false;
  // Browsers label cross-site requests even when they carry no Origin (images, scripts, frames).
  // Opening a board from a link is fine; loading it from inside another page is not.
  const site = req.headers['sec-fetch-site'];
  const opened = req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document';
  if (site && !['same-origin', 'none'].includes(site) && !opened) return false;
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  try { const u = new URL(origin); return u.protocol === 'http:' && hostOk(u.host); } catch { return false; }
}
const send = (res, code, data, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));
};

const folder = path.join(DATA, 'sessions');
const boards = new Map([[main, createBoard(path.join(DATA, 'scene.json'))]]);
function boardFor(id) {
  if (!boards.has(id)) {
    fs.mkdirSync(folder, { recursive: true });
    boards.set(id, createBoard(path.join(folder, 'board-' + id + '.json')));
  }
  return boards.get(id);
}
async function listSessions() {
  const ids = new Set(boards.keys());
  const files = await fs.promises.readdir(folder).catch(err => {
    if (err.code === 'ENOENT') return [];
    throw err;
  });
  for (const file of files) {
    const match = /^board-([a-z0-9][a-z0-9-]{0,47})\.json(?:\.bak)?$/.exec(file);
    if (match) ids.add(match[1]);
  }
  return Promise.all([...ids].map(async id => {
    const live = boards.get(id);
    let title = live?.title() || '';
    if (!live) {
      try { title = JSON.parse(await fs.promises.readFile(path.join(folder, 'board-' + id + '.json'), 'utf8')).title || ''; }
      catch { /* one broken board must not stop the others from opening */ }
    }
    return { id, title, clients: live?.clientCount() ?? 0 };
  }));
}

const endpoints = new Set(['/events', '/run', '/ops', '/clients', '/ack', '/scene', '/scene.json', '/title']);
// The page only runs its own files and talks to its own origin, and no other page can frame it.
const SECURITY = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
};
const server = http.createServer(async (req, res) => {
  for (const [name, value] of Object.entries(SECURITY)) res.setHeader(name, value);
  try {
    if (!trusted(req)) return send(res, 403, { ok: false, error: 'origin not allowed: the board only accepts this machine' });
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/sessions' && req.method === 'GET') return send(res, 200, await listSessions());
    let id = main;
    if (url.pathname.startsWith('/s/')) {
      const [, , name, ...rest] = url.pathname.split('/');
      try { id = sessionName(name); } catch (err) { return send(res, 400, { error: err.message }); }
      if (!rest.length) {
        res.writeHead(302, { Location: url.pathname + '/' });
        return res.end();
      }
      url.pathname = '/' + rest.join('/');
    }
    const image = /^\/images(?:\/([^/]+))?$/.exec(url.pathname);
    if (image) return await images(req, res, image[1] || '');
    if (endpoints.has(url.pathname)) {
      res.setHeader('X-Pencilwright-Session', id);
      res.setHeader('X-Lousa-Session', id); // older MCP processes still check this name
      return await boardFor(id).handle(req, res, url, send, body);
    }
    if (req.method !== 'GET' || !['/', '/index.html', '/app.js', '/geom.js', '/boards.js', '/views.js'].includes(url.pathname))
      return send(res, 404, 'not found', 'text/plain');
    const file = path.join(DIR, 'public', url.pathname === '/' ? 'index.html' : url.pathname);
    const data = await fs.promises.readFile(file);
    send(res, 200, data, MIME[path.extname(file)]);
  } catch (e) {
    if (e.status === 413) { res.setHeader('Connection', 'close'); return send(res, 413, { ok: false, error: e.message, errors: [e.message], applied: 0 }); }
    send(res, 500, { ok: false, error: e.message, errors: [e.message], applied: 0 }); }
}).listen(PORT, '127.0.0.1', () => console.log(`Pencilwright at http://localhost:${server.address().port}`));
