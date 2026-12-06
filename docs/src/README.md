# Developer guide

The executable, static site engine, browser workspace and cloud share contracts under `shared/`. Content authors use [the content guide](../content/README.md); executable behavior is described by [the command grammar](cli.md) and `COMPONENTS.md`.

| Area | Source | Guide |
|---|---|---|
| Entry, command registry, parser, config and process scheduler | `src/main.ts`, `src/cli/` | [CLI](cli.md) |
| Actions and native/container/extension builds | `src/action/` | [CLI and packaging](cli.md) |
| Site model, rendering, assets and incremental output | `engine/` | [Engine](engine.md), [web](web.md) |
| Browser workspace, VFS, workers and programs | `desk/` | [Desk](desk.md), [client](client.md) |
| Native desktop | `src/gui/` | [GUI](gui.md) |
| Node roles, transport, API processes and pipelines | `src/server/` | [Server](server.md), [pipeline/Git](../arch/nodes.md) |
| Worker APIs, auth, hubs and routing | `cloud/` | [Work/auth](../feat/work.md), [infrastructure](../arch/cloudflare.md) |
| Shared content, protocol, crypto and native host contracts | `shared/` | [Helpers](helper.md), [custom APIs](custom-apis.md) |
| Operator-only utilities and container publishing | `src/action/` | [CLI](cli.md), [container](../feat/docker.md) |

The root package installs executable dependencies once with `npm ci`. `npm run types` checks TypeScript, `npm test` runs unit/contract tests, and the optional browser/native acceptance scripts are documented beside their code areas. Tests mirror source under `tests/`; GUI and server source use the same package and cannot import one another.

A site owns its working-directory `content/`, `config.json` and private `.env`. `make` uses installed engine source to generate `dist/`, even when the site has no checkout or dependencies. `serve` runs static-only or persistent local cloud hosting. The compiled application contains runtime code and program artifacts; authored content, configuration and secrets are supplied separately.

Build-time code imports `shared/`; browser, cloud and extension roots import only themselves and shared contracts. Actions load GUI/server runtimes lazily. The registry owns public vocabulary, modifier letters, process dependencies and secret declarations. Public overrides remain in memory; owner identity has a separate explicit CLI reset path.

New UI text belongs in every configured language and in the relevant serialized text-key list. New content vocabulary belongs in `shared/content/tags/`; markup belongs in the matching `engine/tags/` component. Paths, temporary component notes and acceptance states follow `COMPONENTS.md`.

[Action steps](step.md) documents the shared watch and validation-report orchestration. For deployment topology and installation architecture see [Architecture](../arch/README.md). All developer commands start at `node src/main.ts help`.
