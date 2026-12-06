# `<theme>`, `<font>`, `<palette>`, `<sym>`, `<layer>`, `<style>`

A theme is CSS, generated fonts and an optional script that change the whole look **without changing any DOM**. Back to [content guide](README.md).

## Rules of the game

- A theme may only style the **fixed DOM**, the **empty slots** (`background_entity_00…`, `foreground_entity_00…`; count from `config.json.slots`) and the **shared canvas**. It never creates DOM.
- Every theme provides light and dark modes (`mode_light`, `mode_dark`, `mode_auto` mixins; `data-mode` attribute).
- Switching themes swaps CSS, fonts and script only, so the transition can animate continuously.
- Rules are scoped under `:root:where([data-theme="name"])` (low specificity). At-rules (`@font-face`, `@keyframes`) are lifted out of the scope. Use `scope="global"` on a `<style>` to opt out.
- Use original assets only.

## `<theme>`

| Attribute | Meaning |
|---|---|
| `name` | Theme id. **Empty or missing = the unnamed skeleton theme** (below) |
| `label` | Name shown in the theme switcher (defaults to `name`) |
| `icon` | Icon in the switcher |
| `color` | Browser-chrome colour; a `light/dark` pair is allowed (`#eaf6fb/#05121b`) |
| `js` | Module path; exports `mount(root, options)` returning `fade_in`, `fade_out`, `pause`, `resume`, `dispose`. Draws on the shared canvas; never creates DOM |
| `background` | Selects the decorative background markup: `default` uses `engine/tags/theme/background_default.tsx`, **any other value uses `background_memory.tsx`** (hard-coded in `background_html()` in `engine/tags/page.tsx`; a genuinely new background needs a small code change) |
| `preload` | Font family to preload |

Children: `<font>`, `<style>`.

### The unnamed theme (skeleton)

`content/themes/layout.xml` is `<theme>` **without a name**. It is not selectable: its CSS is written **inline into every page**. It paints the light/dark skeleton loading animation over real content, and its `scope="layout"` style supplies shared geometry (extracted from the legacy Sass) that named skins inherit through the low-priority `layout` CSS layer. Keep it tiny: it is in every HTML file. Without JavaScript the real stylesheet is linked normally.

### `<style>`

| Attribute | Meaning |
|---|---|
| `src` | SCSS/CSS file (relative to the XML), or write CSS/SCSS in CDATA |
| `media` | Media query for the output |
| `scope` | `global` (unscoped) or `layout` (geometry source for the unnamed theme) |

SCSS can `@use "jazu:api"` — a virtual module with palette variables, the mode mixins and the generated expertise state data.

### `<font>`

Generated at build time to WOFF2/WOFF/COLRv0.

| Attribute | Meaning |
|---|---|
| `name` | **Required.** Font family |
| `size` | Cell as `WxH` (`60x100`); `units_per_em` is the cell height |
| `role` | `display`, `body`, `mono`, `icon` |
| `author`, `src`, `weight` | Metadata, external source, weight |

Children: `<palette>`, `<sym>`.

- `<palette mode="light|dark" colors="#hex, #hex…">` — both attributes required. Palette 0 = light, 1 = dark.
- `<sym char="…" path="…">` — **`char` required**: a registered `[token]` for icons (resolved through `config.json.icons`), one literal character, or a 4–6 digit hex codepoint. Prefer tokens for PUA glyphs so codepoint changes do not require editing theme XML. `path` is SVG path data (y flipped, no auto-scaling); `img` is a bitmap glyph; `width` overrides the advance; `name` is optional and unnecessary when `char` names a token; `variant` for alternates (repeat `char` with different `variant`). Multi-character strings are rejected so no accidental ligatures occur. Duplicate codepoints are errors.
- `<layer path="…" color="palette-index | #rrggbb" paint="…">` (child of `<sym>`; `path` required) — one colour layer of a multi-colour glyph.

For example, write `<sym char="[home]" width="120" path="…"/>` instead of repeating the numeric codepoint and `name="home"`. Tokens sharing a codepoint are aliases: define that glyph once using one token, and all aliases resolve to it.

Every icon registered in `config.json.icons` must exist in the default theme's icon font; other themes fall back to it through font fallback. `check` verifies glyph coverage.

### Memory theme: Windows XP icons and cursors

- **Icon glyphs.** `memory.xml` defines every icon codepoint from the bitmaps in `content/themes/memory/winxp/icons`. Object icons are COLRv0 glyphs with one `<layer color="#rrggbb">` per colour, drawn as pixel rectangles on an 80x80 grid inside the 120-wide cell (16px frames where they exist, otherwise 32px; alpha below 50% is transparent; each rectangle overlaps its neighbour by one unit to hide sub-pixel seams). Control glyphs (close, chevrons, arrows, plus, minimize, fullscreen, menu, check, grip, pause, mute, move*, filter, refresh, download, upload, expand, collapse) are plain `path` outlines drawn as XP-style pixel art so the CSS colour still tints them. The codepoints are identical to the Default theme's.
- **Token to icon mapping** (shell32 unless noted, number is the icon index): home 259, expertise 137, featured 173, contact HMMAPI 1, search 23, external 290, copy 133, clock 276, folder 4, folder_open 5, file 1, code 153, markdown 2, image 226, video moviemk 128, audio_file 225, file_video 224, view 281, edit 35, disk 9, save 303, lang 15, globe 14, web IEXPLORE 32542, google IEXPLORE 32548, file_web IEXPLORE 32529, account msmsgs 205, theme 270, star 44, bookmark 322, window 3, window_new 25, auto 274, sun hand-drawn, moon 26, audio 277, page 176, github 257, location 193, briefcase 210, desk 16, work 36, project 34, blog 223, delete 191, cut 145, paste 146, file_new 319, folder_new 258, rename 147, file_pdf 155, file_archive 21, file_table 182, file_binary 177, file_script 151, file_json 154, file_style 156, split 185, privacy 48, cloud 273, ai 282, iot 310, systems 10, electronics 13, embedded 307.
- **Changing an icon.** Regenerate that `<sym>` from the `.ico` (pick the frame, drop alpha < 128, merge same-colour horizontal runs and then identical vertical runs, paint the largest colour area first) and replace its line; keep the codepoint.
- **Cursors.** `content/themes/memory/cursors.scss` (last `<style>` in `memory.xml`) maps each cursor role to a `--m-cur-*` property using `winxp/cursor/*.png` at 2x image density (half-size rendering, with hotspots scaled down to match) with the native keyword as fallback. Busy and progress cursors animate by switching the `cursor` image in `@keyframes` with the frames from `winxp/anicursor` (disabled under `prefers-reduced-motion`). Cursors that depend on the black-and-white inverted bitmaps (`beam_m`, `cross_m`) are blank, so the `_rl` variants are used instead.

### Original XP toolbar artwork

The XP-style toolbar pack in `content/themes/memory/winxp/toolbar/` comes from **AllNight's May 23, 2017 post** in the Classic Shell forum: [source discussion](https://www.classicshell.net/forum/viewtopic.php?f=8&t=5070), [direct attachment, ID 4644](https://www.classicshell.net/forum/download/file.php?id=4644). The attachment is named `WinXP_Explorer_Toolbar_Icons.zip`. The author describes these as close **fan recreations**, not original Microsoft resource extractions. Preserve that distinction when adding assets.

The original 46 ICO files and the upstream README are retained. Regular icons are 25×25 and `_small` icons are 16×16. Corresponding RGBA PNGs preserve native dimensions and pixels. `provenance.json` records the source URLs, author, date, archive checksum, Pillow version and per-file checksums. No additional license grant is asserted beyond the supplied upstream material.

To reproduce the import from the repository root, use Python with **Pillow 12.2.0**, then run `node src/main.ts build toolbar`. The importer verifies archive SHA-256 **`54e03eb9d10f2cf82a59e828503c4a3c902b07c72a3c329bb793c3045380432c`** before writing files. Conversion is `Image.open(ICO).convert("RGBA").save(PNG, optimize=False, compress_level=9)`; no resizing, interpolation or palette substitution is performed. An upstream checksum change stops the import for manual inspection.

The additional `shdocvw.dll_*.png` files under `winxp/icons/` were supplied by the project owner as DLL exports; their original VM build and conversion command were not recorded. The separately supplied `iexplore.exe_I*.ico` and `hmmapi.dll_I*.ico` collection retains its accompanying `icons/readme.txt`, which identifies [Animelove_1105's Internet Explorer 11 set](https://www.rw-designer.com/icon-set/ie11). Those assets must not be represented as original XP toolbar artwork. Temporary DLL working copies under `memory/.tmp/` are not vendored.

Memory's `explorer.scss` binds native 16px `Back_small`, `Forward_small`, `Refresh_small` and `Full_Screen_small` PNGs to the window controls, and `Copy_small`, `Cut_small`, `Paste_small` and `Delete_small` to the sidebar clipboard controls. Download uses the owner's 16px `shdocvw.dll_14_113.ico.png` export (downward arrow into a drive). The original accessible buttons and labels remain in place. Disabled navigation images are desaturated; paths are rewritten to content-hashed assets by the theme compiler. The IE11 collection is retained as reference and is not used for these XP controls.

Memory uses Tahoma for functional surfaces, white document panes, Luna-style map controls and a framed Contact dialog targeting the current `#contact.landing` markup. Its phone header reserves both control rows, and taskbar captions stay on one horizontal row. Desktop/document surfaces suppress the decorative scanline overlay. `tests/memory_chrome.spec.ts` covers light/dark Explorer layouts, small-screen header/body separation, taskbar caption bounds, Contact paint, native toolbar asset loading and forced-color fallbacks.

For original XP resource extractions instead of the recreation pack, use the VM procedure below. The move menu uses a toolbar grip and needs no extra image.

To supply the original artwork from the XP VM:

1. Copy `%SystemRoot%\System32\browseui.dll`, `shell32.dll`, and `shdocvw.dll` to a working folder. Open the copies with a resource viewer such as [Resource Hacker](https://www.angusj.com/resourcehacker/index.php), which supports viewing and exporting image resources. Do not modify the installed system DLLs.
2. Browse **Bitmap** resources for the Explorer/Internet Explorer toolbar strips. Export the strips containing **Back**, **Forward**, and **Refresh**, including normal, hot, and disabled variants where available. Identify them by the image preview rather than assuming a resource ID across XP editions.
3. For **Download**, export the original downward-arrow/download or Save-target artwork you want to use from the VM's browser resources. If it is a grouped icon, export the complete `.ico` with its native sizes.
4. Put the exported `.bmp`/`.ico` files in `content/themes/memory/winxp/toolbar/`. Keep native pixels and transparency/color-key backgrounds; do not resize or JPEG-compress them. Whole strips are sufficient: they can be cut into correctly aligned states during integration.

The repository uses **`content/themes/` (plural)**. Suggested descriptive names are `explorer-navigation-normal.bmp`, `explorer-navigation-hot.bmp`, `explorer-navigation-disabled.bmp`, `explorer-refresh.bmp`, and `download.ico`.

## Existing themes

| Theme | Notes |
|---|---|
| `default` | Sci-fi, clean, vectorised, dithering, contour map, globe, glass. SCSS in `content/themes/default/`; background `contour.js` |
| `memory` | Weirdcore/dreamcore, nostalgic OS look, ransom-note text. Supplies its own skin without importing Default |
| `fresh` | Frutiger Aero / Windows 7 inspired glass, smooth vector icons, system typography and layered aqua landscape assets. Lightweight scroll and bubble animation |
| *(planned)* | Punk; later vaporwave, inkblot, art nouveau |

Role-label behaviour shared between themes lives in `content/themes/init/roles.scss`; slide skill colouring in `slide_skills.scss`.

## Related

[Contract and status](../feat/themes.md) · [compiler internals](../src/helper.md#themes-and-fonts)

## Icon registry alignment

Tokens retain their existing names. `engine/style/icons.ts` owns the canonical token map from the pinned Material Design subset in `engine/style/icons/material.json`; `config.json.icons` is the public projection. The subset records the upstream revision and SVG paths, with its license beside it. Both authored theme fonts contain the same glyph codepoints. A new glyph requires updating the subset, public projection and both fonts together; arbitrary sequential private-use assignments are rejected. Supplementary-plane icons must round-trip through JSON as complete surrogate pairs.

The fixed shared canvas/empty-slot renderer is still absent. The current background adapters remain until that capability is implemented; their relocation does not constitute completion of the canvas contract.

### Fresh: smooth Aero glass

`content/themes/fresh/fresh.xml` supplies vector-only icon outlines from the project's Default icon vocabulary. Functional body text uses Segoe UI with system fallbacks; the hero uses `FreshDisplay`, generated from the project's existing Latin letterforms, for geometric headings, with system monospace text for supporting copy and labels; the icon font contains no bitmap lettering or Memory resources. The owner-supplied transparent PNGs in `fresh/assets/` form a layered landscape: sky gradients, water, a distant city, clouds, a globe, bubbles and light ribbons. The ten existing background slots carry independent scenery layers; the theme compiler rewrites each URL to a content-hashed asset. `fresh-bg.svg` is retained as the earlier vector artwork.

`fresh.scss` paints the fixed DOM with light/dark aqua glass panels, beveled blue controls, floating portfolio navigation, a bottom workspace taskbar, a smooth workspace orb and solid reading panes. The homepage puts white display text directly over the landscape, with a separate glass contact card; the timeline and projects sit in separate translucent frames. Folder and terminal views let the landscape show through. The shared preference mixin handles reduced motion/transparency, contrast and Windows High Contrast. On phones tabs scroll within their own space beside the tray. Keep header blur on its pseudo-element: a backdrop-filter on the header itself would make fixed taskbar descendants anchor to the header.

Verification: `tests/fresh_theme.spec.ts` checks phone/desktop geometry, document contrast, layered PNG artwork loading, live theme changes, local file editing and forced colors. `tests/media_preferences.spec.ts` includes Fresh in the live preference/restoration matrix.

Fresh scenery uses a shared `--fresh-water` horizon for the clouds, city, reflection and ocean. The city crops its transparent source padding (visible bounds y=111�585), the reflection flips the same crop and fades into the water, and clouds retain their native 1448:1086 ratio. `fresh.js` mounts on the existing background layer, moves the skyline and reflection together on scroll, raises the globe, and loops three drifting bubbles outside viewport bounds. Independent CSS opacity cycles add shine. The renderer cleans up on theme changes, pauses while hidden, and respects live reduced-motion and forced-color settings.

Fresh uses a smaller repeating `wave_0` ribbon, moving left at 0.36 pixels per scrolled pixel (the skyline uses 0.24). `wave_1` shares the globe's responsive size, center and vertical scroll offset. Clouds and skyline receive distance blur; the ocean blends a masked blurred copy at the horizon into sharp near water. Foreground globe, ribbons and bubbles stay sharp, with only the smallest, farthest bubble slightly softened.

The Fresh homepage composition places a smaller skyline behind a brighter, calm water surface, with a larger cropped foreground globe. Hero text sits higher, contact rows use etched dividers, and the desktop navigation reads as one continuous glass bar. Existing scroll motion, tileable ribbon and reduced-motion behavior remain in place.

Fresh uses normal page scrolling rather than mandatory section snapping. Desktop timeline height subtracts the active header and taskbar; the hero compacts its spacing below 800px viewport height so laptop and zoomed layouts keep their controls visible. Portrait sections can grow naturally. The horizontal project slider retains its own snapping.

Memory Explorer centers its desktop glyph inside a fixed frame, aligns tree expanders and dotted connectors on a shared 7.5px axis, and reserves an 8px taskbar gap after the rounded Start/menu button. The window grip paints one toolbar texture and keeps its text glyph only for forced colors; account actions use transparent Luna menu rows with blue hover/focus feedback.

Memory busy/progress cursors use the first hourglass frame at the same density and hotspot as the other XP cursors. They keep the native `wait`/`progress` fallback without animating the `cursor` property, which would continuously repaint and override animations on busy elements. The compiled-theme motion audit covers these declarations along with every other theme.

Shared styles and the unnamed inline loading skeleton live under `content/themes/init/`. It is not selectable; its geometry and skeleton CSS load before selectable skins. Each selectable theme has its own sibling folder under `content/themes/`. Special handling follows the unnamed `<theme>` declaration.
