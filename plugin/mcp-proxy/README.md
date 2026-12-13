# MCP idle proxy

The Claude desktop app starts every local (stdio) MCP server in `claude_desktop_config.json` when it launches, and keeps each one running until it quits. A heavy server you call once a day still holds 70 to 80 MB all day. With the switch on, empstack routes those servers through `proxy.mjs`. The proxy answers the app's startup questions from a cache, starts the real server on the first tool call, and stops the server's whole process tree after an idle time. The next call starts it again.

It needs only Node, which empstack already needs. It has no dependencies.

## Turn it on

Add a line to `~/.claude/empstack/switches.md`:

```
mcp idle: 60m              # or 2h, or off to put every server back
mcp idle keep: my-server   # optional: servers that stay always on
```

At each Claude Code session start, empstack's hooks module applies the line to every desktop app config it finds. It wraps stdio servers that are not wrapped yet and rewrites wrapped ones when the time or the proxy's Node flags changed, or when their Node is gone. With `off`, it unwraps them all. Without an `mcp idle` line, empstack never reads or writes the desktop config.

Restart the Claude desktop app after a change. When a session start changed a config, Claude says so once with your first prompt, and the empstack sidebar marks the `mcp idle` row "(restart the desktop app)".

Keep a server always on when it holds state you would lose on a stop, such as a signed-in browser or resource subscriptions, or when its cold start is too slow for you.

### What it changes and what it leaves alone

- Only stdio entries: those with a `command` and no `type`, or `type: "stdio"`. `http` and `sse` entries stay as they are.
- `env` and every other key stay as they are, in the same order. The file keeps its indentation, line endings, BOM and final newline, so `off` gives back the same bytes for a file laid out as the desktop app writes it, one key or item to a line. A file written by hand with an object or a list on one line comes back with those spread out, the content the same; the backup keeps it as it was.
- Before its first write to a config, empstack copies the file to `<config>.empstack-backup` and never overwrites that copy.
- A config that does not parse as JSON is left alone and reported.
- The proxy is copied to `~/.claude/empstack/mcp-proxy/proxy.mjs` (under `CLAUDE_CONFIG_DIR` when set), and the configs point there. A plugin update or uninstall never breaks them.
- The configs start the proxy with the absolute path of `node`, because GUI apps often lack your shell's `PATH`. empstack takes the first `node` on `PATH` that outlives a reboot, passing over fnm's per-shell links (`fnm_multishells`), temp folders and `node_modules/.bin`; with only such a link, it takes the install the link points to. A wrapped entry keeps its `node` while that file exists, so sessions that find another `node` do not rewrite the config.
- Only empstack's proxy counts as wrapped: a `proxy.mjs` under `empstack/mcp-proxy/`, or one started with `--idle-minutes`. A server that runs another `mcp-proxy/proxy.mjs` is wrapped like any other, and `off` leaves it as it is.

### Where it looks

| Platform | Config |
| --- | --- |
| macOS | `~/Library/Application Support/Claude/claude_desktop_config.json` |
| Windows, installer | `%APPDATA%\Claude\claude_desktop_config.json` |
| Windows, packaged app | `%LOCALAPPDATA%\Claude-Data\claude_<package id>\claude_desktop_config.json`, and `%LOCALAPPDATA%\Packages\Claude_<id>\LocalCache\Roaming\Claude\` for older builds |
| Linux | `$XDG_CONFIG_HOME/Claude/claude_desktop_config.json` (`~/.config` by default), for unofficial builds |

Claude Code's own MCP servers (`~/.claude.json`, project `.mcp.json`) are not wrapped. Claude Code rewrites `~/.claude.json` while it runs, so an outside edit can be lost or can overwrite its state. A `.mcp.json` is shared through git, so a machine's Node path must not go into it. Claude Code also starts and stops those servers with each session.

## Apply it by hand

`wrap.mjs` does the same as the switch, on the configs it finds or on the files you name.

```powershell
node mcp-proxy/wrap.mjs --dry-run
```

```powershell
node mcp-proxy/wrap.mjs --idle 60m --keep my-server
```

```powershell
node mcp-proxy/wrap.mjs --undo
```

`--dry-run` prints each changed entry before and after, with `env` values shown as `<hidden>`, and writes nothing. `--node <path>` picks the Node binary.

## What the proxy answers itself

| Request | With a cache | Without a cache, or a different `protocolVersion` |
| --- | --- | --- |
| `initialize` | cached result | starts the real server and relays its answer |
| `tools/list`, `prompts/list`, `resources/list`, `resources/templates/list` | cached result while the server is stopped | forwarded |
| `ping`, `logging/setLevel` | answered locally; the log level is replayed to each new server | same |
| anything else, such as `tools/call` | starts the server if needed, then forwards | same |

Each start of the real server refreshes the cache in `~/.claude/empstack/mcp-proxy/cache/`, keyed by the real command and arguments. When a list changed since the app last read it, the proxy sends `notifications/tools/list_changed` (or the prompts or resources one). Requests and notifications the server sends to the app pass through both ways.

Proxy options, for a config written by hand:

- `--idle-minutes N`: minutes with no request before the server stops. `0` never stops it. The default is 60, or `EMPSTACK_MCP_IDLE_MINUTES` when set.
- `--name label`: names the cache file and the `[empstack mcp-proxy label]` lines on stderr. The app writes those lines to its MCP server logs.
- `EMPSTACK_MCP_PROXY_CACHE`: the cache folder.

## How it stops a server

The idle timer runs only while no request is open, so a slow tool call is never cut off. A request the app cancels (`notifications/cancelled`) no longer counts as open; one still waiting for the server to start is never sent.

- On Windows, the proxy runs `taskkill /T /F` on the server. Launchers such as `cmd /c x.cmd` and uv `.exe` shims start Python as a child, and `/T` takes the whole tree.
- On macOS and Linux, the server runs in its own process group. The proxy sends `SIGTERM` to the group, then `SIGKILL` after 3 seconds.
- When the app closes the proxy's input, the proxy stops the tree as above. When the app kills the proxy outright, the server's input closes. On Windows, Node's job object also ends the process the proxy started, but not that process's own children. A stdio server exits when its input closes, so its process ends either way; a grandchild that never reads its input, such as a helper a launcher started, keeps running until it exits by itself.

`.cmd` and `.bat` commands run through `cmd.exe`, because Node cannot start them directly. A bare name is found the way `cmd.exe` finds it, by the `PATHEXT` extensions only, so `npx` is `npx.cmd` and not the extensionless shell script beside it. Each argument is quoted and `^`-escaped for both `cmd.exe` and the batch file's `%*`, as cross-spawn does for npm shims, so `%VAR%`, quotes, a trailing backslash, `&` and `|` reach the server as written.

## Cost

Private working set (Task Manager's **Memory**), measured on Windows 11 with Node 24.21 after 15 seconds idle, the real server stopped, mean of 3 to 5 runs:

| Process | Private working set |
| --- | --- |
| bare `node -e "setInterval(...)"` | 11.7 MB |
| idle proxy, plain `node` | 15.0 MB |
| idle proxy, as the configs start it | 13.2 MB |

The full working set swung between 39 and 56 MB from run to run; most of it is the `node.exe` image and system DLLs, which every Node process shares.

The configs start the proxy as `node --lite-mode --max-semi-space-size=1 proxy.mjs ...`. There is no cap on the heap: a tool result such as a base64 screenshot is one message of several MB, and the proxy holds it whole while it relays it. A 20 MB message took the proxy to 51.6 MB for the moment it was relayed, and it was back at 12.8 MB 45 seconds later. A change to the flags in `hooks/lib/mcp-idle.mjs` rewrites every wrapped entry at the next session start. `windows-mcp` 4.0.11 runs as three processes (`windows-mcp.exe` and two `python.exe`) and took 3 to 10 seconds to answer its first call after a stop.

## Tests

```powershell
node --test "dev/tests/mcp-proxy/*.test.mjs"
```

Run from the repository root. `dev/tests/mcp-proxy/proxy.test.mjs` drives the proxy over stdio with a fake server, `fake-server.mjs` beside it. The fake server starts a child that outlives it, like a launcher's Python child, so the tests can check that the whole tree stops. They also cover cancelled calls, a 20 MB message under the configs' Node flags, and on Windows the `.cmd` lookup and the quoting of odd arguments through batch launchers in a folder with spaces and Korean, the real `npx` included. `dev/tests/mcp-proxy/lib.test.mjs` covers the switch, the config rewrite, the search per platform, the sync and `wrap.mjs`.
