<div align="center">

# PDF Rider

**A fast, lightweight, open-source PDF reader for Windows.**
Read, annotate, sign, fill forms, and compress — all in a single 5.5 MB portable executable. No installer. No subscription. No telemetry.

[![Latest Release](https://img.shields.io/github/v/release/pleymor/pdf-rider?style=flat-square&label=Download)](https://github.com/pleymor/pdf-rider/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![Built with Rust](https://img.shields.io/badge/built%20with-Rust-orange?style=flat-square)](https://www.rust-lang.org/)

![PDF Rider main view](docs/screenshots/main-page.png)

</div>

---

## Why PDF Rider?

Most PDF tools are either bloated desktop applications that take minutes to install and gigabytes of disk space, or cloud-based services that upload your documents to a third-party server. PDF Rider is neither.

| | PDF Rider | Adobe Acrobat | Online tools |
|---|---|---|---|
| **Binary size** | 5.5 MB | ~4 GB | — |
| **Installer required** | No | Yes | No |
| **Works offline** | Yes | Yes | No |
| **Your files stay local** | Always | Yes | No |
| **Price** | Free & open source | ~€180/year | Freemium |
| **Startup** | Instant | Slow | Browser-dependent |

---

## Features

### Read
- **Crisp rendering** powered by PDF.js — text, vectors, and images at any zoom level
- **Page navigation** with keyboard shortcuts, page number input, and prev/next buttons
- **Zoom controls** — fit to width, fit to height, snap levels, or type any percentage
- **Rotation** — rotate pages 90° clockwise
- **Slideshow** — *View › Slideshow from Beginning* (F5), *from Current Page* (Shift+F5) or *Present* in the tool rail: full screen, one page at a time fitted to the screen, on a black or white background. Move with the arrows, Page Up/Down, space or a click/tap, Home/End for the first/last page, Esc to leave. Or let it advance by itself every N seconds (pause and resume with P or the control bar, which counts down to the next page), optionally starting again after the last page. Your choices are remembered, and annotations and filled form fields show as in the viewer (radio buttons as last saved)
- **Drag & drop** to open files; drop several PDFs at once to merge them

### Annotate
- **Text annotations** with full typography controls: bold, italic, underline, size, color (presets or any colour), alignment
- **Shape annotations** — rectangles and circles with stroke color
- **Freehand signature** — draw with a calligraphy nib on a large, resizable pad (or insert a signature image), keep it for next time (or not); drawn signatures are placed as vectors, sharp at any size
- **Flatten annotations** — save a copy where annotations and filled form fields are burned into the pages and can no longer be edited
- **Layer management** — bring to front / send to back
- Annotations are saved as PDF metadata and **fully re-editable** on reopen

![Annotate mode: the context bar shows the tools, colour presets and text styles](docs/screenshots/annotations.png)

### Fill forms
- **Interactive form support** — text fields, checkboxes, radio buttons
- **Keyboard navigation** between fields (Tab / arrow keys)
- Filled values are saved back into the PDF

### Compress
- **Three quality presets**: Screen (smallest), Ebook (balanced), Print (high quality)
- JPEG re-encoding, FlateDecode stream compression, metadata stripping, dead object pruning
- Typical result: **35% size reduction** with no visible quality loss

![Compress PDF side sheet with the three presets](docs/screenshots/compression.png)

### Merge
- **File › Merge PDFs…**, *Merge* in the tool rail or *Merge PDFs…* on the start screen (or drop two or more PDFs on the window): add PDFs with the file picker or by dropping them, put them in order by dragging or with the arrows, then *Merge & Save As…*; the merged file opens in the viewer
- Pages are copied as they are — text stays text, page sizes and orientation are unchanged
- Bookmarks, form fields (a duplicate field name gets a `_2` suffix so values stay separate), links and PDF Rider's editable annotations are kept; document info comes from the first file
- Encrypted or damaged files are named in the list with the reason, before merging

![Merge side sheet: three PDFs in order, with their first page and folder](docs/screenshots/merge.png)

### Internationalized
- **20 languages** — switch instantly in Settings, no restart required
- UI fully translated: English, Français, 中文, हिन्दी, Español, العربية, বাংলা, Русский, Português, اردو, Bahasa Indonesia, Deutsch, 日本語, Kiswahili, मराठी, తెలుగు, Türkçe, தமிழ், Tiếng Việt, 한국어

![Settings in German](docs/screenshots/i18n.png)

### Light, dark or automatic theme
- **Settings › Theme**: *Auto* (the default) follows Windows' app mode and switches live when it changes; *Light* and *Dark* stay put whatever Windows says
- The whole interface follows — title bar, menus, tool rail, welcome screen, side sheets, page manager and settings — and the saved theme is applied before the first paint, so there is no flash on startup
- PDF pages keep their own colours: documents are never inverted

![Light theme](docs/screenshots/light-theme.png)

### Look and feel
- PDF Rider's own frame: a title bar with the menus and the open file's name, and a **tool rail** with every tool (Read, Annotate, Sign, Pages, Split, Merge, Compress, Print, Present, Settings) one click away
- Tools open in a **side sheet** next to the document instead of a dialog over it; Manage pages and Settings take over the work area
- The context bar holds page navigation, zoom, fit, rotate, undo/redo and *Save*, which shows a dot when there are unsaved changes
- Every feature works from the keyboard (shortcuts unchanged, arrow keys in the menus and the rail, Esc closes a sheet), with screen-reader labels and Windows high-contrast support
- Windows 11 snap layouts: press **Win+Z** (the maximize button is drawn by the app, so hovering it does not open them); dragging to screen edges and Win+arrows work as usual
- Display font: [Bricolage Grotesque](https://github.com/ateliertriay/bricolage) (SIL Open Font License 1.1, `public/fonts/OFL.txt`)

### Windows integration
- **Set as default PDF handler** directly from the app — no admin rights required
- **Print** silently from the command line (`pdf-rider-portable.exe --print file.pdf [more.pdf …]`) to the default printer
- **Print several PDFs from File Explorer**: select them, right-click › *Print* (when PDF Rider is the default PDF app). Explorer starts one process per file; they hand their file to the first one, which prints them one after another and reports any failure in a single dialog
- Registers both open and print verbs: in HKCU for the portable exe (Settings › *Set as default*), by the installer for the setup version, and in the package manifest for the Microsoft Store (MSIX) version
- **Print preview**: the Print sheet shows each sheet as it will come out, with the printer's real margins; each sheet takes its page's orientation automatically (a landscape page prints on a landscape sheet)
- Printing is done in-process (GDI), so it does not depend on the default PDF app or any other installed tool; print errors name the cause and what to do (printer not installed, no default printer, spooler stopped, …) with the Windows error code

---

## Download

**[→ Download the latest release](https://github.com/pleymor/pdf-rider/releases/latest)**

Single portable `.exe`, 5.5 MB. Drop it anywhere and run it — no installer, no dependencies.

---

## Contributing

PDF Rider is built with **Rust + TypeScript + Tauri v2**. The codebase is intentionally small and straightforward. Contributions are welcome.

### Prerequisites

| Tool | Minimum version | Install |
|------|----------------|---------|
| Rust (stable) | 1.77 | [rustup.rs](https://rustup.rs) |
| Node.js | 18 | [nodejs.org](https://nodejs.org) |
| Tauri CLI | 2.x | `cargo install tauri-cli` |
| Visual Studio Build Tools | 2019+ | [visualstudio.microsoft.com](https://visualstudio.microsoft.com/visual-cpp-build-tools/) |

> **Platform**: Windows only (the portable `.exe` uses Windows-specific APIs for printing and file association).

### Build

```bash
# Clone
git clone https://github.com/pleymor/pdf-rider.git
cd pdf-rider

# Install JS dependencies
npm install

# Run in development (hot-reload frontend, auto-rebuild Rust on change)
npm run tauri dev

# Build a release portable executable
npm run tauri build
# Output: src-tauri/target/release/pdf-rider-portable.exe
```

### Architecture

```
pdf-rider/
├── src/                        # TypeScript frontend (Vite + PDF.js)
│   ├── main.ts                 # App entrypoint, event wiring
│   ├── tauri-bridge.ts         # All invoke() wrappers with types
│   ├── titlebar.ts             # Custom title bar: caption buttons, file name
│   ├── menus.ts                # Menu definitions (labels, shortcuts, events)
│   ├── toolbar.ts              # Title-bar menus and the context bar
│   ├── rail.ts                 # Tool rail
│   ├── sheet.ts                # Side sheet (focus trap, Esc) used by the tools
│   ├── shortcuts.ts            # Keyboard shortcuts
│   ├── compress-modal.ts       # Compress sheet (likewise *-modal.ts for each tool)
│   ├── signature-ink.ts        # Signature strokes: capture, smoothing, calligraphy nib, vector geometry
│   ├── i18n.ts                 # 20-language translation table
│   ├── i18n-rider*.ts          # Strings added by the redesign, in the 20 languages
│   └── styles/app.css          # All styles
├── src-tauri/
│   ├── src/
│   │   ├── lib.rs              # App state, Tauri setup, command registration
│   │   ├── commands/           # Tauri command handlers (one file per feature)
│   │   │   ├── compress.rs     # compress_pdf command
│   │   │   ├── pdf.rs          # get_page_count, save_annotated_pdf, read_annotations
│   │   │   ├── dialog.rs       # open/save dialog commands
│   │   │   └── shell.rs        # print, URL open, file association
│   │   └── pdf/
│   │       └── compress.rs     # PDF compression logic (lopdf)
│   └── Cargo.toml
├── store/listing/              # Microsoft Store listing as code (texts and media, 20 languages)
├── scripts/store/              # Store submission through the submission API (run by CI)
├── e2e/                        # Browser end-to-end checks (signature pad)
├── specs/                      # Feature specifications (one folder per feature)
└── index.html                  # Single-page app shell
```

**How a feature works end-to-end:**
1. User clicks a menu entry or context-bar button → `toolbar.ts` emits a typed event (rail tools go through `rail.ts`)
2. `main.ts` handles the event, calls a wrapper in `tauri-bridge.ts`
3. `tauri-bridge.ts` calls `invoke("command_name", { ...args })`
4. Tauri routes to the matching `#[tauri::command]` fn in `commands/`
5. The Rust handler processes the PDF (via `lopdf` or the filesystem) and returns a result
6. The result is displayed as a toast or used to update the UI

### Code quality checks

Run these before opening a PR — both must pass:

```bash
# Rust: lints and type checks
cd src-tauri && cargo clippy -- -D warnings

# TypeScript: type checks (no emit)
npx tsc --noEmit
```

After changing the signature pad, also run its end-to-end check. It draws loops, corners and fast strokes on the real pad in Chromium, then measures the ink against the input path on the pad, in the placed image and in a PDF stamped by the Rust writer:

```bash
npx playwright-core install chromium   # once, or point CHROMIUM at a Chromium binary
npm run e2e:signature
```

### Releasing

GitHub > **Actions** > **Bump & Release** > **Run workflow**, choose `patch`, `minor` or `major`. The workflow builds the portable exe, the installer and the MSIX (`build-msix.ps1`), pushes the tag, creates the GitHub release with generated notes, then submits to the Microsoft Store (app `9NJD0V2MC740`) through the submission API (`scripts/store/store-submit.js`):

- the MSIX **and the Store listing** of the 20 languages: texts, screenshots with captions, logos, super hero art, trailers and certification notes from `store/listing/` (see [store/listing/README.md](store/listing/README.md)), "What's new" from the release notes;
- it commits the submission and polls it until certification. No Partner Center step is needed. Edit the listing in `store/listing/`, not in Partner Center: a submission changed there can no longer be committed through the API.

The Store step is non-blocking: if it fails, the release stays published and **Publish to Microsoft Store** retries it (`gh workflow run store-publish.yml -f tag=vX.Y.Z`). That workflow also runs when a person publishes a release; releases created by the workflows themselves do not trigger it, so nothing is submitted twice. Inputs of both workflows: `update_listing` (default on; unchecked, only the package is sent with `msstore publish` and the listing stays as it is) and `replace_pending` (lets the run delete a pending draft that the pipeline did not create; a submission already in certification is never deleted). The repository variable `STORE_UPDATE_LISTING=false` switches every run to package only.

Secrets: `MICROSOFT_STORE_TENANT_ID`, `MICROSOFT_STORE_CLIENT_ID`, `MICROSOFT_STORE_CLIENT_SECRET` (an Entra app with the **Manager** role in Partner Center).

Check the listing offline (limits, image sizes, payload, zip; no network):

```bash
node scripts/store/store-submit.js --dry-run [--msix file.msix] [--release-notes notes.md] [--out dir]
```

### Branching & commit conventions

| What | Convention |
|------|-----------|
| Branch name | `NNN-short-description` (e.g. `004-dark-mode`) |
| Commit message | Imperative, present tense: `Add dark mode toggle` |
| One commit per PR | Squash before merging |
| PR title | Same as the squashed commit message |

Feature branches are numbered sequentially. Pick the next available number from the existing `specs/` directories.

### Opening a PR

1. Fork the repo and create a branch from `main`
2. Make your changes — keep PRs focused on a single feature or fix
3. Run `cargo clippy` and `tsc --noEmit`, fix any warnings
4. Open a PR with a clear description of **what** and **why**
5. Link the relevant spec from `specs/` if one exists

### Good first issues

Check the [open issues](https://github.com/pleymor/pdf-rider/issues) — issues labeled [`good first issue`](https://github.com/pleymor/pdf-rider/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) are a great place to start.

---

## License

MIT — see [LICENSE](LICENSE) for details.
