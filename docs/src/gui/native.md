# Native desktop integration

The Electron desktop lives in `src/gui` and uses the root package and dependencies. It never imports or starts the personal server.

From the checkout root, run `npm ci`, then `npm run jazu gui`. Arguments after `gui`/`-g`/`--gui` go to Electron; `jazu -m -ss :8080 -g --kiosk` builds the site, waits for the static server and opens fullscreen. A standalone GUI action serves the current site on an ephemeral loopback port. Closing the GUI stops its server; the scheduler controls the other requested services.

The sandboxed renderer has no Node integration. Its isolated preload relays only the existing `jazu-host` message envelope; the main process accepts messages only from the pinned top-level localhost frame. Native host sessions use the same framing, validation and PTY implementation as the extension (`shared/host/`). Linux requires Python 3 or util-linux `script`. The trusted desktop stays on its pinned localhost origin; web links open in isolated local browser windows. Reloading closes native terminals.

On `/desk`, Files mounts the native filesystem using the same bounded channel as the personal server. Open and save work in normal editor/folder windows. `JAZU_APP_ROOT` optionally confines this view to an existing absolute directory; the default is `/` on Linux and the home drive on Windows. Paths inside the desk are relative to that root. Leaving `/desk` restores the browser filesystem, and reload ends native terminals.

Files → **This computer** offers clipboard read/write, system volume/mute, native-window discovery, focus, close and placement by screen coordinates. Linux window adapters use `i3-msg`, `swaymsg`, `hyprctl`, or `wmctrl` for other EWMH X11 managers. Native application size hints may round requested dimensions. Audio uses PipeWire/WirePlumber's `wpctl`. X11 key combinations use `xdotool`; Wayland global injection is explicitly unavailable. Missing system commands produce visible errors. Browser media still uses normal browser controls and permissions.

The desktop never exposes a shell-command RPC. Requests use validated operations, bounded numbers and base64 chunks; OS tools receive separate argument vectors. Only the pinned top-level localhost document may invoke them. Native window controls do not yet project every graphical application into the desk's split/layout graph, and full system audio capture plus compositor-independent Wayland input remain open. Windows has no native PTY backend.

Filesystem mounts read a detached root before installation and support cancellation. SPA navigation restores browser handles before the next desk initializes, preventing browser-folder seeding against native handles. Real Electron verification covers `/desk` → project → `/desk` and reopens the saved native file. The personal-server desk also releases its mount before navigating to another desk.

`src/main.ts` is the entry under both Node and Electron. The GUI action compiles the sandboxed preload and native host into `.cache/gui`, then launches Electron on that same entry. The Electron branch queues GUI startup rather than awaiting `app.whenReady()` from the ESM entry, avoiding a startup deadlock.

`npm run test:app` runs the graphical checks sequentially with isolated profiles and native filesystem fixture to verify renderer isolation, host RPC, file editing, clipboard restoration, navigation and scheduler readiness. `tests/src/gui/wm.test.ts` covers command adapters without touching the operator’s desktop; `tests/src/gui/linux.ts` is the optional isolated X11/i3 acceptance check. Full system audio capture, Wayland input and native-window projection remain incomplete.
