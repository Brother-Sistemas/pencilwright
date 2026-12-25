# Security policy

## Reporting a vulnerability

Please do not open a public issue. Use **Security > Report a vulnerability** on the
[GitHub repository](https://github.com/Brother-Sistemas/pencilwright/security/advisories/new).
Include the version, the steps to reproduce and what an attacker gains.

Security fixes land on the latest release. Older versions are not patched.

## What Pencilwright protects

Your drawings often describe private systems, so the default is that nothing leaves your machine.

| Threat | Protection |
|---|---|
| Someone on your network opens your boards | The server listens on `127.0.0.1` only |
| A website you visit reads or changes a board | Requests with a foreign `Origin` or a cross-site `Sec-Fetch-Site` get 403. No CORS headers are ever sent |
| DNS rebinding | `Host` must be `localhost`, `127.0.0.1` or `<name>.localhost`, on the right port |
| Clickjacking | `frame-ancestors 'none'` and `X-Frame-Options: DENY` |
| Script injection through drawing text | Text is painted on a canvas or set as plain text, and the Content Security Policy only runs the board's own files |
| A file disguised as an image | The type comes from the content. PNG, JPG, GIF and WebP only, and never SVG, which can carry scripts |
| Path traversal | Boards and images are only reachable through validated names |
| Memory exhaustion | Request bodies stop at 1 MB, images at 20 MB |
| Supply chain | Zero runtime dependencies. CI actions are pinned to commit hashes |

There is no telemetry, no account and no outbound request.

## What it does not protect

- **Other programs and users on the same machine.** There is no login. Anything that can reach your
  loopback interface can read and edit boards. Do not run Pencilwright on a shared host if the
  drawings are private.
- **Exposed ports.** Do not put the port behind a tunnel or a reverse proxy. It is a local tool.
- **Storage.** Boards are plain JSON, unencrypted, in `~/.pencilwright` or in the folder set by `PENCILWRIGHT_DATA`.
- **What your agent does.** The agent reads the board through the `scene` tool and that text goes to the
  model provider you use. `add image file=...` copies any image your user account can read onto the board.
  Treat text from people you do not trust as untrusted input: it could try to steer the agent.
