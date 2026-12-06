# Compiled application container

`jazu build container` prepares a context from the installed runtime allowlist, then builds the Linux image `jazu` for the host architecture. Docker must be running. The context contains code, dependency metadata and ready WASM inputs; authored content, private settings and generated website output are excluded. The public cloud commit timestamp is passed as a build argument so a packaged executable retains its infrastructure revision.

The root Dockerfile builds the native Electron application, splits that application into bounded reproducible layers, and copies those layers into the final image. Startup is `/opt/jazu/jazu`; the old serve/host/server selector and separate automation-browser image are retired. The image includes system Tor, native development tools, Python, Git, Terraform and optional Xvfb support for graphical actions. It runs as UID 1000 in `/site`; mounted files must be writable by that account. The Chromium sandbox remains enabled.

```
jazu build container
docker run --rm jazu help
docker run --rm -p 8080:8080 -v "$PWD":/site jazu serve
docker run --rm -v "$PWD":/site jazu make
```

The mounted working directory owns `content/`, `config.json`, `.env`, `dist/` and persistent `.server/` state. Serving defaults to cloud emulation. `serve static` omits it. Existing Tor keys remain in the mounted onion directory. GUI/browser execution uses the host display when supplied, otherwise optional Xvfb; actual graphical sandbox support depends on the container host.

For a direct Docker build from a checkout, pass `--build-arg JAZU_INFRA_REVISION=$(git log -1 --format=%ct -- cloud)`. The public build action also removes private inputs before Docker receives its context. Docker is unavailable on the current development host, so the complete Linux image and ARM64 path still need acceptance on a Docker host.

Publishing tools are `src/action/operator/container/release.sh` and `publish_registry.ts`. The loopback Distribution registry stages verified immutable objects; the public destination is `repo.jasouza.com/jazu`, and public writes remain disabled. `layers.ts` preserves duplicate-asset links and reproducible timestamps. The optional legacy pull hostname is separate from the primary publishing address. The Compose example is [compose.yaml](../src/container/compose.yaml).
