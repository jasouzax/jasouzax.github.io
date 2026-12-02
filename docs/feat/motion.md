# Motion audit and browser measurements

Run `node --import tsx src/tools/main.ts check --strict --report motion` to inspect the freshly compiled skeleton and every theme. The report lists declarations, rather than estimating animation frequency or assuming that a property guarantees GPU promotion. Files, selectors and keyframe names identify each finding.

The authored styles contain 234 transform/opacity/individual-transform declarations, 162 discrete state or timing declarations, and 11 reviewed reveal declarations. No continuous layout property or unresolved dynamic transition remains. Colors, shadows, sizes, positions and text metrics change at state boundaries; movement and fades interpolate transforms or opacity. The caret paints a narrow stripe in a full-width layer and translates that layer, rather than animating `left`. Header glass animates opacity directly.

Two reveal effects retain other properties:

- The stepped typewriter uses nine `clip-path` declarations across its three text lengths. Clipping reveals stationary glyphs without scaling or sliding the text, and works over transparent, theme-specific backgrounds without adding covering DOM.
- The diagonal SPA snapshot wipe uses two `mask-position` declarations. The matching JavaScript loading/navigation masks are bounded transitions, rather than continuous scene motion. Masks preserve the shared signature, tray and background while revealing the incoming page. Reduced-motion and pause preferences bypass these transitions.

`tests/engine/check/motion_site.test.ts` compiles every authored theme and rejects new layout, unresolved or unreviewed paint declarations. Timing metadata and zero-duration reduced-motion rules are counted separately from continuous animation.

## Reproducing the browser profile

After `npm run build`, run `npx playwright test --config tests/motion_browser.config.ts`. It saves `.cache/motion-browser-windows.json`. The portable `tests/motion/linux.ts` entry runs the same measurements in an explicitly disposable Linux container with Electron/Xvfb, without host mounts, credentials or a node agent.

The profiler retains the published DOM and compiled theme CSS. It captures actual authored hover keyframes, then replays them in alternating one-second loops so a 400 ms trace can measure steady motion. Memory controls with immediate state changes remain static. Each theme is measured in light/dark modes at 1440 and 390 pixels. A separate width-animation control must produce repeated layout, preventing an inactive counter from passing the checks.

Chrome's Performance counters and timeline events record layout and paint. Paint events on several nodes within four milliseconds are grouped into one burst; the check allows at most one layout and two boundary-level paint bursts in the measured interval. Each moving replay must also advance its native animation clock by at least 100 ms, so a pending or frozen effect cannot pass on low counters. LayerTree reasons are recorded when available. The Windows x64 Chromium 156 run measured zero layouts and zero or one paint burst per case; its width control produced 29 layouts. Default's replay clocks advanced 416–433 ms in the measured intervals; Memory's immediate controls stayed static.

These are isolated CSS measurements with fallback fonts. Other CSS motion and media are frozen; application scripts, shader scenes and network traffic are excluded. The narrow viewport is emulation, not a physical phone. They do not measure total page FPS, native GPU power use or the artistic background renderers. Physical GPU and phone acceptance remain part of owner review.

The ARM64 run on the personal server used the packaged Electron Chromium 156 runtime in a disposable, one-CPU, 1 GiB container with Xvfb and software rendering. All eight cases measured zero layouts and zero paint bursts; the width control produced 29 layouts. Default's replay clocks advanced 483–517 ms across the measurement calls. The process exited successfully and its container was removed. No staging storage or host filesystem was mounted into the proof.

The rendering distinction follows [Chrome's animation guidance](https://web.dev/articles/animations-guide). Measurement APIs are documented in the [Performance](https://chromedevtools.github.io/devtools-protocol/tot/Performance/) and [LayerTree](https://chromedevtools.github.io/devtools-protocol/tot/LayerTree/) protocols.
