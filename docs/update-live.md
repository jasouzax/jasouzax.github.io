# Application updates

Production and staging have separate node installations. See [managed node updates](src/action/node.md) for public settings, first migration, rollback and isolation details.

From the codebase (or use the same arguments with the compiled `jazu`):

```sh
node src/main.ts node go home
node src/main.ts node update home
node src/main.ts node update staging
```

`home` fast-forwards `master`, installs dependencies, rebuilds the website and restarts the Pi's script service. Its real filesystem and LAN website belong to the Pi. `staging` fast-forwards its separate `staging` checkout, builds its image and replaces its isolated Docker node; its checkout, pipelines and state live in named volumes. The production engine runner refuses staging jobs. Publishing is performed by each branch's pipeline in its own environment. A node update rebuilds its local website; it does not itself publish Cloudflare Pages. Use the explicit release commands below when a pipeline has failed or the branch has not changed.

On this host, `node src/main.ts build` produces a native application. From an authored workspace run `jazu gui` to open the Electron desktop with its local native filesystem/terminal bridge; it does not need a personal server. Use the entire application directory, including its adjacent runtime, when moving it. The CLI retains the same node management commands.

Worker deployment is separate: `node src/main.ts cloud plan` / `cloud` for production, `npm run tf:staging -- plan` / `apply` for staging. Reconcile production's existing Terraform state with the new `.cache/cloud/source/cloud/infra` workspace before applying. Pages pipelines do not deploy Worker code or database migrations.

The updater does not provision absent checkouts or install systemd units. `node new` and `node disable` remain incomplete. The old `ops/` selectors and source/image mutation scripts are retired. Do not use old `src/main.ts server ...` commands; operator queue/status commands use `node --env-file=PRIVATE_FILE src/tools/main.ts server ...`.

## Publish the public websites

Run these on home, after updating each node. Production follows the owner-managed `master`; staging follows `staging`. Keep the existing private environment profiles on home.

```sh
ssh jason@192.168.1.22
cd /home/jason/jazu-master
set -a
. /home/jason/.config/jazu/production-cloud.env
set +a
node src/main.ts make --config .server/node-site.json
node src/tools/main.ts publish --skip_build --branch master --commit "$(git rev-parse HEAD)" --pages_project jazu --assets_bucket jazu-assets --state_file .server/state/published.json
```

Staging builds and publishes inside its container using its existing scoped credentials:

```sh
docker exec --workdir /site/code jazu-node-staging node src/main.ts make --config /site/code/.server/node-site.json
docker exec --workdir /site/code jazu-node-staging node src/tools/main.ts publish --skip_build --branch staging --commit "$(docker exec jazu-node-staging git -C /site/code rev-parse HEAD)" --pages_project jazu-staging --assets_bucket jazu-staging-assets --state_file /site/code/.server/published.json
```

A successful publish prints `JAZU_PUBLISH` with `deployed: true`; unchanged output may be skipped. Pages publication includes large assets in the corresponding R2 bucket. It does not promote branches or deploy Workers/database migrations.
