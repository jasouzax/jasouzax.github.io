# Action steps

`src/step` contains reusable orchestration used by CLI actions. It has no standalone command entry point.

- `watch.ts`: `make watch` watches authored content and configuration with native filesystem events, rebuilds affected output and removes obsolete generated files. It runs an initial build unless the scheduler already completed it.
- `report.ts`: `test check --report tiers` and `test check --report motion` write the corresponding content-validation reports. It consumes the build's reported files and does not run a separate build.

Keep action dispatch in `src/action` and argument parsing, scheduling and process ownership in `src/cli`. Use `node src/main.ts help` to discover commands.
