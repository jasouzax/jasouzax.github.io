# JAZU device bridge (`extension/`)

The reusable native runtime lives in `shared/host/{main,frame,protocol,pty}.ts` with `pty_shim.py`. `jazu build extension` packages that runtime inside `.cache/extension/host/shared`, so the unpacked output is self-contained. `jazu native-host` enters the framed protocol before the action scheduler; `jazu native-host install` installs the public unpacked package for an explicitly chosen browser profile. The Electron desktop uses the same validated protocol and PTY code. Both compiled PTY backends (Python and `script`) were exercised on the ARM64 personal server; real Chromium/display acceptance remains with the owner.

Lets the desk at `http://localhost:<port>/desk` open a **real shell on this machine** (a pty running your login shell), instead of the WebAssembly BusyBox. Meant for the kiosk setup: a Debian box with only an X server, `xinit`, and Chromium showing the desk full screen.

```
/desk page (xterm.js)
   │  window.postMessage          origin-checked: same window, same origin
content.js  (runs on http://localhost/*)
   │  chrome.runtime port         only this extension can reach it
background.js  (service worker)   approves the page origin, drops unknown message types
   │  native messaging (stdio)    Chrome starts the host only for this extension's id
host/host.ts  (Node)              validates every request, owns the ptys
   │  pipes
host/pty_shim.py  →  your shell on a pseudo-terminal
```

| Path | What it is |
|---|---|
| `manifest.json` | MV3 manifest. Permission: `nativeMessaging` only. Fixed `key`, so the extension id is always `ilknanailmbdidbefkfaaappibiangdd` |
| `allowed_origins.json` | The page origins that may use the bridge. Default `["http://localhost:8080"]` |
| `content.js`, `background.js` | The relay (see above) |
| `host/host.ts` | The native messaging host: framing, sessions, flow control |
| `host/frame.ts`, `host/protocol.ts`, `host/pty.ts`, `host/pty_shim.py` | Framing, request validation, pty backends |
| `host/install.ts` | Writes the launcher and the native messaging manifests |
| `xinitrc.example` | A kiosk `~/.xinitrc` |

## Setup on the machine

The kiosk script and shell installer target a POSIX/Linux desktop with `xinit`, an installed `jazu`, `python3` (or the util-linux `script` PTY fallback), and Chromium or Chrome for Testing. A source checkout can use a wrapper that executes `node /absolute/path/to/src/main.ts "$@"`; a standalone unpacked installer needs a project-supported Node runtime. The native launcher pins its runtime and keeps Electron in Node mode.

The launcher requires a browser build that accepts `--load-extension`. [Chromium's announcement](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/1-g8EFx2BBY) distinguishes Chromium/Chrome for Testing from branded Chrome, which removed this flag. Verify the target build during display acceptance.

```sh
cd /opt/jazu                       # the public site, config.json and content/
jazu make build extension
jazu native-host install --origin http://localhost:8080 --user-data-dir "$HOME/.config/jazu-desk"
cp .cache/extension/xinitrc.example "$HOME/.xinitrc"
chmod +x "$HOME/.xinitrc"
```

The installer pins `.cache/extension/host/jazu-host` to the current runtime/entry, writes a `jazu.desk.host.json` native manifest for the fixed extension id, and records the explicitly allowed page origin. The browser profile must match the installed `--user-data-dir`. `--system` additionally targets system native-host directories. Reinstall after moving the runtime. Use `jazu native-host install --uninstall --user-data-dir "$HOME/.config/jazu-desk"` to remove that profile's registration. A standalone unpacked package also retains `node .cache/extension/host/install.ts`.

Configure the absolute `JAZU_DIR`, `JAZU_BIN`, `CHROMIUM_BIN`, `JAZU_KIOSK_PORT`, `JAZU_KIOSK_PROFILE` and optional `JAZU_EXTENSION_DIR` in the launcher environment, then start the session with `startx`. Defaults use `/opt/jazu`, the PATH executables, port 8080 and the profile above. It binds `jazu -ss 127.0.0.1:PORT` explicitly to IPv4 loopback, accepts only its own child's exact post-listen readiness line, and starts Chromium at the allowlisted `localhost` origin in kiosk mode. This avoids inconsistent localhost IPv4/IPv6 resolution between the listener and browser. An occupied port or failed child never authorizes browser startup. Browser exit stops its server; server exit stops its browser. Private temporary readiness logs are removed on exit. It does not disable Chromium's sandbox or cookie protections.

Inside `/desk`, **Open terminal** starts the device shell whenever the bridge answers; `host:` forces it and `pid:` uses the WASM shell. Native messaging stdout remains exclusively framed protocol, following [Chrome's native-messaging contract](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging).

If you change the server port, run the installer again with the new `--origin` (or edit `allowed_origins.json`) and reload the extension.

## Threat model

**What you are granting.** Anything that can run JavaScript in the allowed page gets an interactive shell with *your user's* permissions. The bridge deliberately has no command allow-list: a terminal that cannot run what you type is not a terminal. Protect the page instead.

| Risk | Mitigation here | What you must still do |
|---|---|---|
| A public website reaching the shell | Content script runs only on `http://localhost/*`; the service worker accepts only the exact origins in `allowed_origins.json`, taken from the browser-verified sender (never from message content), top-level frames only. No `externally_connectable`, no host permissions | Never serve this desk from a real domain with the extension installed; never add non-localhost origins |
| Another site or extension talking to the host | Chrome starts the host only for `chrome-extension://ilknanailmbdidbefkfaaappibiangdd/` (native manifest `allowed_origins`) | Do not install untrusted extensions in the kiosk profile |
| A network attacker | The host listens on no port; `npm run serve` binds `127.0.0.1` | — |
| Another local program serving a page on the allowed port | None in software | Start the server before the browser, keep the port fixed, and treat the machine as single-user. On a shared machine any local user can bind a free port ≥ 1024, so do not use this there |
| XSS in the site | The site's CSP; the desk is built from owner-authored content only | Keep it that way: do not render third-party HTML in `/desk`, and do not browse other sites in this kiosk window |
| Malformed or hostile messages | `host/protocol.ts` accepts four request types with integer-range checks; frames above 4 MiB are refused; at most 16 shells; shell chosen by the host, never by the page | — |
| Runaway output | The host pauses the shells when Chrome's pipe is full | — |

Closing the tab ends its shells. A document disconnect retains its native host for 30 seconds so a reload in the same browser tab and approved origin can reattach. Each shell keeps at most 512 KiB of base64 output in worker memory (sixteen shells maximum); old chunks are discarded. The unrestricted runtime desk restores retained shells in new terminal windows, reserves their IDs before opening new shells and resumes live input after replay. Fixed desks and the remote `/server` desk do not restore local shells. A different tab or origin cannot acquire these sessions, and a replaced document cannot send input through its old port. Grace expiry, tab close, native-host failure or browser/extension restart ends the lease. No terminal output or resume token is written to disk.

## Protocol (page ⇄ host)

Every message is a JSON object. The page wraps it as `{ channel: "jazu-host", direction: "to_host" | "to_page", message }` on `window.postMessage`.

| From the page | Meaning |
|---|---|
| `{type:"hello"}` | Extension answers `{type:"hello", extension, timeout_ms}` at once and starts the host |
| `{type:"open", id, cols, rows}` | New shell, `id` chosen by the page (1 … 2³¹−1) |
| `{type:"resume", id}` | Extension-only request: replay the retained shell output; does not open another PTY |
| `{type:"input", id, data}` | Keystrokes, base64 of UTF-8 bytes (Ctrl+C is just `\x03`) |
| `{type:"resize", id, cols, rows}` | New terminal size (1 … 500) |
| `{type:"close", id}` | Hang up the shell |

| From the host | Meaning |
|---|---|
| `{type:"host_ready", version, user, hostname, home, shell, pty, sessions?}` | The host started; `pty` is `python` or `script`. The extension adds retained session IDs; they are scoped to the browser-verified tab and origin |
| `{type:"opened", id}` · `{type:"output", id, data}` · `{type:"exit", id, code}` | Shell lifecycle; `output.data` is base64, `code` is the shell's exit status |
| `{type:"error", id?, message}` | A request was refused |
| `{type:"host_error", message}` / `{type:"host_closed"}` | The host or the origin check failed / the connection ended |

Environment variables for the host: `JAZU_HOST_SHELL` (absolute path; overrides the account's login shell), `JAZU_HOST_PTY` (`python` or `script`).

## Troubleshooting

| Symptom | Cause |
|---|---|
| The terminal prints "Device shell unavailable…" and nothing else | The extension did not answer: not loaded, or the page origin is not allowed (check `chrome://extensions`, the port in `allowed_origins.json`) |
| `Specified native messaging host not found.` | The manifest is not in the profile Chromium runs with. Re-run `extension:install` with the same `--user-data-dir` as the launch command |
| `Access to the specified native messaging host is forbidden.` | The extension id differs from `ilknanailmbdidbefkfaaappibiangdd` (the `key` in `manifest.json` was changed) |
| `Native host has exited.` | The host crashed at start. Run `extension/host/jazu-host` in a terminal: it prints a framed `host_error` (binary-ish) and its reason on stderr; usually no `python3`/`script`, or Node older than 22.18 |
| Garbled full-screen programs after resizing | You are on the `script` fallback; install `python3` |

Verification status is tracked in [docs/feat/desk_env.md](../docs/feat/desk_env.md).
