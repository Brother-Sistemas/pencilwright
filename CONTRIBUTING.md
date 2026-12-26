# Contributing

Thanks for helping. Bug reports, new diagram examples and small focused pull requests are all welcome.

## Run it

You need Node 20 or newer. There is nothing to install.

```sh
git clone https://github.com/Brother-Sistemas/pencilwright.git
cd pencilwright
node server.mjs          # http://localhost:4317
node gallery/load.mjs    # draws all 25 examples on the "gallery" board
node --test
```

Tests use free ports and temporary folders. They never touch your boards.

## Where things live

| File | Job |
|---|---|
| `server.mjs` | HTTP, security checks, one board per session |
| `board.mjs` | The DSL, undo, storage and live broadcast (SSE) |
| `layout.mjs` | Automatic layouts and mind maps |
| `public/geom.js` | Collisions, arrow routing and text fitting, shared by server and browser |
| `public/app.js` | The pencil: drawing, animation and direct manipulation |
| `mcp.mjs` | The MCP tools |
| `gallery/` | One `.pencil` example per diagram type |
| `site/` | The landing page and its demo |

## Before you open a pull request

- **Keep zero runtime dependencies.** It is a feature, and the main reason the project is easy to audit.
- **Cover behavior with a test** in `test/`.
- **New gallery examples must report no conflicts.** `node gallery/load.mjs your-file` tells you.
- **Changing the DSL?** Update the README and the description in `mcp.mjs`. Agents only know what it says.
- **Changing an endpoint?** Read [SECURITY.md](SECURITY.md) first and keep its promises true.
- **Users will notice it?** Add a line under `[Unreleased]` in [CHANGELOG.md](CHANGELOG.md), saying what changed for them.

For anything large, open an issue first so we can agree on the direction.

## Releasing

For maintainers. Changes pile up under `[Unreleased]` on `main`; a release ships whenever something useful is ready.
Versions follow [Semantic Versioning](https://semver.org/): a fix is a patch (2.0.**1**), something new that breaks
nobody is a minor (2.**1**.0), anything that breaks existing boards, scripts or the DSL is a major (**3**.0.0).

1. In `CHANGELOG.md`, rename `[Unreleased]` to `[x.y.z] - YYYY-MM-DD` and start a new empty `[Unreleased]` above it.
2. Put the same version in `package.json`, both `version` fields of `server.json` and `serverInfo` in `mcp.mjs`.
   `node --test` fails until all of them, and the changelog, agree.
3. Open a pull request with only that, and merge it once CI is green.
4. Create a GitHub release with the tag `vx.y.z` on that commit, pasting the changelog section as its notes.
   Publishing it runs [release.yml](.github/workflows/release.yml), which tests again, publishes to npm and lists
   the version in the MCP registry.

Security problems go through [SECURITY.md](SECURITY.md), not through issues.
By contributing you agree that your work is released under the [MIT license](LICENSE), and to follow the
[code of conduct](CODE_OF_CONDUCT.md).
