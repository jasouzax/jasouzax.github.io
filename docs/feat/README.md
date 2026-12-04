# Feature status

- [?] Files maps include editable root groups, decorations, opt-in file/folder previews and centered directory transitions; rectangles support dragged bounds/fill/borders, and connector edits merge redundant elbows. Generated `/net` roots are replaced by Computes selection and shared mounts.

- [?] Shared accessible dialogs, stable keyboard focus, readable window MIME labels and narrow-editor caret tracking; [complete page/dialog UI review](ui-review-2026-12-04.md).

- [?] Desktop headers use inverse colors and direct downloads; resource fields have floating labels/home mounts, and file-only windows provide device-folder picking into `/tmp`.

- [?] Desktop resize junctions retain fast drags; grouped media controls, inline compute/filesystem naming and mounts, desktop item drops, two-part menu skeletons and focused-window replacement are implemented.

- [?] Desktop breadcrumbs expose searchable tools and general file actions; account/Computes menu styling is consistent and the landscape menu has a draggable, keyboard-accessible width separator.

- [?] Account homes alias browser files or an explicitly selected Drive folder, with account-bound handles and terminal identity; [storage behavior](../src/desk.md).
- [?] Both themes honor live motion, color, contrast, transparency and forced-color preferences; [verification](themes.md).
- [/] Source manifests reuse XML trees/digests with Git revision invalidation and page-specific style/expertise dependencies; per-project repository snapshots and selective shared compilation remain open.

- [?] Custom API SSE/WebSocket streams, resume cursors, single-use tickets, pub/sub, OpenAPI/TypeScript clients and scoped log streams; [status and limits](custom-apis.md).
- [?] Owner Sessions controls deploy, roll back and stop Node API versions through an owner/CSRF-protected BFF.
- [/] Custom API live layer: MQTT 5 bridge is implemented; Durable Object transport, per-owner origins and multi-server registration remain development work.

The [implementation audit](implementation-audit.md) records validation evidence and remaining component gaps. `[?]` means implemented and awaiting human acceptance; `[/]` means incomplete; `[!]` is reserved for human-only blockers, as clarified in `COMPONENTS.md`. Historical `[x]` marks below are preserved.

- [?] Dependency bootstrap and self-contained extension packaging (`node src/main.ts inst`, `ext`).
- [?] Fixed desk layouts reuse existing windows and preserve navigation history.
- [/] Windows menu supports split hierarchy, hiding, comparison drops and persistent browser-local document groups; live-resource desktop snapshots remain open.
- [?] Map node placement persists per page/menu, with pointer and Shift+arrow movement.
- [?] Menu-specific grid workspaces: directory desktops with previews/resize, compute ports and compact configuration, real window/process flow ports, persisted decorations and elbow routing; Versions/People remain read-only. Shared overviews require a writable project/server filesystem.
- [?] Per-window volume supports mute, right-click/touch range, muted-playing badges and remote audio gain.
- [?] Fullscreen video overlays the window head and hides idle controls, preserving keyboard access.
- [?] RSS 2.0 and Atom feeds with per-language autodiscovery and private-page exclusion.
- [?] Short-lived refresh-bound JWT discovery with D1 checks for sensitive actions.
- [?] Optional passkeys protect owner login and account deletion, with recent Google sign-in required when no key is enrolled; see [passkeys](passkeys.md).
- [?] PWA offline snapshots exclude online-only workspaces and show a connection-required fallback; Chrome verifies both themes, private-route exclusion and offline navigation. Real-device push/install acceptance remains open.
- [?] Remote browser frames decoded after closure cannot revive a closed feed; all 13 server-desk Chrome regressions pass.
- [/] Versioned custom APIs: [Phases 1–4, MQTT and owner Sessions controls](custom-apis.md) are implemented; Durable Object transport, per-owner origins and multi-server registration remain open.
- [?] Named owner pipeline hooks queue exact Git tips through signed origin transport.
- [?] Print SCSS, fonts and assets compile behind print-only media.
- [?] Blog books print nested public chapters in authored order with contents and page numbers.
- [?] Nested blog scenes provide fixed reading windows, seekable Canvas previews and 1080p VP9/Opus WebM export with offline audio mixing; see [blog media](blog-media.md).
- [?] Public server SSR and Durable Object ESR render fresh/cached status into HTML and SPA payloads; see [server rendering](server-rendering.md).
- [?] Pipeline-authored menus/windows/action links extend project desks without exposing execution policy.
- [?] Notebook view/edit preserves nbformat-4 metadata, outputs and attachments; Markdown previews follow unsaved edits. Kernel execution remains unimplemented.
- [?] Research paper layout: opt-in project printing, ordered nested research, public/language isolation, paper sizes and page numbers.
- [/] Cloud preflight validates restored credentials and aggregates input problems; full Access/Tunnel/write-scope bootstrap is incomplete.
- [/] Independent Electron desktop: native VFS/editor save, clipboard, system volume and native-window adapters exist; projection, full capture and Wayland input remain open.

Every feature of JAZU, ordered roughly by dependency. This is the single place to see **what is done, what is ongoing and what is next**.

- `[x]` implemented and verified · `[ ]` not done · ~~struck~~ cancelled/superseded
- A parent is checked only when all of its children are checked.
- Each heading links to the feature page `docs/feat/{name}.md`, which has the full status list (with sub-tasks) and the technical contract.
- The features currently being worked on are listed in [../README.md](../README.md#features-in-development); when one is finished it is removed there and you come back here to pick the next unchecked item.
- This file is regenerated by hand from the feature pages: when you tick a box in a feature page, tick the same line here (top-level lines only are mirrored).


## Docker distribution

- [x] **[Docker](docker.md)** — image distribution and recovery
  - [x] Container entry selects prebuilt website, custom content or persistent personal-server mode; static assets stream with byte ranges (runtime contract tests).
  - [x] Publish and pull native ARM64 and AMD64 images through `registry.jasouza.com`.
  - [x] Verify custom content and both image architectures on the Raspberry Pi.
  - [x] Move the Pi listener to Docker, preserving the old checkout/service and documenting rollback.
  - [x] Verify Git/CI after cutover and a container restart.

## Server desk

- [ ] **[Server desk](server.md)** — `/server` and the Pi agent (replaces Browsite)
  - [ ] Wire protocol shared by agent, Durable Object and page
  - [ ] Pi agent: outbound link, filesystem, terminal, scripts, windows, APIs, fastfetch
  - [ ] Worker `Server_Hub` Durable Object, `/api/_/server/*` and the `/api/{endpoint}` gateway
  - [ ] MIME types `application/auto-javascript` and `application/auto-site`
  - [ ] `/server` page: public fastfetch window, offline state, owner mode (Pi filesystem, terminal, script view, site feed)
  - [ ] Verify on the real Pi, Worker and a phone

## Content

- [ ] **[Content](content.md)** — open items below
  - [x] Scan XML recursively anywhere below `content/` and parse multiple strict XML roots (1.0, 2.2)
  - [x] Wrap multi-root files in a synthetic `<jazu>` element; one file may hold several roots
  - [x] Read owner settings and the append-only icon registry from `config.json` (1.12)
  - [x] Keep English/Japanese page and blog roots together in one XML file per authored page/blog, retaining language routes and relative resources (1.11)
  - [x] Publish only XML-referenced media and window resources (1.14)
  - [x] Resolve relative resources from the declaring XML file and `/…` from the content root
  - [x] Preserve translations, SEO, SPA payloads and no-JavaScript HTML
  - [ ] Complete transitive Markdown/HTML resource discovery and collision-safe nested relative publication
  - [x] Retire legacy tags from shared schemas and SEO text (`landing`, `contact`, `error`, `resume`); contract tests reject them and page text uses `<hero>`/`<item>`.
  - [ ] Owner: restore the ignored `content/media/` archive and supply the missing Hypro image (see [placeholders](../README.md#placeholders-the-owner-must-replace))

## Engine

- [ ] **[Engine](engine.md)** — open items below
  - [?] `make` generates standalone authored sites without copying the JAZU checkout or dependencies.
  - [x] Incremental output hashing, generated assets and dependency graph
  - [x] Pin generated font timestamps so an unchanged pinned-date build writes zero files and skips every page
  - [x] No stale outputs or SPA payloads after deletes, renames and visibility changes
  - [x] Cache invalidation covers generator, body, resource, date and source changes
  - [x] Command surface: `build`, `check`, `serve`, `watch`, `clean`, `icons`, `graph`, `pack`, `deploy`, `node`
  - [/] Timestamp/manifest/`HEAD` incremental source parsing and repository revisions (2.3). Source parsing/digest reuse and Git invalidation are implemented; live per-project snapshots remain open.
  - [ ] Isolate filesystem/process IO behind runtime adapters (engine stays Node-only for now)

## Pages and heroes

- [x] **[Pages and heroes](pages.md)** — complete
  - [x] `<page>` defines one URL with language alternates (1.1)
  - [x] Migrate authored landing/contact sections to `<hero>`/`<item>` (1.2)
  - [x] Optional hero `tab` label overrides the header tab; visible owner name and published print name stay unchanged
  - [x] Landing tabs read Home / ホーム
  - [x] Desktop header tabs align right with flexible space after breadcrumbs
  - [x] Header separator sits between the head tabs and the account button, honouring right-to-left dropdown direction
  - [x] Regression tests cover shared-file language variants, rendered tab labels and header control order

## Projects, events, blogs

- [ ] **[Projects, events, blogs](objects.md)** — open items below
  - [x] Generate project, event and blog pages plus `/projects`, `/blogs` listings from roots (1.5–1.7)
  - [x] Exclude private projects and slides from generated public resources and pages
  - [x] Project `<research>` block renders an Overview menu (terminology … results)
  - [?] A project's named research print layout reveals authored public research, with matching-language isolation and nested points.
  - [x] Slides act as skill variations inside one carousel position; the footer switches skill in place
  - [/] Public Version history loads lazily with merge groups, branch/tag selection and a fixed graph; Files, historical file browsing, private Work history and older-history pagination remain open (1.5).
  - [ ] Contributor-only Agent menu (1.5)
  - [ ] Repository change scanning (`repo` attribute) applied at build time
  - [ ] `/srv/events/{id}` and `/srv/repo/{id}` mounted in the browser filesystem (see [filesystem](filesystem.md))

## Expertise

- [ ] **[Expertise](expertise.md)** — open items below
  - [x] Derive expertise entries from every event, project and slide; keep the declared skill/stack vocabulary (1.3)
  - [x] Select per-skill project slides and fall back to the featured (or first public) slide
  - [x] Compute timeline geometry, lanes and slideshow order at build time per scenario
  - [ ] Finish skill-specific slideshow behaviour

## Themes, fonts, skeleton

- [ ] **[Themes, fonts, skeleton](themes.md)** — open items below
  - [x] Compile theme SCSS/XML into scoped, hashed, lazily loaded CSS (2.5)
  - [x] Inline shared geometry and mode-aware shimmer; load named themes without blocking first paint, with readable no-JavaScript and failure fallbacks (1.9)
  - [x] Diagonal SPA wipes through skeletons, preserve the signature node, isolate named skins with rollback on a failed theme change
  - [x] Default and Memory themes exist
  - [x] Port monochrome/COLRv0 fonts to TypeScript with native Node compression (2.6)
  - [x] Remove obsolete Python icon assembly scripts; keep all authored outlines in theme XML
  - [x] ~~Retain the Python font compiler~~ superseded by the Node-only requirement
  - [ ] Replace the legacy theme background trees/renderers with the shared fixed canvas/slots contract (2.4.2)
  - [ ] COLRv1 gradients, OpenType-SVG/bitmap glyphs and contextual alternates (`calt`) — unimplemented, outside finalization
  - [ ] Further themes: Frutiger Aero, Punk, later vaporwave, inkblot, art nouveau

## Plugins and WASM

- [ ] **[Plugins and WASM](plugins.md)** — open items below
  - [x] Validate plugin declarations and require SHA-256 for WASM (1.10)
  - [x] Ordered `<case>` matching with built-in hosts: text, hex, folder, media, shell, markdown, default
  - [x] Optional case/plugin scripts bundled with esbuild and loaded only for selected cases
  - [ ] Publish script/WASM manifests and verify bytes before execution
  - [ ] Move built-in viewers, converters and processes to declared plugins
  - [ ] Implement the full trigger/flow/WASM pipeline (convert/compare/mirror flows, conversion graph search) (3.5.3)

## Print modes

- [ ] **[Print modes](print.md)** — open items below
  - [x] Select the `<print>` root by page language: exact, prefix wildcard, then `*` (1.13)
  - [x] Use only published hero data for personal print details
  - [x] Preserve the `beforeprint` date/age refresh (3.10)
  - [ ] Arbitrary print layouts, fonts and the quotation runtime

## Site generation and client shell

- [ ] **[Site generation and client shell](web.md)** — open items below
  - [x] TSX page generators with a custom JSX factory returning virtual nodes (`shared/vnode/vnode.tsx`)
  - [x] `to_html` (build) and `to_dom` (browser) renderers with regression tests
  - [x] SEO: meta, Open Graph, JSON-LD, sitemap, robots, manifest, llms.txt, security.txt, `_headers`, `_redirects`, generated icons and cover images (2.7)
  - [x] SPA navigation, search, theme switching, preferences and header menus (3.1–3.4)
  - [x] Inline CSS has a generated CSP hash
  - [ ] Replace the remaining string renderers with shared safe vnode primitives (2.4). Browser code still assigns `innerHTML` in `pager.ts`, `search.ts`, `desk.ts`, `desk_markdown.ts`
  - [ ] Capability-tier report for every shipped CSS/JS feature (`check --report tiers`)

## Desk runtime

- [ ] **[Desk runtime](desk.md)** — open items below
  - [x] Preserve static menu entries/windows and pre-render Markdown and code (1.4)
  - [x] Render menu foot actions and static map fallback links
  - [x] Preserve desk windows, layout, resizing, syntax colouring, processes and the visitor OPFS home (3.5, 3.7)
  - [x] Replace the JavaScript shell with compiled BusyBox ash and applets: Worker processes, shared byte filesystem calls, inherited descriptors, pipes, fork/exec/wait and local xterm.js (build recipes: `src/desk/README.md`)
  - [x] Keep uploads strictly in memory (`/tmp`); remove inherited OPFS `/tmp` behaviour
  - [?] Map/window toggling, pan and zoom (1.4.3, 3.6); desktop/portrait Chrome and model/render contracts pass.
  - [?] Offer a destination picker on Save for new/read-only windows; Chrome verifies durable bytes, cancellation, overwrite and subsequent saves.
  - [x] Empty split children, shared live editors/HTML preview, independent text comparisons and image-to-PDF WASM conversion with a local PDF viewer
  - [ ] Complete the plugin flow graph, MIME conversions, map resources and hidden processes (3.5–3.6)
  - [ ] Bundle further programs (htop/fastfetch/tcc artifacts exist; ffmpeg and ImageMagick are not bundled)
  - [ ] Shell session restoration and persistent Unix permission metadata
  - [ ] Real `/proc` CPU/memory accounting (currently placeholders)

## Virtual filesystem and accounts

- [ ] **[Virtual filesystem and accounts](filesystem.md)** — open items below
  - [x] `/home/user` backed by the visitor's browser (OPFS) or a connected local folder (File System Access API)
  - [x] `/tmp` in memory only
  - [x] `/bin`, `/proc`, `/dev` provided by the kernel
  - [ ] Mount public `/srv` resources consistently in the browser VFS and desk window loading (3.7)
  - [/] Google Drive visitor storage and account homes use in-memory tokens; automatic conflict-copy reconciliation remains open (3.8).

## Cloud (Pages, Worker, API)

- [ ] **[Cloud (Pages, Worker, API)](cloud.md)** — open items below
  - [x] Terraform infrastructure (Pages, Worker, R2, KV, D1, routes) replacing Wrangler provisioning, plus dry-run staging (4.1–4.2)
  - [x] Central routing: project redirects, registry subdomains, assets, API, work shell and Pages fallback
  - [x] Public health API; unimplemented private resources fail closed (4.3)
  - [x] Large media split to R2 with range support; small hashed media stays on Pages
  - [x] D1 schema/migration and local R2/KV binding configuration
  - [ ] Headers/CSP, attachment policy and deployment security regression tests (4.7)
  - [ ] Email Routing, analytics, Search Console, monthly rebuild and owner-controlled delivery (4.9)
  - [ ] Remote Terraform state backend for multi-machine deploys

## Personal server

- [ ] **[Personal server](personal_server.md)** — open items below
  - [x] Provider-independent per-project `repo` synchronization and XML `<pipeline>` commands, isolated branches/state, loop prevention and CI-gated export (real Git integration tests)
  - [x] Fresh-process catalogs and exact-commit engine workers; idle listener restart on runtime updates (four real Git/process regressions, including service exit 75)
  - [x] Project-independent branch pipelines for staging, one shared deployment checkout, separate sync/publication state and primary mirror protection (real Git/process and publication tests)
  - [x] Standalone staging Terraform automation for Pages/R2, DNS/domain, Worker routing and existing secret bindings (provider validation and mocked resource tests)
  - [x] XML-configured public Git provider reads with signed Pi Smart HTTP fallback, pinned discovery redirects and credential isolation (real Git clone/fetch regressions)
  - [ ] Provision and verify `staging.jasouza.com` after merging to master ([setup](../infra-staging.md))
  - [x] Generic project CI/build/deploy pipelines declared in XML; undeclared repositories remain archived
  - [x] Activate and verify XML project pipelines/repository sync on the production Pi after review and commit (2026-11-12, `8d39520`; 157 tests passed, upstream synchronized, Pages/R2 deployed; job `1794453724599_16490bb4`)
  - [x] HMAC origin verification, replay bounds and Access service-token forwarding (4.8)
  - [x] Explicitly allow-listed public Git refs/tree/blob/log read adapters
  - [x] Loopback-only listener; unsigned requests (including `/health`) return `401`
  - [x] Owner: provision Cloudflare Access/Tunnel and operate the node
  - [x] Native Git push transport with per-user tokens, roles and archived projects (local end-to-end test)
  - [x] Static git mirror for extensionless and `.git` clones on Pages/R2 (production clone verified)
  - [x] Verified authenticated push and public clone on the real Worker/Tunnel/Access/Pages/R2
  - [ ] Test pushes approaching the Cloudflare plan request-size limit
  - [ ] Dashboard snapshots (`GET /dashboards/{client}/{name}`)
  - [x] CI/CD pipeline for `jazu` (tests gate build; deploy only if output changed; fake-step tests)
  - [x] Real run of types/tests/check/build/R2/wrangler on the Pi (136 tests passed)
  - [ ] AI agents with repository access
  - [x] Contributor tokens and private-repository clone via the node (tested)
  - [ ] SSH access to the repository hub

## Work portal

- [ ] **[Work portal](work.md)** — open items below
  - [x] Static `/work` shell served with `no-referrer`/`no-store`
  - [x] Direct encrypted guest/client chat, browser/Drive keys, owner Clients/Guests panel, idempotent sends, cursor catch-up and `message/cpim` / `im:` windows
  - [x] Client-only encrypted `unstored_keys` fallback, cross-device Google recovery and verified Drive handoff with backup deletion (no key rotation)
  - [x] Hibernating WebSockets, multi-device presence, bounded guest connections, site-wide notifications and durable delivery/reconnect recovery
  - [x] Google OIDC code flow, verified identities, pinned admin subject, hashed HttpOnly sessions, CSRF, sign-out and guest-to-Google linking
  - [x] Signed-in sign-out/account deletion controls, confirmation, all-device revocation and atomic profile deletion with closed/anonymized client links
  - [x] D1 schema and migration for clients, sessions, messages, files, receipts, pins, dashboards, desk state and audit; tests enforce idempotency and cross-tenant pin constraints
  - [x] Unfinished work APIs return `501` and accept no client data
  - [ ] Extend guest/Google authorization to remaining workspace APIs and add owner audit (4.5)
  - [ ] Remaining chat features: soft deletion, file upload policy, owner audit and mail debounce (4.6)
  - [ ] Per-client durable chat and database API adapters
  - [ ] Browser-closed Web Push with on-device decrypted previews: implemented, tests and real-device checks pending (see `pwa.md`)
  - [ ] Additional user-to-user messaging channels
  - [ ] Work client: sessions, messages, pins, receipts, dashboards and state versioning (3.9)

## Desktop environment

- [ ] **[Desktop environment](desk_env.md)** — real-browser verification open
  - [x] Native messaging host with real pty shells, installer, strict protocol (tests)
  - [x] Page ↔ extension ↔ host chain with origin allow-list, simulated-browser test
  - [x] `host:` terminal windows and device-shell preference in "Open terminal"
  - [x] Threat model: why the desktop stays on `localhost`, never on a public domain
  - [ ] Verify in a real Chromium and an `xinit` kiosk session on the target machine
  - [ ] Reattach to shells after a page reload

## Migration

- [ ] **[Migration](migration.md)** — open items below
  - [x] Keep all work on `migration/gen-11-to-gen12`; preserve gen-11 as an ignored reference
  - [x] Copy engine, content, themes and helpers without `.env`, Git history, caches or dependencies
  - [x] Move CLI to `src/main.ts`, generators to `src/web`, browser runtime to `src/web/client`, local server to `src/node`
  - [x] Rename internal events, modules, CLI and browser storage identifiers to `jazu`
  - [x] Reproducible npm install, type checking and root build commands
  - [x] Conventional Commits for each validated state
  - [ ] Owner: analyse and monitor the migration, then merge to master manually

## Component number index

Component ids (`1.4`, `3.5.4`, …) from the original architecture document are kept as stable references. Where each one now lives:

| Ids | Topic | Page |
|---|---|---|
| 0, 1.0, 1.11, 1.12, 1.14 | Conventions, content directory, languages, config, resources | [content](content.md) |
| 1.1, 1.2 | `<page>`, `<hero>` | [pages](pages.md) |
| 1.3 | `<expertise>` | [expertise](expertise.md) |
| 1.5, 1.6, 1.7 | `<project>`, `<event>`, `<blog>` | [objects](objects.md) |
| 1.4, 3.5, 3.6 | `<desk>`, `<menu>`, `<window>`, `<map>`, desk runtime | [desk](desk.md) |
| 1.9, 2.4.2, 2.5, 2.6, 3.4 | Themes, slots/canvas, SCSS compiler, fonts, theme switcher | [themes](themes.md) |
| 1.10, 2.10, 3.5.4 | `<plugin>`, WASM toolchain | [plugins](plugins.md) |
| 1.13, 3.10 | `<print>` | [print](print.md) |
| 2.1–2.3 | CLI, content model, incremental regeneration | [engine](engine.md) |
| 2.4, 2.7–2.9, 3.1–3.3 | Generators, SEO, web-app methods, output, boot/SPA/search | [web](web.md) |
| 3.7, 3.8 | Virtual filesystem, accounts | [filesystem](filesystem.md) |
| 1.8, 3.9, 4.5, 4.6 | Work portal, auth, chat | [work](work.md) |
| 4.1–4.4, 4.7, 4.9 | Cloud | [cloud](cloud.md) |
| 4.8 | Personal server | [personal_server](personal_server.md) |
| 5 | Codebase layout | [../src/README.md](../src/README.md) |
| 6, 7 | Changes from gen 11, migration decisions | [migration](migration.md) |
