# Application updates

Production and staging have separate node installations. See [managed node updates](src/action/node.md) for public settings, first migration, rollback and isolation details.

From the codebase (or use the same arguments with the compiled `jazu`):

```sh
node src/main.ts node go personal
node src/main.ts node update personal
node src/main.ts node update staging
```

`personal` fast-forwards `master`, installs dependencies, rebuilds the website and restarts the Pi's script service. Its real filesystem and LAN website belong to the Pi. `staging` fast-forwards its separate `staging` checkout, builds its image and replaces its isolated Docker node; its checkout, pipelines and state live in named volumes. The production engine runner refuses staging jobs. Publishing is performed by each branch's pipeline in its own environment.

On this host, `node src/main.ts build` produces a native application. From an authored workspace run `jazu gui` to open the Electron desktop with its local native filesystem/terminal bridge; it does not need a personal server. Use the entire application directory, including its adjacent runtime, when moving it. The CLI retains the same node management commands.

Worker deployment is separate: `node src/main.ts cloud plan` / `cloud` for production, `npm run tf:staging -- plan` / `apply` for staging. Reconcile production's existing Terraform state with the new `.cache/cloud/source/cloud/infra` workspace before applying. Pages pipelines do not deploy Worker code or database migrations.

The updater does not provision absent checkouts or install systemd units. `node new` and `node disable` remain incomplete. The old `ops/` selectors and source/image mutation scripts are retired. Do not use old `src/main.ts server ...` commands; operator queue/status commands use `node --env-file=PRIVATE_FILE src/tools/main.ts server ...`.
