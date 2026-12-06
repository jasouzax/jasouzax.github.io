# Local hosting

`make` turns `content/` and `config.json` into the static `dist/` website. `serve static` hosts that output alone. `serve` also starts the emulated cloud, using local storage rather than Cloudflare production resources. An absent website output triggers a build.

The browser desk uses its virtual filesystem for local files. Native filesystem and shell access come through the Electron application or the explicitly installed Chromium native bridge. Local hosting and cloud deployment are separate actions; a static-only host does not supply cloud authentication or APIs.

Language variants share the same generated route system and resolve authored `lang` values through configured languages and fallbacks. See [engine implementation](../src/engine.md) and [CLI](../src/cli.md).
