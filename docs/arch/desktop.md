# Desktop environment

The Electron GUI hosts a local website and supplies the native filesystem, clipboard, terminal and browser bridge. Trusted workspace content and external browser windows have distinct privileges. The GUI is not the node's automation-browser role.

Chromium kiosk installations use the extension and native-messaging host instead. The native host accepts only the configured extension and page origin. Startx/xinit can start the application as the graphical session; the restricted no-argument desktop remains tracked separately in `COMPONENTS.md`.

`node src/main.ts build gui` builds the preloads and host helpers. `build executable` packages the application, `build extension` builds the Chromium extension, and `build extinstall` installs its host. See [GUI implementation and trust boundaries](../src/gui.md), [bootstrap](../src/bootstrap.md), and [CLI](../src/cli.md).
