# Standalone staging infrastructure

This Terraform root creates staging Pages, R2, a Worker with its secret/resource bindings, a Pages custom domain, proxied DNS and a Worker route. Defaults match Jazu's `<pipeline branch="staging">`. Its node origin is `https://staging-server.jasouza.com`, routed to the isolated staging container, with staging credentials, a separate staging bucket and no production Terraform state dependencies. Existing `PERSONAL_ORIGIN` or `TF_VAR_personal_origin` overrides must select this staging origin too.

From the repository root, with Node 22.18+, dependencies installed and Terraform 1.7+ on PATH:

```sh
npm run tf:staging -- plan
npm run tf:staging -- apply
```

`setup.ts` bundles the Worker before running Terraform. `TERRAFORM_BIN` may point to a custom Terraform executable. Apply uses Terraform's normal review prompt; flags are forwarded if needed. Run provisioning from one machine and preserve its state. See [the Pi deployment guide](../../../docs/arch/staging.md) for the full post-merge sequence and `.env` inputs. The helper does not create API tokens, HMAC secrets or Access tokens; it reuses the configured values.

The generated Worker bundle contains no injected secrets. Only Terraform state/plan contain the sensitive bindings. Local state, tfvars, saved plans and provider caches are ignored; the provider lock file is committed. The initial static Pages deployment remains the job of the staging XML pipeline. Domain/certificate activation may remain pending until Cloudflare completes verification.

The setup command also reads public project `repo` declarations into the Worker's legacy `PROJECT_CLONE_ORIGINS` binding. Clone/fetch reads prefer the personal node and fall back to revision-pinned public HTTPS providers; pushes remain on the personal node. The `REPOSITORIES` catalog is published independently through the selected staging Worker. A static Pages deployment alone does not update Worker code/bindings.

## Validation without provisioning

Set `TF_VAR_object_migration_enabled=false` on an existing deployment that already applied `server-v1`. Replaying its initial class migration is rejected by Cloudflare. Omitting it preserves the existing Durable Objects; it does not delete them. New deployments still need the initial migration enabled.

For an existing deployment whose secret values are unavailable locally, set `TF_VAR_inherited_secret_names` to a JSON array of existing secret names (for example `["AUTH_JWT_SECRET", "VAPID_PRIVATE_KEY"]`). Terraform uploads those as Cloudflare `inherit` bindings and leaves their values unchanged, including optional JWT/agent secrets with no local value. Verify the names exist on the live Worker first. Other required input variables still need valid values for validation, but inherited secret values are not uploaded. Do not generate replacement signing/recovery keys to fill a missing local backup. An inherited secret must be backed up separately by its original owner; Cloudflare does not return its value.

Google sign-in reuses `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` from private `.env`; the latter is a Worker secret. `GOOGLE_ADMIN_SUB` is an optional immutable Google subject override; public contact email never grants ownership. Register `https://staging.jasouza.com/api/_/auth/google/callback` as the Web client's exact redirect URI. Applying this root migrates D1 authentication tables before publishing the updated Worker. See [Google sign-in and account/key behavior](../../../docs/feat/work.md#google-sign-in). No provider tokens or client secrets are embedded in Pages.

Encrypted Work messaging provisions the separate `jazu-staging-work` D1 database and applies `migrations/*.sql`. Guests use automatic browser sessions; the pinned Google admin needs no owner access token. Enable Google Drive API and the `drive.appdata` scope in the OAuth project, then sign in once as the admin to save the private key in Drive and publish the public key. `WORK_OWNER_EMAIL` defaults to `jason@jasouza.com`. See [the Work guide](../../../docs/feat/work.md#encrypted-messaging-implementation) for setup and key behavior. Mocked Terraform tests disable `work_migrations_enabled`; normal provisioning keeps its default `true`.

```sh
node cloud/infra/staging/setup.ts validate
node cloud/infra/staging/setup.ts test
terraform -chdir=cloud/infra/staging fmt -check -recursive
```

`test` uses a mocked Cloudflare provider: no live resources are created or destroyed, and no credentials are needed. It checks staging isolation, Pages branch/domain/DNS, the actual allocated Pages origin, R2/route bindings and the secret names. The Node regression test checks `.env` alias precedence. `content_sha256` ensures rebuilt Worker code triggers a Terraform update even when the bundle path stays the same.

## Existing manually provisioned staging resources

Only import resources that already exist. Replace the identifiers with their actual values; import before the first apply:

```sh
npm run tf:staging -- import cloudflare_pages_project.site ACCOUNT_ID/jazu-staging
npm run tf:staging -- import cloudflare_r2_bucket.assets ACCOUNT_ID/jazu-staging-assets/default
npm run tf:staging -- import cloudflare_pages_domain.site ACCOUNT_ID/jazu-staging/staging.jasouza.com
npm run tf:staging -- import cloudflare_dns_record.site ZONE_ID/DNS_RECORD_ID
npm run tf:staging -- import cloudflare_workers_script.router ACCOUNT_ID/jazu_staging_router
npm run tf:staging -- import cloudflare_workers_script_subdomain.router ACCOUNT_ID/jazu_staging_router
npm run tf:staging -- import cloudflare_workers_route.router ZONE_ID/ROUTE_ID
```

Then plan and apply to reconcile bindings and upload the bundled Worker. Do not import production resources into this state. If staging was already managed by another Terraform state, transfer ownership rather than managing it from two states.

Provider references: [Pages domain](https://registry.terraform.io/providers/cloudflare/cloudflare/latest/docs/resources/pages_domain), [DNS record](https://registry.terraform.io/providers/cloudflare/cloudflare/latest/docs/resources/dns_record), [Worker script and secret bindings](https://registry.terraform.io/providers/cloudflare/cloudflare/latest/docs/resources/workers_script).

Client recovery fallback additionally requires a persistent random 32-byte base64url `WORK_FALLBACK_KEY` in private `.env`. The wrapper provisions it as a Worker secret, separately from D1. Preserve it securely and never regenerate it during deployment; loss/rotation would prevent recovery of existing `unstored_keys`. Local Terraform state/plans also contain the secret. Migration 0006 adds client-only sealed backups and non-secret Drive-completion markers. Guests and owner keys never use the fallback.

Realtime uses the `REALTIME` binding and exported `Realtime_Hub` Durable Object class, created with SQLite storage by migration tag `realtime-v1`. Keep that class/tag stable across code deployments; do not delete/recreate the namespace to update code. SQL migration 0007 adds the presence projection, bounded connection counters and durable delivery outbox. The same binding/migration is in `cloud/infra/wrangler/local.jsonc` for synthetic browser/runtime tests. Backend deployment must precede the new static runtime. No new Google scope or secret is required.


Before `plan` or `apply`, `setup.ts` discovers existing Durable Object namespaces and their migration tag. Fresh staging creates both `Realtime_Hub` and `Server_Hub`; routine updates preserve existing namespaces, and partial deployments add only missing classes. Explicit `TF_VAR_object_migration_enabled` / `TF_VAR_object_migrations` inputs override discovery. Secret inheritance is strict and includes the owner subject and claim digest; restore the correct private profile or inherit its deployed bindings rather than replacing them with defaults. The existing D1 replication mode is explicitly disabled.

## Repository host

`repo.staging.jasouza.com` is a Worker custom domain with an explicit staging route, preventing production wildcard routes from intercepting it. Cloudflare provisions its DNS and certificate; wait for certificate activation before declaring the endpoint ready. The Worker binds its own `jazu_staging_router-repositories` namespace. Production repository resources and storage are outside this Terraform root.

## Live release and rollback verification

After the staging pipeline finishes, select its exact successful release commit:

```sh
node --env-file=.env --import tsx cloud/infra/staging/verify.ts RELEASE_COMMIT
node --env-file=.env --import tsx cloud/infra/staging/verify.ts RELEASE_COMMIT --rollback
```

The first command is read-only. The second briefly rolls **the `jazu-staging` Pages project** to a previous successful staging deployment, verifies its HTML through both the Pages alias and `staging.jasouza.com`, and restores the selected release in `finally`. It never targets the main Pages project or changes Worker code, bindings, repository KV or R2 objects. Use a completed release, without another staging publication in progress. Preview deployments are excluded. A changed canonical release is left untouched rather than overwritten.

Preflight checks the project name, production branch `staging`, exact canonical commit, Worker `DOMAIN`/`PAGES_ORIGIN`, and deployment preview hostname. HTTPS HTML hashes must agree across the immutable deployment URL and both public aliases. Failed rollback verification still restores and verifies the original deployment; an API/network outage can prevent recovery, so preserve access to the [Pages rollback controls](https://developers.cloudflare.com/pages/configuration/rollbacks/). Restoring a newer successful deployment is supported by that same API. Credentials remain in request memory and are never printed.

Unit verification: `node --import tsx --test tests/cloud/infra/staging/verify.test.ts`. Synthetic API fixtures cover scope guards, preview exclusion, restoration after failed HTML verification, and preservation of concurrent newer releases.

The live rehearsal passed on 2026-12-03: `7a6bd4f07c9ca8da4d9c7d3aea5ca6adb8dd9044` → `3da4639407ef71f49882f915220913ce7aadaabe` → the original `7a6bd4f` deployment. Both public HTML aliases matched each selected deployment's immutable preview hash. The newest release remained canonical after recovery.
