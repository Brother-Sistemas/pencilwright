# Changelog

Notable changes, following [Keep a Changelog](https://keepachangelog.com/) and [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Changed
- Coming back to a view tab keeps the zoom and position it was left at, whether you click the tab or the agent switches to it. If something was drawn there out of sight in the meantime, the board fits everything instead.

## [2.0.1] - 2026-12-26

### Added
- Listing data for the official MCP registry.
- Icon for the board tab.

## [2.0.0] - 2026-12-25

First public release. The project was previously an internal tool called Lousa ao Vivo.

### Added
- `pencilwright mcp`, `pencilwright serve`, `--help` and `--version`.
- Images, freehand pencil and native mind maps with folding branches.
- Searchable view tabs that can be reordered, hidden and deleted.
- Content Security Policy, anti-framing headers and cross-site request blocking.

### Changed
- Everything is in English: interface, messages, tool descriptions and gallery.
- Boards are stored in `~/.pencilwright`. A clone that already holds boards keeps using its own folder.
- The main board is now called `main`. `principal` still resolves to it.

### Compatibility
- `lousa.mjs`, the `LOUSA_*` variables and the Portuguese DSL aliases still work.
