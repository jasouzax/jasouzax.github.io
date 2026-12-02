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

## Ordered Git reads

Node synchronization filters the authored list to Git sources and fetches the declared branch in order. A successful fetch must still extend the last observed history; a rewritten primary is reported rather than hidden by a secondary. Pushes always target the primary Git source and never report a secondary's existing commit as a successful push.

When the personal node is unavailable, edge discovery probes public HTTPS Git sources in order, then redirects to `/{id}/_git/source/{revision}/{index}/info/refs`. Subsequent discovery and upload-pack requests use that exact source and revision. A withdrawn source, changed revision or failed pinned provider fails the transfer instead of silently switching repositories. Clients can retry discovery. Existing installations without the new binding retain the previous single-provider configuration until upgraded.

## Public package reads

The project catalog also exposes these read-only paths on the repository host:

| Declaration | Path | Upstream |
| --- | --- | --- |
| `npm:@team/library` | `/npm/{id}/@team/library` | npm metadata, versions and package tarballs |
| `pypi:example-package` | `/pypi/{id}/simple/example-package/` | PyPI HTML or JSON Simple API |
| `pypi:example-package` | `/pypi/{id}/pypi/example-package/json` | PyPI project JSON, with optional version before `/json` |
| `deb:https://packages.example.net/apt` | `/apt/{id}/dists/stable/InRelease` | Relative paths under the declared apt base |
| `rpm:https://packages.example.net/rpm` | `/dnf/{id}/repodata/repomd.xml` | Relative paths under the declared RPM base |
| `docker:alpine:latest` | `/v2/{id}/manifests/latest` | OCI manifests, content-addressed blobs and tag listing |

Compatible declarations are tried in authored order before returning any bytes. These endpoints cover declared projects, so unrelated dependencies still need their normal registry/index. npm metadata retains upstream `dist.tarball` and integrity values; PyPI retains upstream artifact links and hash fragments. apt/RPM metadata, signatures and artifacts pass through unchanged. A digest-qualified OCI source accepts that initial manifest digest and content-addressed child manifests; a tag-qualified source accepts its declared tag and content-addressed manifests.

Only GET and HEAD are accepted. Requests discard visitor authorization, cookies and Cloudflare Access credentials. Redirects must use public HTTPS endpoints; ordinary package redirects stay within their declared repository. Content-addressed OCI blobs can follow signed public CDN redirects, with registry authorization removed at a host boundary. Anonymous OCI bearer exchange validates the realm and explicitly requests only `repository:{image}:pull`. Token responses are bounded and tokens stay in request memory. No upload endpoint or private/confidential project is exposed by the catalog.

Protocol references: [npm metadata](https://github.com/npm/registry/blob/main/docs/responses/package-metadata.md), [Python Simple Repository API](https://packaging.python.org/en/latest/specifications/simple-repository-api/), [OCI distribution redirects and digests](https://github.com/opencontainers/distribution-spec/blob/main/spec.md), and [public registry token scopes](https://distribution.github.io/distribution/spec/auth/scope/).

Validation includes real Git clone/fetch through revision-pinned secondary selection, `npm view` against the local edge adapter, `pip index versions` against its Simple API, live Debian InRelease/Fedora repomd.xml reads, and an anonymous Docker Hub index/platform-manifest/config-blob pull with SHA-256 verification. These read-only probes use public packages and synthetic project declarations.

Staging verification on 2026-12-03 confirmed the isolated namespace's published entries match the generated catalog, a repeated publication writes nothing, and `https://repo.staging.jasouza.com/v2/` serves OCI discovery over an active certificate. An explicit staging route prevents production wildcard interception. Unknown private package requests return 404. The staging Worker update retained all ten existing secret bindings.
