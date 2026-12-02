# Repository sources

`repo` accepts an ordered list of `git`, `npm`, `pypi`, `docker`, `deb` and `rpm` sources. A bare repository URL remains a Git source. Private node synchronization may use SSH; anonymous edge fallback metadata contains only eligible, credential-free public sources.

## Public catalog publication

The catalog contains `version`, a SHA-256 source-list `revision`, and ordered `{type,value}` entries. It contains no collaborators, pipeline commands, server paths or private/confidential projects. Local endpoints, IP literals, nonstandard ports and the site's own routing hosts are excluded from public fallback. PyPI names are normalized. Readers validate the complete shape and revision before using an entry.

Each website Worker has its own `REPOSITORIES` KV namespace. Staging creates a separate namespace rather than sharing production storage. The independent repository Worker binds the namespace discovered on its website Worker.

`cloud` synchronizes this data independently of whether infrastructure or Pages bytes changed. The standalone operator command selects its target explicitly:

```text
node --import tsx src/tools/main.ts publish --skip_build --repositories_worker jazu_staging_router --pages_project jazu-staging --assets_bucket jazu-staging-assets --branch staging
```

Without `--repositories_worker`, standalone `publish` retains its Pages/R2-only behavior. Both authored deployment pipelines select their matching Worker. Deploy that Worker's namespace/binding before the first catalog publication.

Publication discovers only the selected Worker's binding, lists `repo:` keys, withdraws removed projects, and writes changed revisions in bounded batches. Other key prefixes are preserved. An empty catalog withdraws all project keys. Partial bulk success fails publication; dry runs perform no metadata API requests. Only authenticated Cloudflare API requests carry the deployment credential, and API response text is never echoed into errors.

Storage and publication follow the Cloudflare [bulk-write](https://developers.cloudflare.com/api/resources/kv/subresources/namespaces/methods/bulk_update/) and [bulk-delete](https://developers.cloudflare.com/api/resources/kv/subresources/namespaces/methods/bulk_delete/) APIs. Worker binding discovery uses [script settings](https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/settings/methods/get/). KV propagation follows [Cloudflare's consistency model](https://developers.cloudflare.com/kv/concepts/how-kv-works/).
