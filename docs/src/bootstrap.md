# Source setup and extension packaging

Run `npm ci` once in the checkout before using `npm run jazu help` or `node src/main.ts help`. The public command grammar is documented in [cli.md](cli.md). Runtime installation is explicit; commands do not install packages automatically.

`jazu build extension` produces `.cache/extension/` for Chromium’s Load unpacked action. The manifest signing key and origin allowlist are preserved. Install its native host with `node .cache/extension/host/install.ts` on the target Linux device.

Repository operator tools have the separate `node src/tools/main.ts COMMAND` entry. The public CLI has no `inst`, ranges or legacy build/deploy aliases.
