<div align="center">

<img src="docs/assets/logo.svg" alt="Pencilwright logo: a woodpecker whose beak is a sharpened pencil" width="170">

# Pencilwright

**Your AI agent draws while you talk.**

A local whiteboard where Claude Code, Codex and other MCP agents sketch software architecture live, in pencil.
You pick up the pieces and move them.

[![CI](https://github.com/Brother-Sistemas/pencilwright/actions/workflows/ci.yml/badge.svg)](https://github.com/Brother-Sistemas/pencilwright/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/pencilwright?color=f6bd1b)](https://www.npmjs.com/package/pencilwright)
[![License: MIT](https://img.shields.io/badge/license-MIT-f6bd1b)](LICENSE)

[Live demo](https://brother-sistemas.github.io/pencilwright/) · [Video](https://brother-sistemas.github.io/pencilwright/#video) · [Install](#install) · [Drawing language](#drawing-language) · [Skills](#skills) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

<img src="docs/assets/demo.gif" alt="Pencilwright drawing an AI support bot, a passkey login, a mind map of a mission to Mars and a pizza delivery, each in a different theme" width="860">

</div>

## Why

An agent can explain your system in ten paragraphs. A drawing that forms as it talks is easier to follow, and
easier to correct: you drag a box, and the agent sees it on its next look.

- **It directs, not just draws.** Trace a request along the arrows, spotlight a part, zoom in on one message.
- **It checks itself.** Arrows route around boxes, and overlaps come back to the agent as conflicts to fix.
- **It goes deeper on click.** Link a box to the view that explains it, from context to containers to a sequence.
- **It stays on your machine.** Loopback only, no account, no telemetry, zero runtime dependencies.

## Install

You need Node 20 or newer.

**Claude Code**

```sh
claude mcp add --scope user pencilwright -- npx -y pencilwright mcp
```

**Codex**

```sh
codex mcp add pencilwright -- npx -y pencilwright mcp
```

**Any other agent that runs MCP servers over stdio**

```json
{
  "mcpServers": {
    "pencilwright": { "command": "npx", "args": ["-y", "pencilwright", "mcp"] }
  }
}
```

Then ask: *“Draw this project's architecture on the board.”* The server starts and the board opens by itself.

<details>
<summary>Run from a clone</summary>

```sh
git clone https://github.com/Brother-Sistemas/pencilwright.git
claude mcp add --scope user pencilwright -- node /absolute/path/to/pencilwright/mcp.mjs
```
</details>

### MCP tools

| Tool | What it does |
|---|---|
| `draw` | Runs drawing commands. `wait: true` answers once the screen has finished showing them |
| `scene` | Reads what is drawn, including what you moved, plus any conflicts |
| `open` | Opens the board in the browser |

## On the board

| Do this | To |
|---|---|
| Drag a shape, or the background | Move it, or pan |
| Wheel, **F** | Zoom, fit everything |
| Double-click | Rename, or create a note |
| **P**, **I**, **M** | Freehand pencil, add images, new mind map |
| **L** | Link the selected shape to a detail view. **Esc** comes back |
| **[** **]** **/** | Previous view, next view, search views |
| **Del**, **Ctrl+Z** | Delete, undo |

Images can also be pasted or dropped. In a mind map, **Tab** adds a branch, **Enter** a sibling, **F2** renames and
**Space** folds. There are nine surfaces, from pencil on paper to chalkboard and blueprint, and any view saves as PNG.

## Drawing language

One command per line, or separate them with `;`.

```text
view order
add terminator start "Start"
add io order "Read order"
add diamond ok "Valid?"
add usecase send "Confirm order"
add box error "Ask for review"
link start -> order
link order -> ok
link ok -> send "Yes" out=right in=left
link ok -> error "No" out=bottom in=left
layout flow
trace start -> order -> ok -> send
```

<details>
<summary><strong>Full reference</strong></summary>

```text
add <kind> <id> "label" ["subtitle"] [at=x,y | right-of=ID | left-of= | below= | above=] [gap=] [w= h=] [color=] [fill=hatch|solid|<color>]
    kinds: box service db queue cache actor cloud lb note text zone hexagon class lifeline circle diamond
           usecase io (input/output) terminator (start/end)
    zone  around=a,b,c [pad=40]
    class fields="+id: int;--;+save()"
add image <id> "label" file=C:/screens/login.png [w=] [h=]
mind <id> "text" [parent=ID] [side=left|right] [color=] [order=]
fold ID | unfold ID | fold all | unfold all

link A -> B "label"    arrows: -> --> <-> <--> -- ---    [id=] [route=elbow] [color=]
    heads  end=<mark> start=<mark>: arrow none triangle diamond filled-diamond circle dot
           one many zero-one one-many zero-many (ER cardinality)
    ports  out=right:25 in=left (face and percentage; auto restores the route)
    loop   link A -> A "retry"
    y=auto [step=60]  next message between lifelines, in order
line [id] x1,y1 x2,y2 ... ["label"] [dashed] [arrow] [color=]

move ID x,y | move ID right-of=ID | move ID by=dx,dy | move ZONE around=a,b
set ID "new label" [sub= color= fill= w= h= fields= detail=]
del ID... | undo | clear
layout flow [dir=right|down] [gap=96]   by level, no cycles
layout grid [cols=N] [gap=96]           creation order, accepts cycles
fittext [ID...]                         grows boxes until the text fits

view <name>                             switches views, creating it if needed
enter ID                                opens the view linked with detail=
tabs move NAME before=OTHER | tabs hide|show|del NAME...
tip "pinned tip" [color=] | untip N|all | say "caption"

trace A -> B -> C [speed=] [after=y]    a ball travels the arrows
spotlight ID... | spotlight off
zoom ID... | zoom at=x,y [w= h=] | zoom out | fit
focus ID | pause 800 | await

colors: graphite red blue green orange purple gray brown teal or #hex
```
</details>

The [gallery](gallery/) has one example of each diagram type, all about the same online shop: C4, UML, ER, deployment,
sequence, BPMN, event storming, context map, mind map, wireframe, journey, Gantt, gitflow and CI/CD.

## Skills

Skills teach your agent how to draw for a specific job: mapping an architecture, tracing a request, sketching a screen,
organizing ideas. Start with [pencilwright-skills](https://github.com/Brother-Sistemas/pencilwright-skills):

```sh
npx skills add Brother-Sistemas/pencilwright-skills
```

Then ask *“Create a drawing skill for the way I work”* and make your own.

## Command line

```sh
npx pencilwright serve                         # board at http://localhost:4317
npx pencilwright 'add lb lb "Load balancer"'   # send commands
npx pencilwright --scene                       # read the board
npx pencilwright --session lesson --url        # address of a named board
```

Each conversation gets its own board. To share one on purpose, use the same `session` name in every call.

| Variable | Meaning |
|---|---|
| `PENCILWRIGHT_PORT` | Port, `4317` by default |
| `PENCILWRIGHT_DATA` | Folder for boards and images, `~/.pencilwright` by default |
| `PENCILWRIGHT_SESSION` | Fixes the board name |
| `PENCILWRIGHT_NO_OPEN=1` | Never opens the browser by itself |

A clone that already holds boards keeps them in its own folder.

## Security

The server listens on `127.0.0.1`, refuses requests from other websites and forged hosts, and ships a strict
Content Security Policy. There is no login, so do not expose the port or use it on a shared machine with private
drawings. What your agent reads from the board goes to the model provider you use. See [SECURITY.md](SECURITY.md) for
the threat model and private reporting.

## How it works

`mcp.mjs` and the command line send the drawing language to `server.mjs`. `board.mjs` turns it into concrete
operations, saves them with a backup and streams them to every open tab. `public/app.js` queues and animates each one.
`public/geom.js` handles collisions and routing on both sides, so the agent and the screen agree.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). `node --test` is all the setup there is.

## License

[MIT](LICENSE)
