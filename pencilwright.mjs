#!/usr/bin/env node
// CLI: starts the server, the MCP server, or sends DSL commands to a board.
import fs from 'node:fs';
import { addresses, resolveSession } from './sessions.mjs';
const args = process.argv.slice(2);

const HELP = `Pencilwright: a live pencil whiteboard for AI agents

  pencilwright mcp                     MCP server over stdio (what your agent runs)
  pencilwright serve                   board server at http://localhost:4317
  pencilwright 'add box api "API"'     send DSL commands
  pencilwright < script.pencil         send a script
  pencilwright --wait 'trace a -> b'   return once the screen finishes animating
  pencilwright --scene                 print what is drawn, including what you moved
  pencilwright --url                   print the board address

  --session NAME   first argument, picks a board by name
  --help, --version

Environment: PENCILWRIGHT_PORT, PENCILWRIGHT_DATA, PENCILWRIGHT_SESSION, PENCILWRIGHT_NO_OPEN=1`;

async function main() {
  if (args[0] === 'mcp') return void await import('./mcp.mjs');
  if (args[0] === 'serve') return void await import('./server.mjs');
  if (['--help', '-h', 'help'].includes(args[0]) || (!args.length && process.stdin.isTTY)) return console.log(HELP);
  if (args[0] === '--version') return console.log(JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version);
  let session;
  if (args[0] === '--session') {
    args.shift();
    session = args.shift();
    if (!session) throw new Error('Give the name after --session');
  }
  const name = resolveSession({ session, cli: true });
  const { api, url } = addresses(name);
  if (args[0] === '--url') return console.log(url);
  if (args[0] === '--scene') {
    const response = await fetch(api + '/scene');
    if (!response.ok) throw new Error('Session unavailable. Check the server.');
    return console.log(`Board ${name} · ${url}\n` + await response.text());
  }
  const wait = args[0] === '--wait'; if (wait) args.shift();
  let script = args.join(' ');
  if (!script) { const chunks = []; for await (const c of process.stdin) chunks.push(c); script = Buffer.concat(chunks).toString('utf8'); }
  if (wait) script += '\nawait';
  const r = await (await fetch(api + '/run', { method: 'POST', body: script })).json();
  console.log(`Board ${name} · ${url}\napplied: ${r.applied}  connected screens: ${r.clients}${r.shown === true ? '  (the screen finished showing it)' : ''}`);
  for (const e of r.errors || []) console.log(`ERROR  ${e}`);
  for (const c of r.conflicts || []) console.log(`CONFLICT  ${c}`);
  process.exitCode = r.ok ? 0 : 1;
}
main().catch(e => { console.error(`Is the board running? (${e.message}) Start it with: pencilwright serve`); process.exit(2); });
