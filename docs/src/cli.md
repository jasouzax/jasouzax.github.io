# JAZU command grammar

Run `npm ci` once in the checkout, then `npm run jazu help`, `node src/main.ts help` or the installed `jazu help`. Help and version work without a site in the working directory. `src/cli/registry.ts` owns action names, letters, modifiers, operand bounds, dependency names and environment-variable declarations. Help, parsing and shell completion read that table.

Word form takes one action and its sub-words: `jazu make watch`, `jazu test engine`, `jazu test components HASH`, `jazu node new home user@host exe`. Sub-word prefixes must be unique; `test c` is ambiguous between content and components.

Flag form composes actions: `jazu -mw -s :8080 -c -nra -g`, or `jazu --make-watch --serve :8080 --cloud --node-repo --node-api --gui`. Short and long flags can mix. A cluster contains one action letter followed by its own modifier letters; `-cp` is cloud plan, while `-p` is the global plan option. Consecutive serve options and node-role flags combine. New/go/disable/update node operations retain their order.

Operands follow a flag after a space or `=`. Value-taking serve modifiers accept paths or onion addresses, as in `--serve-cert=certificate.pem --serve-key key.pem`. A word cannot introduce a second action in flag form. `gui`/`-g`/`--gui` transfers the remaining arguments to Electron; a bare `--` also ends JAZU arguments. Invalid syntax is rejected with exit code 2 before any action runs, with a suggestion for unexpected flags or words.

Global options are `--plan`/`-p`, `--config`/`-fc`, `--env`/`-fe`, `--cli`, `--detach` and `--yes`. `--config.serve.port=9000` overrides a public setting; uppercase options override environment values for one invocation. Plans omit environment values and SSH operands. Legacy ranges, `test:content` and `deploy` are rejected. `build` means the native executable build; website generation is `make`.

Repository-only operators use `node src/tools/main.ts COMMAND`, including publish, pack, icon authoring and server diagnostics. Generate shell completion with `node src/tools/main.ts completion bash` (also zsh or fish).

`src/cli/parse.ts` produces an invocation without side effects. `src/cli/run.ts` dispatches actions through lazy imports. `src/tools/main.ts` keeps repository operator tools outside the public action vocabulary. Tests in `tests/src/cli/` cover normalization, validation, suggestions, completion and real bootstrap execution from an empty working directory.

Configuration discovery is independent per file: an explicit `-fc`/`--config` or `-fe`/`--env` file wins, then the working directory, then `~/.config/jazu`. Selecting a file does not relocate authored content. Dotted public overrides are parsed as JSON values when possible and otherwise remain strings; neither public nor private override values are written back. Help/version do not require site files. GUI-only runs do not read private files.

`src/cli/config.ts` filters each action’s environment using its registry declarations, with override values taking precedence over shell values, then file values. System process variables are preserved; unrelated provider/SSH credentials and inherited `NODE_OPTIONS` are excluded. Engine builds receive only the public config file and public override map. Repository-tool argument parsing lives in `src/tools/args.ts`.

`src/cli/schedule.ts` expands requests into an explicit process graph. `make watch` has a build task and a watch service; only supplied dependencies create edges. Tasks unlock dependents on completion, services on IPC readiness. Node changes retain per-node order and different nodes can start concurrently. Plans show this graph without starting processes or exposing private operands.

Workers in `src/cli/worker.ts` receive only public configuration and requests over IPC, with per-action environment filtering applied before spawn. Each process prefixes stdout/stderr. Task failure cancels only dependent work; Ctrl+C and GUI closure stop process trees. `--detach` releases ready services and puts their output under `.cache/processes/`. GUI launch receives the ready serve endpoint instead of starting a second server.

Public `servers` is a list of node descriptors (`id`, `roles`, optional per-node `serve` settings). Node ids are lowercase DNS labels, limited to 56 characters so the generated `{id}-server` label fits DNS limits. The retired `personal_server` key is rejected. `shared/nodes.ts` validates identities and serving options and derives role origins; existing single-origin deployment consumers select the first repo node. Multi-node union routing remains the Network component’s responsibility. The role vocabulary lives in `src/server/role.ts`; the command registry reads it without loading a server runtime.

Global serve defaults are `0.0.0.0:8080` with cloud emulation enabled. A configured v3 onion address adds a validated Onion-Location header to generated static-host headers.

`src/action/serve.ts` owns static and cloud serving. The default local workerd bundles the installed Worker, applies the D1 SQL migrations transactionally and persists D1, KV, R2 and Durable Object data under `.server/serve/cloud/`. Static assets use a separate loopback port to avoid recursive forwarding. Offline Google authentication and personal-server capabilities remain unfinished.

Supply both `--serve-cert` and `--serve-key` for TLS. Internal host-mode startup can request a generated certificate, persisted under `.server/serve/tls/`; the terminal prints its SHA-256 fingerprint. Scheduler readiness passes that public fingerprint to the GUI, which pins the exact local certificate and displays it. The TLS proxy preserves request bodies and WebSocket upgrades, forwards only to its fixed loopback backend, and authenticates HTTPS origin reconstruction with a per-run private token.

`serve tor ADDRESS.onion` starts the system `tor` binary (or `TOR_BIN`) with an isolated generated torrc. The working directory must already contain `ADDRESS.onion/hostname` and `hs_ed25519_secret_key`; private keys are neither copied nor logged. Onion folders are ignored. Tor forwards to the same local backend, including when LAN TLS is enabled. Actual Tor connectivity requires system Tor and matching service keys.

Owner setup is separate from public contact settings. A successful first cloud apply prints a random one-time code, deploys only its SHA-256 digest and appends that digest to private configuration. A signed-in Google account enters the code in Passkeys. D1 atomically records its immutable subject; the consumed claim survives account deletion. A private `GOOGLE_ADMIN_SUB` override takes precedence over the claim. Owner authority requires two registered passkeys and a verified session, including on existing realtime sockets and server/API routes. Privileged JWT discovery consults current D1 authority. Google sign-in alone cannot restore a lost owner passkey, and the owner cannot remove either of the last two keys.
