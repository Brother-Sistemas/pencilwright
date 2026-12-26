// The MCP registry rejects a listing whose name or version disagrees with the npm package.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = name => fs.readFileSync(new URL('../' + name, import.meta.url), 'utf8');

test('the registry listing, the package and the MCP server agree', () => {
  const pkg = JSON.parse(read('package.json')), server = JSON.parse(read('server.json'));
  assert.equal(server.name, pkg.mcpName);
  assert.equal(server.version, pkg.version);
  assert.equal(server.packages[0].identifier, pkg.name);
  assert.equal(server.packages[0].version, pkg.version);
  assert.ok(server.description.length <= 100);
  assert.ok(read('mcp.mjs').includes(`name: 'pencilwright', version: '${pkg.version}'`));
});

test('the changelog has notes for the package version and a place for the next one', () => {
  const { version } = JSON.parse(read('package.json')), log = read('CHANGELOG.md');
  assert.match(log, /^## \[Unreleased\]$/m);
  assert.match(log, new RegExp(`^## \\[${version.replaceAll('.', '\\.')}\\] - \\d{4}-\\d{2}-\\d{2}$`, 'm'));
});
