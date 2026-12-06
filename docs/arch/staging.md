# Staging on home

Jazu uses separate node installations on the Pi. Production is the `master` script checkout at `/home/jason/jazu-master`, supervised by `jazu-node.service`. Staging's host checkout at `/home/jason/jazu-staging` builds the `jazu-node-staging` Docker container. Its runtime checkout, pipeline, browser profile and state are in Docker named volumes. See [managed node updates](../src/action/node.md) for installation, isolation and rollback details.

| Environment | Website | Node tunnel origin | Pi listener |
|---|---|---|---|
| Production | `jasouza.com` | `home-server.jasouza.com` | `127.0.0.1:8788` |
| Staging | `staging.jasouza.com` | `staging-server.jasouza.com` | `127.0.0.1:8789` |

Production also serves the independent static website to the LAN at `http://192.168.1.22:8080`. Cloudflare databases and cloud authentication remain separate. Staging's local website is available only on Pi loopback port 8081.

## Routine node updates

From a controlling checkout with its existing private SSH configuration:

```sh
node src/main.ts node go home
node src/main.ts node update home
node src/main.ts node go staging
node src/main.ts node update staging
```

The owner promotes production releases to `master`; the updater fetches and fast-forwards the selected branch. Production refuses staging engine jobs. Do not switch the production checkout to staging. Staging's experimental commands run inside its container without host directory or Docker socket mounts.

On the Pi, inspect the deployments with:

```sh
systemctl status jazu-node
journalctl -u jazu-node -n 50 --no-pager
docker ps --filter name=jazu-node-staging
docker logs --tail 50 jazu-node-staging
```

Production's public runtime sidecar is `.server/node-site.json`; its private repository/API configuration is `.server/server.json`, with persistent repositories and state under `.server/`. Existing host environment profiles are under `/home/jason/.config/jazu/`, mode 0600. The source service has full Pi filesystem access as user `jason`; root operations still require sudo. Its node updater has permission only for the configured service's start/stop/restart operations.

Unique data from retired browser containers is retained under `/home/jason/.local/share/jazu/legacy/`. These are recovery data, not active deployments. Never remove the active production `.server/`, staging Docker volumes, private profiles or Terraform state when cleaning build caches.

## Website publication

Node updates rebuild local output. To release both public sites separately, use the [production and staging publication commands](updates.md#publish-the-public-websites); production remains on the owner-managed `master` branch. Verify the Pages deployment commit and compare the public HTML/assets with the built output.

## Staging cloud infrastructure

The standalone Terraform root `cloud/infra/staging` owns staging Pages, Worker, R2, D1, custom domain and route. Its default `personal_origin` is `https://staging-server.jasouza.com`. Keep any existing `PERSONAL_ORIGIN` or `TF_VAR_personal_origin` override consistent with that address. Production retains its own origin and credentials.

Run from the machine owning the existing staging Terraform state, using its private staging environment:

```sh
npm run tf:staging -- plan
npm run tf:staging -- apply
```

Preserve/import existing resources before applying. Do not initialize a second independent state for resources already owned elsewhere. The state contains secrets and must remain private. `TF_VAR_*` inputs take precedence over the existing environment aliases; see [the infrastructure root guide](../../cloud/infra/staging/README.md) for bindings, imports and migrations.

Worker infrastructure updates are separate from static Pages/R2 publishing. A node update does not apply Terraform or database migrations. Existing deployments must preserve Durable Objects, D1 data, signing keys and secret bindings when adjusting the node origin.

The Pi tunnel routes the two node hostnames to their respective loopback listeners. A new staging origin also needs its proxied DNS record pointing to that tunnel. `PERSONAL_ORIGIN` on the staging Worker must select the staging hostname; sharing production's origin would route staging API/Git requests to the host service.
