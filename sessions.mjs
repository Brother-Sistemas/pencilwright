import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const main = 'main';
// LOUSA_* are the old variable names and still apply when the new one is not set.
export const setting = (name, env = process.env) => env['PENCILWRIGHT_' + name] ?? env['LOUSA_' + name];

// Boards live in the user's folder, so updating or removing the package never touches them.
// A clone that already holds boards keeps using its own folder.
export function dataDir(dir, env = process.env) {
  const fixed = setting('DATA', env);
  if (fixed) return path.resolve(fixed);
  if (['scene.json', 'sessions'].some(name => fs.existsSync(path.join(dir, name)))) return dir;
  return path.join(os.homedir(), '.pencilwright');
}
export function sessionName(value) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(value))
    throw new Error('Invalid board name. Use up to 48 lowercase letters, numbers and hyphens.');
  return value === 'principal' ? main : value; // 'principal' is the main board's old name
}

// The host identifier never shows up in the URL. Some clients share
// the stdio process and send the conversation identifier on every call.
const connection = randomUUID();
export function resolveSession({ session, meta = {}, client = '', env = process.env, cli = false } = {}) {
  if (session !== undefined) return sessionName(session);
  const fixed = setting('SESSION', env);
  if (fixed) return sessionName(fixed);
  const claude = meta['claudecode/sessionId'] || meta['claudecode/session_id'];
  let turn = meta['x-codex-turn-metadata'];
  if (typeof turn === 'string') {
    try { turn = JSON.parse(turn); } catch { turn = null; }
  }
  const codex = meta.threadId || meta['codex/threadId'] || turn?.thread_id || turn?.threadId;
  const host = claude ? 'claude' : codex ? 'codex' : /claude/i.test(client) ? 'claude'
    : /codex/i.test(client) ? 'codex' : env.CLAUDE_CODE_SESSION_ID ? 'claude'
    : env.CODEX_THREAD_ID || env.CODEX_SESSION_ID ? 'codex' : 'mcp';
  const id = claude || codex || (host === 'claude' ? env.CLAUDE_CODE_SESSION_ID
    : host === 'codex' ? env.CODEX_THREAD_ID || env.CODEX_SESSION_ID : undefined);
  if (cli && !id) return main;
  const hash = createHash('sha256').update(String(id || connection)).digest('hex').slice(0, 16);
  return `${host}-${hash}`;
}

export function addresses(session) {
  const port = Number(setting('PORT') || 4317);
  const prefix = sessionName(session) === main ? '' : '/s/' + session;
  // Separate local origins avoid exhausting the browser's SSE connections per origin.
  const host = prefix ? session + '.localhost' : 'localhost';
  return { api: `http://127.0.0.1:${port}${prefix}`, url: `http://${host}:${port}${prefix}/` };
}
