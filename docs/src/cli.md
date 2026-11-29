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
