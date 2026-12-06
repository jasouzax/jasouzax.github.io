# Desktop (`desk`): runtime and WASM toolchain

Login, Save destination and server creation dialogs share responsive fields, explicit close/actions and inline validation. Server creation uses application forms rather than browser text prompts. Keyboard focus draws an outline without changing layout, and the code editor keeps its active caret visible inside its scrolling syntax view. See the [page/dialog review](../feat/ui-review-2026-12-04.md) for coverage and reproduction.

Window heads use an opaque theme primary fill with inverse foreground controls. The grouped Download button exports the current rendered bytes (including unsaved edits) without writing a Save destination; it is disabled for empty windows, folders, live processes and failed resources.

Computes uses outlined fields with floating labels. The mount field's Home icon selects `account_identity().home`; the Personal Home toolbar group is removed. Mount paths are root-owned virtual paths, including `/`, with traversal rejected. The default published-content computer is **Shared Computer**; new computers have independent minimal roots. Device folders picked by `<window files/>` mount at `/tmp` for the current virtual computer; the general New Window template keeps its terminal and virtual-home actions.

The Desktop breadcrumb has a trailing child-page menu. It lists general file actions by default; its search also finds specific conversion and editor routes. `/desk/convert` opens an upload window with an automatic-MIME split, `/desk/edit` and `/desk/view` open one empty window in the chosen mode, and `/desk/compare` opens a source and a split for a second file. Leaf pages and Portfolio have no trailing child menu.

In landscape layouts, drag the separator beside the open menu to change its width, even after closing every window. Resizing captures the pointer on the document root, so layout refreshes and fast movement do not interrupt it. Junction handles change both adjacent axes, including a menu/window junction. Focused separators accept arrow keys (20 pixels) and Shift+arrows (80 pixels). Menu width stays with the current desk; portrait layouts retain their full-width menu.

Opening a file or folder replaces the focused window. Choose **New Window** first to reserve another tile. Split and conversion operations still explicitly create related windows.

Computes uses compact shared items: selecting a router reveals its connection settings. **New Compute**, **New Filesystem**, and **New Desktop** assign numbered names and focus an inline rename field. The Edit strip renames or deletes the selected item. Filesystem items connect to a folder or Google Drive inline, show their connection status and Disconnect action, and persist their mount point (default `/media/{name}`). Drag a filesystem into a virtual computer to mount it, or drag computers into a filesystem to share it. Mount relationships are saved in the compute catalog; disconnected views revoke retained handles. Drive access remains bound to the signed-in account.

The Options menu contains expandable setting items, rather than a form in the bottom toolbar. Image settings are grouped into Dimension, Rotation, Crop, Compression and Color; the media Edit window uses the same controls beside its preview. Drawing and layer editing are not implemented. Desktop items accept window drops and save those documents and later edits without capturing unrelated temporary windows. Existing desktop revision checks still reject conflicting writes from another tab.

The loading overlay represents an open menu as two rectangles: its complete head and the remaining body/tools area. Its shine fades fully to transparent at each horizontal edge, including portrait viewports.

The `/desk` workspace runs real GNU/Linux programs in the browser without a VM: a browser kernel, a shared filesystem, and C programs compiled to WebAssembly. Back to [site developer guide](README.md). Authoring: [../content/desk.md](../content/desk.md). Status: [../feat/desk.md](../feat/desk.md), [../feat/plugins.md](../feat/plugins.md).

For executable examples, supported languages, image commands, SQLite and reproducible builds, see the [Desk command guide](desk-commands.md).

Detailed, authoritative notes that live next to the code (read them before changing the shell or ports):

- [`src/desk/README.md`](../../src/desk/README.md) — BusyBox ash port, runtime boundary, rebuilding, current limits, verification.
- [`src/desk/programs/README.md`](../../src/desk/programs/README.md) — fastfetch, htop, TinyCC, users/`su`, WSL rebuild.
- [`content/plugins/README.md`](../../content/plugins/README.md) — plugin cases and scripts.

## Runtime architecture (summary)

```
 window (xterm.js, desk_proc.ts)
        │ text/bytes
 kernel.ts ── process table, pids, descriptors, pipes, signals
        │ requests via SharedArrayBuffer mailbox (wasm_protocol.ts)
 wasm_host.ts ── registers executable images, verifies SHA-256, caches modules, services kernel calls
        │
 wasm_worker*.ts ── one Web Worker per process; Atomics.wait only inside Workers
        │
 BusyBox ash / fastfetch / htop / tcc  (Emscripten output in src/desk/*/artifacts)
```

- Filesystem calls from a program go to the main-thread kernel, which reads the **same tree as the file manager** (`desk_vfs.ts` over `desk_fs.ts`): `/home/user` (OPFS or connected folder), `/tmp` (memory), `/srv`, plus kernel-made `/proc`, `/dev`.
- BusyBox's fork sites are replaced by explicit C continuations: a child receives a copy of linear memory and inherited descriptors; `execve` replaces the Worker image but keeps the PID.
- `/bin` holds executable **descriptors** (one image, many applets), not copies.
- Users: terminals start as `user` (1000); `su root` starts a real root shell; accounts are browser-local (`desk_users.ts`).
- COOP/COEP headers are required on desk documents (the local server and generated `_headers` provide them); navigation across the desk boundary is a full document navigation.
- Desk documents permit xterm's generated `<style>` elements; script CSP is unchanged; no CDN is used.

## Window bodies and plugins

`desk/window/note.ts` handles live Markdown editing/preview and structured nbformat-4 Jupyter documents. Cells and stored output render through shared data-only adapters, with metadata-preserving edits and normal document saves. HTML/JavaScript outputs stay inert and embedded raster attachments do not require remote requests. Cell execution is not implemented. See [Notebook windows](notebooks.md).

`desk/menu/windows.ts` owns the generated Windows menu, recursive split tree and comparison drop actions. It renders only after a window-state fingerprint changes, disposes listeners with each redraw and cleans up on navigation. `desk/index.ts` owns the separate hidden flag: it hides tabs and desktop tiles, excludes hidden windows from keyboard cycling and keeps resource/process state intact. `desk/plugin/flow.ts` removes stale parent links when a child is reparented. Saved desktop groups persist browser-local window snapshots and subsequent edits; live processes remain volatile.

`desk/menu/version.ts` recognizes only generated repository Version sources, lazily fetches public `/ID/_/refs` and `/ID/_/log` data without credentials, and disposes requests on navigation. Replies are bounded/validated by `shared/repo/history.ts`. `desk/menu/version/model.ts` owns merge nesting and fixed DAG coordinates. Named refs are resolved to commit hashes before reading history; the server returns topological parent IDs and peeled annotated tag targets. Version maps set `data-map-readonly`, preserving pan/zoom while disabling position changes. Older pages, private Work history and historical file browsing are not implemented.

`desk/menu/map.ts` adapts authored/live resources and preserves the plugin registration API. `map/workspace.ts` owns menu policies, context switching, pointer capture, previews, ports, inline compute controls, decorations and keyboard access. `geometry.ts` owns the 40px grid and orthogonal segments; `document.ts` bounds persisted data; `directory.ts` browses only one directory through the existing VFS permissions. `connections.ts` changes real window split relationships or subscribes process stdout to destination stdin, removing subscriptions when either process exits or the workspace disposes. `storage.ts` writes `.jazu-desktop.json` into writable folders or hashed JSON under `.jazu/maps` in the configured account home; account filenames/cache keys are isolated. Drive-backed homes use their existing guarded provider. Explicit shared paths bypass private caches and become read-only without a writable server mount; generated project overviews use `/srv/projects/ID/.jazu-overview.json`. Versions/People cannot save position changes. New menus can choose their policy through `<map kind="..." storage="..."/>`.

Plugins call `context.host.register_map_resources(() => ({ nodes, edges }), context.signal)`. Nodes have unique `id`, `name` and optional `info`, `icon`, `link`, `parent`, `x`, `y`, `active`, `hidden`, `kind`; edges have `from`, `to` and optional `text`. Named-theme `map_workspace.scss` masks the complete map surface at its edges, including resource nodes and connectors, while sibling breadcrumbs and tools remain crisp. Full-size node borders are painted with a pointer-transparent pseudo-element so nested grid coordinates stay aligned. Node containers are transparent. A separate body background layer matches the head's theme background at 25% opacity; preview content and nested nodes remain fully opaque. Collapsed heads fill their entire node. Exactly 1x1 nodes show only a centered icon enlarged by 50% and the resize control, restoring the retained View state and other controls when expanded; `--map-node-background` shares the paint between heads and body background layers. Embedded folders keep snapped 40px world coordinates at the parent scale and clip to their node dimensions; resizing reveals more cells. Enabling View reserves at least three rows for a usable initial preview; larger content is revealed by resizing. Placement updates preserve the opt-in preview flag.

`desk/action/save/destination.ts` owns the VFS destination dialog and permission/name/overwrite checks. `desk/action/save.ts` serializes duplicate saves per shared document, preserves drafts on cancellation/failure and updates navigation after writing.

Files maps support the same text/image/rectangle decorations as other editable boards. A fresh root map seeds the reference layout: adjoining User data, Configurations, System - Dynamic, Environment - Prebuilt and Mounted Media panels, with `/home` and `/media` expanded. `map/root_layout.ts` supplies an in-memory default only for the Shared Computer root when no layout file exists. Existing layouts and deliberately empty files are never replaced. Media placement is reserved even when `/media` has not appeared yet. Nodes show MIME/folder icons and an opt-in eye control before Resize. Raster images, video/audio and bounded inert code/text previews stay off initially; folder previews embed that folder's saved desktop, with clickable child folders. Folder navigation zooms around the clicked tile and returns toward its parent tile, with a reduced-motion alternative. Breadcrumb buttons carry trailing slashes without duplicate separators.

Rectangle, Text and Elbow tools arm on mouse, touch or keyboard activation and remain highlighted until toggled off, switched or cancelled with Escape. The next click inserts an object at that point; dragging defines its bounds. Text uses the theme primary border color by default, retaining live theme changes until a custom color is chosen. Rectangle centers select without moving; eight edge/corner handles resize against the opposite side. Node bounds use the same default border as rectangles. Rectangles use the theme primary border by default, with no/custom border and an explicit fill control. Choosing a rectangle color enables its fill. Border, fill and preview flags persist with positions. Snapped connector edits collapse collinear and doubled-back elbows. `previews.ts` renders embedded directories without executing file content.

Map verification includes TypeScript, a 375-page build, 14 geometry/document/placement checks and browser scenarios for file/icon navigation, stable diagonal placement, persistent drawing tools, edge/corner rectangle resizing, theme-aware text, half-grid elbow editing and endpoint styles, independent nested folder pans, storage permissions and read-only maps.

Directory-relative node IDs keep file placement stable across folder moves and remounts. `desk/action/volume.ts` shares mute/level between media and remote audio; `desk/server/audio.ts` applies level through its GainNode. Optional `Window_Info.audible` comes from Electron audio-state events, so remote muted playback can still show a badge. Nested asynchronous body updates and `jazu:window-state` refresh control availability. `desk/action/fullscreen.ts` owns native fullscreen and video inactivity; `controls.ts` disposes fullscreen and `specific.ts` disposes volume on close/navigation.

Every kernel process publishes stdout/stderr events, including child processes forwarding into a terminal or shell pipe. Map connections listen without consuming the original output. When the producer exits, they send a single EOF to the consumer so an inherited terminal input remains available to its parent shell. New Windows/Computes views and Reset fit their resource nodes into the canvas; saved viewpoints are preserved.

`desk_plugins.ts` loads the plugin manifest, picks the first matching plugin/case via `plugin_types.ts`, and asks `desk_view.ts` for the body (`text`, `hex`, `folder`, `media`, `shell`, `markdown`, `default`) or a plugin script's `render`. Plugin scripts can contribute through `host.state.desk` / `host.state.windows`.

## Public resources

`engine/routes/assets/fs/public.json.tsx` publishes a bounded catalog of public `/srv` resources and project/event/blog directories. `desk/fs/public.ts` merges it into the shared virtual root once per page session, preserving the same tree across SPA desks. Files load only when opened or explicitly previewed, with size and SHA-256 verification; directory listings and permission checks use published metadata without downloading file bodies. Failed byte verification is retryable, and a full reload refreshes the catalog snapshot. Private objects and confidential project code never enter the catalog. Public files are read-only to ordinary users, so editing uses Save to choose a copy destination. Root writes/deletes affect only the in-memory imitation. Authenticated persistent collaborator writes remain unfinished. Catalogs are limited to 2 MiB/10,000 files and browser file reads to 128 MiB.

## Window actions

Window action bindings are split by ownership: `desk/action/specific.ts` owns Save/Download activation, dirty-input tracking, Ctrl/Cmd+S and the resource-dependent volume control; `desk/action/controls.ts` owns general fullscreen binding. Each binding disposes its previous listeners before rebinding, and closing a window releases both. Resource type/mode and navigation remain in `resource.ts` and `history.ts`. Resource comments are still unfinished.

## Repository versions

The Versions menu loads history in 100-commit pages. **Load older commits** follows an immutable commit cursor, so a branch advancing during browsing cannot shift the next page. Refresh and branch/tag selection start a new snapshot; failed or invalid continuations preserve loaded entries and remain retryable. Merge groups and the read-only graph include all loaded pages. Select a commit entry, then **Browse files at selected commit** to walk its folders and open pinned file bytes in a desk window. Edits save a copy through the normal destination picker; they never write the historical repository. Symlinks expose their stored text and submodules expose their commit id without following external sources. Tree/JSON responses are bounded to 2 MiB and blobs to 16 MiB. Private Work history remains unfinished.

## Split conversions

Split a source window, select the child, and open the **Conversion** tab. Choose **Output MIME**, adjust its fields and click **Apply conversion** to rerun. The route appears above the controls. Parent edits automatically regenerate the child; further split descendants receive its new output. The child owns the result, with its own Save destination. Conversion options are included in browser-local desktop groups.

`desk/conversion/graph.ts` discovers the shortest executable MIME route, preferring a direct converter. `desk/conversion/index.ts` catalogs typed converter edges and their option fields; new converters declare source MIME, destination MIME, output extension and an asynchronous Blob transformation. `body.ts` handles source drafts, caching, obsolete-run cancellation and failed-step messages. An unsupported route never relabels source bytes as converted output.

Supported tools:

- Browser-decodable PNG, JPEG, WebP, GIF, BMP, AVIF, SVG and ICO to PNG, JPEG, WebP or PDF. Animated inputs produce a still image. Resize with one dimension to preserve aspect ratio, or both to choose exact dimensions; rotation is in multiples of 90 degrees. JPEG defaults to white behind transparency. Encoding is limited to 40 megapixels and depends on browser format support.
- PDF to PDF: select pages using `1,3-5`, reverse ranges with `5-3`, repeat pages, reorder them, and rotate all or selected source pages. **Split into individual pages** makes sibling output windows, up to 32 pages and 64 total desk windows. Larger PDFs can first be extracted into a smaller child PDF. Native text/vector page content is retained. Page extraction creates a new document; document-level forms, bookmarks, metadata and signatures are not preserved. The local versioned PDF-LIB module loads only when needed.
- CSV and TSV to/from JSON arrays of records. CSV↔TSV uses JSON as an intermediate. The first row supplies nonempty unique headers; quoted delimiters, escaped quotes and multiline fields work. Table fields become JSON strings; JSON values become table text (null becomes empty, nested values become JSON text). Malformed rows fail explicitly.

## <a id="artifacts"></a>Build artifacts (important)

`npm run build` **requires prebuilt WebAssembly artifacts** that are ignored by `.gitignore` (`*.wasm`, `*.tar.bz2`, `*.tar.gz`) and therefore also omitted by `npm run pack` / `codebase.zip`:

| Path | Needed file |
|---|---|
| `src/desk/busybox/artifacts/` | `busybox.wasm`, `busybox-source.tar.bz2` (plus `busybox.js`, `commands.json`, `LICENSE`, `busybox.config`, which are tracked) |
| `src/desk/programs/artifacts/` | `fastfetch.wasm`, `htop.wasm`, `tcc.wasm`; `fastfetch-source.tar.gz`, `htop-source.tar.gz`, `tcc-source.tar.bz2`, `ncurses-source.tar.gz` (plus `.js`, `.d.ts`, licenses, `tcc-sysroot.json`, which are tracked) |

If your clone lacks them, either restore them from the owner's repository/backup (the programs README calls them "checked-in artifacts", so the real repository force-tracks them) or rebuild on Linux/WSL:

```sh
bash src/desk/programs/build.sh all      # fastfetch, htop, tcc (+ ncurses); installs pinned Emscripten 4.0.20 under ~/.cache/jazu
source "$HOME/.cache/jazu/emsdk/emsdk_env.sh"
JAZU_DESK_BUILD="$HOME/.cache/jazu/busybox" bash src/desk/busybox/build.sh
```

Prerequisites: Bash, git, curl, Python 3, make, gcc, tar, bzip2, Node 22.18+, **network access** to download pinned upstream sources (SHA-256 verified).

## Adding another compiled program

1. Add its recipe and prepared artifacts under `src/desk/<program>/` (or `programs/`).
2. Add a Worker adapter `src/web/client/wasm_worker_<name>.ts` (copy `wasm_worker_htop.ts`; it calls `run_worker_runtime`).
3. Register it in `bundle_runtime()` (`engine/build/build.ts`): the list of programs with version and archive extension.
4. The image entry in `assets/wasm/manifest.json` needs `id`, `version`, `commands`, `worker`, `wasm`, `sha256`; `register_wasm()` can also register at runtime.
5. Files the program creates follow the existing `/tmp` and `/home/user` privacy rules.

## Device shell (extension bridge)

`host:` (or `pid://host`) in a window's source field starts **a shell on the machine running the browser**, through the Chromium extension in `extension/` and its native messaging host. Code: `desk_host.ts` (page side: handshake, sessions, the `host_sh` kernel program), `desk_proc.ts` (`new_host_shell`, `open_pid`; the terminal turns `convertEol` off for it), `desk_view.ts` (`terminal_hooks.uri`: "Open terminal" starts `host:` once the bridge answered, else `pid:`). `host_sh` is an ordinary process: its stdin/stdout are the window's streams, Ctrl+C is forwarded as data (`\x03`) so the device's line discipline raises SIGINT, and the terminal's size is forwarded to the pty. Without the extension the handshake fails after 2.5 s and nothing else changes. Protocol, install and threat model: [../../extension/README.md](../../extension/README.md).

## Limits to remember

Browser userland, not a Linux kernel ABI: no arbitrary native binaries, no general fork outside ash, no process groups/stop-resume signals, sockets, hard links or symlinks; `/proc` CPU/memory are placeholders; ffmpeg/ImageMagick are not bundled; `timeout` and tar's compression subprocess modes are unsupported (use `tar | gzip`). TinyCC emits i386 ELF objects, not runnable WASM.

## Verification

```sh
npm run types
npm test                      # includes tests/desk/kernel/worker.test.ts: real WASM in worker_threads
npx playwright install chromium
npm run test:desk:browser     # isolation, lazy loading, terminal, shared FS, cancellation, OPFS, programs
```

## Split document runtime

`desk_flow_rules.ts` chooses compare > convert > mirror from child picks. `desk_flow.ts` owns parent/child links, canonical mirror documents, current byte buffers, dirty state and subscriptions. Ordinary renders retain drafts; explicit new resources discard only their own buffer. Resource snapshots avoid rerendering children for a parent mode change. `desk_plugins.ts` matches `child_*` cases with `select_flow_case`; the mirror host delegates back to ordinary selection without creating a second document registry.

`desk/window/text.ts` publishes text/hex edits and subscribes editors to shared bytes while retaining selection and scroll. Saves capture their source and write callback and clear dirty state only for the saved revision. `desk/plugin/compare.ts` uses bounded jsdiff line comparison. `desk/window/page.ts` owns HTML previews: shared draft bytes are filtered by `shared/html_preview.ts` and rendered in an opaque iframe without scripts, forms, popups, top navigation or same-origin privileges. `desk/window/preview.ts` owns cancellable image/PDF previews through the existing kernel and binary VFS. `desk/window/media/pdf.ts` dynamically imports the locally published PDF.js runtime, owns its worker/document/render lifecycle, and releases it on window replacement. `engine/build/bundle.ts` publishes versioned PDF.js assets plus a revalidated manifest; no PDF code is bundled into the normal page runtime.

Checks: `tests/desk/plugin/flow.test.ts`, `tests/desk/plugin/compare.test.ts`, `tests/engine/tags/plugin.test.ts` and `tests/desk_split.spec.ts` cover shared drafts, save races, detach/close, flow selection, line changes, empty children, mode rules, sandboxed live HTML, actual img2pdf output and PDF canvas pixels.

## Menu options and computes

Each menu has one options strip at the bottom of its side panel. Buttons match the menu tabs' font/icon size and height; overflow scrolls horizontally with a hidden scrollbar. Group captions are centered, uppercase and subdued, with rules on both sides and dividers between buttons. API deployment and saved-desktop fields/actions share that horizontal strip instead of stacking secondary forms beneath it. File actions are grouped into Clip, New, Disk and Rename; selection changes availability without moving the file rows. Windows has New Window/Desktop, Delete and Show/Hide, with saved-desktop controls in the same strip. Sessions has New Script/Site and selected-session Start/Stop, Clear, Restart and Delete. Restart waits for the server to acknowledge Stop before sending Start, including on older personal-server images. Script states carry server start/retry timestamps; both the entry and log view update elapsed time/countdowns. Conversion and version settings also live outside the entries feed. Map always uses the northeast-arrow icon and is disabled for menus without a map.

Computes is present on every desk, including converters and fixed desks. Select `{vfs}`, create a persistent WASM computer, or connect another filesystem. Files follows that selection. WASM computers have separate directory trees; select a computer in Computes or explicitly mount a shared filesystem. Generated `/net` directories are removed. Copy/paste and dropping files onto a compute transfer data through the existing handle adapters. Terminals and their child processes retain their original filesystem when another compute is selected. The compute catalog and ordering persist in IndexedDB; WASM files persist in a separate OPFS `.computes` area that is excluded from home-folder transfers. `/tmp` remains volatile. The active compute is remembered per browser tab. Saved folder handles restore when permission allows; otherwise activation requests a fresh grant. Drive stores only its folder ID and account email, reconnects explicitly under that account, and never persists provider access tokens. Deleting a WASM computer removes its saved files and stops its processes; disconnecting a mount preserves its source files.

Filesystem opens a source chooser: Shared folder requests a fresh browser directory grant without moving or replacing the existing home; Google Drive accepts a folder URL or ID. Drive explicitly requests filesystem consent, independently of normal login's private key-storage permission. Reads/writes use Drive v3 with pagination and in-memory access tokens; duplicate names are reported rather than guessed, delete moves entries to trash, and Google Workspace documents are exported as PDF for reading. Enable Drive API and configure the optional Drive scope in the OAuth application's consent settings before using this integration. See [Google Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) and [Drive file operations](https://developers.google.com/workspace/drive/api/reference/rest/v3). Live provider consent remains an interactive acceptance check.

On the owner-authenticated server desk, the existing configured Personal Server is another compute; it does not automatically replace `{vfs}`. Selecting it routes new terminals to the personal server; selecting a WASM compute routes them to the browser runtime. The current backend exposes one configured personal-server connection; this menu does not provision additional servers. Removing a filesystem entry disconnects it from the menu and never erases its source folder.

Google sign-in opens a popup synchronously from the user's click. The callback sets the existing secure session cookies and sends a credential-free completion signal through same-origin messaging/BroadcastChannel. The original page refreshes its session and UI without navigation or losing its windows. BroadcastChannel also handles opener separation caused by cross-origin isolation. A blocked popup reports a retryable error; no login fallback navigates the original page.

Account homes (2026-11-27): a signed-in browser account gets `/home/{username}`, where the shell-safe username is the normalized email local part plus ten SHA-256 hex characters of the canonical email. This separates identical local parts from different domains without trusting provider display names as paths or shell text. New VFS terminals use this username, `HOME` and prompt; `/etc/passwd`/`group` reflect it. Additional WASM computers retain their own anonymous user. Existing processes retain their original identity and filesystem.

In Computes, select a connected Drive folder and choose **Personal home → Use Drive folder**. The account home now points at that folder, while `/home/user` keeps its original browser files. **Use browser files** restores the alias without moving or deleting either source. Only the account email/folder ID choice is stored locally; tokens remain in memory. A saved Drive choice that cannot reconnect is unavailable, and never silently falls back to writing browser files. Every retained account directory, child file and writer checks the current account and mount generation; sign-out, account changes and switching the home revoke them even for virtual root. Sign-out/account deletion refresh other tabs through a credential-free BroadcastChannel signal. Browser tests cover the alias, Drive binding, reload, sign-out and terminal identity; unit tests also exercise retained writers and ambiguous usernames. Live Google consent remains interactive acceptance.

Verification for the 2026-11-27 continuation: root types, static generation and server build pass. The desk browser checks cover popup login, persisted computers/files, account-bound Drive restoration, shared-folder migration, notebook saves, maps, saved desktops, script restart, docking and authored Markdown. The two earlier exploratory failures are corrected: `auto` layout permits docking while `fixed` remains locked, and authored Markdown takes priority over the generic Notebook viewer. Ctrl+C preserves pending interrupts while a command's WASM worker is being replaced, wakes sleeping shells and preserves the parent shell's state. Permission checks ignore stale results after a folder handle has been replaced.

The local real Worker/browser authentication checks pass for popup code-flow initiation and account deletion. The server suite passes 73 tests with one unavailable-PTY skip; 38 isolated tests also pass on the personal server's ARM64 runtime in a temporary network-disabled container. The running production/staging images remain at `ce753a3`; Git pushes alone have not replaced those containers. Live Google/Drive consent remains interactive acceptance. Public scripted authentication probes were rejected by Cloudflare with error 1010; no Cloudflare policy was changed.

Customizable maps include a Draw elbow connector tool. Pointer drags draw orthogonal arrows on a 20px half-grid, with the same snapping for endpoints, route segment edits and port centers. Nodes and other decorations remain on the 40px grid; the tool remains armed for repeated click/drag placement, and Escape cancels drawing. These are inert decorations with draggable start/end circles and segment handles, using the Computes segment algorithm with 20px snapping. Arrow keys edit the focused handle. Endpoint circles remain hit-testable while hidden; hover or keyboard focus reveals them. Clicking an endpoint (or Enter/Space) cycles None, Arrow and Diamond, saved per end. They have no rectangular selection outline or resize control. Custom local path points and colors are stored alongside other decorations; older bounds-only arrows retain their shape until edited. `map/elbow.ts` shares SVG rendering with folder previews; `geometry.ts` keeps local elbow geometry orthogonal. Read-only maps hide the drawing controls.

File layouts assign missing positions with `map/placement.ts`, testing full node bounds in downward-first diagonal order and preserving existing positions. Seeded directory positions are saved before later additions can reorder them. Node icons route through the same activation as names. Folder body drags pan their own world in 40px steps; offsets live on the containing folder placement and nested offsets write through that directory's existing storage/permission/account checks. Single clicks on child tiles retain navigation.

Map heads have square top corners where they meet the body; outer corners remain rounded. Annotation text and drawn elbows default to `primary`, matching the rectangle border and live theme changes. Explicit hex colors retain their saved paint. A separate non-interactive origin-axes layer paints only world x=0/y=0 at higher opacity than repeating grid lines, with positions updated by the same camera transform and the same surface mask.

Shift-drag performs transient box selection on the current board, taking priority over drawing and editable preview content. `map/selection.ts` tests world-space bounds and actual elbow segments, allowing partial intersections and reverse drags under pan/zoom. Drag a selected node head or object to move the highlighted group; resize/port/endpoint controls keep their individual behavior, and folder bodies retain independent panning. One snapped delta preserves relative offsets (40px for mixed groups, 20px for elbow-only groups), along with node metadata, decoration sizes and local path shapes. Existing routed connectors translate their bends when both connected nodes move together. Shift+arrows also moves a group. Escape cancels an active gesture or clears selection. Read-only boards permit highlighting but no movement. Context changes clear selection; only completed geometry is persisted.

New filesystem/drive entries use `/media/{name}`. Safe path components preserve spaces and Unicode, replacing path separators/control characters. `mount_auto` keeps a newly created mount aligned with inline renames; editing the mount field or using the Home action makes it explicit. Existing explicit mounts and legacy `/mnt` attachments remain unchanged. Shared-computer and independent-computer overlays expose mounted drives inside `/media`, so the root map's expanded media viewport renders them through the regular folder provider.

Map nodes default to 4 by 1 cells (160 by 40 world pixels). Saved dimensions and explicit root-template dimensions remain authored sizes. Node and rectangle strokes are centered on their world bounds, so shared edges overlap. Corners touching another node or rectangle boundary in the same directory become square; isolated corners remain rounded. Joins update during movement and resizing, including nested folder previews.

Directory map persistence: browsing, previews, opening files, refreshing, and automatically placing new entries never create or write a layout file. Only actual layout/view edits save. Directory files store node and connector IDs relative to their containing folder (`file:./name`). Each subdirectory loads its own layout independently. Existing malformed, truncated, unsupported, or ambiguous files and unreadable providers block saving rather than falling back to an empty document or another folder's cache. Before explicit edits, the storage session compares exact file bytes with its last read, acquires an exclusive writer, checks the bytes again, and then writes. Conflicting sessions are rejected. Browser Web Locks serialize same-origin directory writes; external programs must still avoid simultaneous writes during the final provider operation. Account/shared non-directory boards retain their existing storage format.

Map save failures retain explicit edit snapshots in account-scoped recovery records before the write queue runs. Only confirmed writes mark a map clean. Retry targets the original storage session; Download exports recovery copies without applying them to any filesystem, including after a reload. A browser with blocked/full localStorage keeps a memory copy and warns on leaving; a process crash cannot preserve memory-only records. Recovery records use separate keys per save session so concurrent tabs and older completed saves cannot remove newer queued edits. Shared/authored and account map files use the same strict parser, byte conflict checks and writer cleanup as directory maps. Bounds are measured in UTF-8 bytes. Provider writers request exclusive mode and recheck bytes after acquiring the writer; failed writers are aborted when supported. Invalid fields are rejected rather than normalized and written back. Temporary memory-backed system folders keep their maps in persistent private account storage; physical folders keep portable layout files beside their contents. Cancelled gestures restore their starting document/view and do not save, including on filesystem switches.

Root-map metadata is retained as opaque data when it is not used by the renderer. Validation still rejects changes to known layout fields and reports the offending path. Node IDs already naming a direct child of the current directory can be read without a conversion; other-parent absolute paths and duplicate child identities are rejected. Opening does not rewrite the document; explicit saves retain metadata and encode relative IDs.

Drawn elbow paths retain explicit points from the actual drag dimensions, including zero horizontal or vertical span. Their minimum 20px hit bounds must not introduce a bend into the painted line. Map saves never create backup directories; conflict checks, writer aborts and account-scoped unsaved recovery remain active.


Maps open in view mode at world origin (0,0), hiding negative coordinates and using native scrolling through the content extent. Only Edit is shown; grid lines, surface tint and editing handles are hidden. Edit restores the pannable, zoomable grid and groups tools into Viewport, Cursor/New, Focus edit and View. Native scrolling and switching modes do not save a layout. View is disabled with a progress badge while current edits await saving; failed writes retain Retry/Download recovery controls.

Ctrl+1/2/3/4 arm rectangle, elbow, text and image creation. Escape cancels the active tool; image selection waits for a click or drag to place it. Focused nodes and decorations expose automatic, absent or custom border/fill paint. Text has a nine-position alignment details panel and Bold/Italic/Underline controls. Ctrl+B/I/U format a selected subrange or typing at the caret; toolbar formatting applies to a selected range or the whole text. `map/text.ts` stores inert marked runs and renders text nodes in the editor and folder previews, never saved HTML.

Map paint controls use titled icons with Auto/Custom dropdowns and None for border/fill. Alignment and text styles open above their icon buttons. The View save badge is a plain colored dot; recovery actions sit outside the toolbar so saving does not shift controls. Delete removes a focused drawing object, while editable text keeps character deletion. Node head/body dividers have 50% opacity.
