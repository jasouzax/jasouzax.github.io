# Local Electron workspace

From an authored workspace containing `content/` and `config.json`, run:

```sh
jazu gui
```

For source development use `node src/main.ts gui`; `node src/main.ts build` creates the native application. Keep its adjacent `runtime` directory with the executable. The desktop serves its document locally and starts its filesystem, clipboard and terminal bridge on this device. It does not require a personal server or a Worker connection. The no-argument restricted host-login desktop remains a separate unfinished component; use the explicit `gui` action.

Choose **Workspace → New Browser Window** (`Ctrl+N`, or `Cmd+N` on macOS) to browse locally. Web links open in these windows. Each window has address, back, forward and reload controls; `Ctrl+L` / `Cmd+L` focuses the address. Web pages share a persistent local browser profile, separate from the trusted desktop. HTTP and HTTPS addresses are supported; native file access belongs to the desktop file/terminal interface. Camera/microphone, notification and clipboard permission requests show a native allow/deny prompt.

Remote web pages have no desktop preload or host bridge. Their web contents are sandboxed, use context isolation and have no Node integration. The trusted toolbar accepts navigation IPC only from its own top-level document. It cannot be replaced by remote navigation. Local files and terminal commands remain available only through the trusted localhost desktop.

On Windows, the app includes a ConPTY terminal helper and starts the local PowerShell (or cmd) in your authored workspace. The compiled executable is available on the terminal PATH. Run `jazu node go NAME` / `jazu node update NAME` as in a normal terminal. Each controlling device needs its own private SSH configuration; it is not part of the executable or the browser profile.

Validation: `npm run test:app` runs the graphical checks sequentially because they use desktop focus/clipboard state. `tests/src/gui/browser.test.ts` checks address rules and English/Japanese labels without Electron. The graphical browser check uses local HTTP fixtures, verifies navigation/profile persistence and confirms that web pages cannot obtain the native host bridge.

See [native platform integration](gui/native.md) for filesystem confinement, PTY prerequisites, window-manager/audio adapters, kiosk options and the remaining platform limitations.
