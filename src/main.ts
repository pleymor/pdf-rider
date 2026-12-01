import { PdfViewer, PdfPageView } from "./pdf-viewer";
import { Toolbar } from "./toolbar";
import { TitleBar } from "./titlebar";
import { ToolRail, type RailTool } from "./rail";
import { splitPath } from "./titlebar";
import { renderPageThumbnail } from "./thumbnails";
import { Sheet } from "./sheet";
import { Toaster, runOrReport, type ToastOptions } from "./toast";
import { shortcutFor, globalShortcutFor, isTyping, type ShortcutAction } from "./shortcuts";
import { CompressModal } from "./compress-modal";
import { PrintModal } from "./print-modal";
import { SignatureModal } from "./signature-modal";
import { isPdfPrinter } from "./print-preview";
import { signatureStampSize, type SignatureVector } from "./signature-ink";
import { SignatureStore } from "./signature-store";
import { SettingsModal } from "./settings";
import { ThemeController, SYSTEM_DARK_QUERY } from "./theme";
import { PageManagerModal } from "./page-manager";
import { SplitModal } from "./split-modal";
import { MergeModal } from "./merge-modal";
import { SlideshowModal } from "./slideshow-modal";
import { Slideshow } from "./slideshow";
import { fileNameOf, defaultMergedName } from "./merge-list";
import { errorText, isPrintCancelled, describeLoadError } from "./print-errors";
import { runPrintSession, failureReport, fileName } from "./print-session";
import { getTranslations, applyTranslationsToDOM, plural } from "./i18n";
import { AnnotationStore } from "./annotation-store";
import { AnnotationHistory } from "./annotation-history";
import {
  defaultToolState,
  type Annotation,
  type CircleAnnotation,
  type FormFieldValue,
  type RectAnnotation,
  type TextAnnotation,
  CSS_UNITS,
} from "./models";
import {
  openPdfDialog,
  savePdfDialog,
  saveAnnotatedPdf,
  flattenPdf,
  stripAnnotationStreams,
  compressPdf,
  readAnnotations,
  getStartupArgs,
  printPages,
  takePrintJobs,
  finishPrintSession,
  extractPdfPages,
  modifyPages,
  splitPdf,
  mergePdfs,
  pickDirectoryDialog,
  showInFolder,
} from "./tauri-bridge";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { tempDir, basename } from "@tauri-apps/api/path";
import { ask, message } from "@tauri-apps/plugin-dialog";

// ── Zoom levels ───────────────────────────────────────────────────────────────

// Zoom levels in internal (pdf.js) scale.  Each entry = user-visible fraction × CSS_UNITS.
const ZOOM_LEVELS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1.0, 1.1, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0, 4.0, 5.0]
  .map(z => Math.round(z * CSS_UNITS * 1000) / 1000);

function snapZoom(current: number, dir: 1 | -1): number {
  if (dir === 1) {
    return ZOOM_LEVELS.find(z => z > current + 0.005) ?? ZOOM_LEVELS[ZOOM_LEVELS.length - 1];
  } else {
    return [...ZOOM_LEVELS].reverse().find(z => z < current - 0.005) ?? ZOOM_LEVELS[0];
  }
}

// ── State ─────────────────────────────────────────────────────────────────────

const appWindow = getCurrentWindow();
let unlistenClose: (() => void) | null = null;

const formValues = new Map<string, string>();

let filePath: string | null = null;
let outputPath: string | null = null;
let displayFilePath: string | null = null;
let isDirty = false;
let guardRegistering = false;
let fitMode: "none" | "fit-width" | "fit-height" = "none";
let pendingSignature: string | null = null;
/** Size the pending signature goes on the page at, in PDF points (keeps the image's proportions). */
let pendingSignatureSize = signatureStampSize(0, 0);
/** The pending signature's vector geometry, when it was drawn. */
let pendingSignatureVector: SignatureVector | undefined;
let editingTextAnn:  TextAnnotation | null = null;
let editingShapeAnn: RectAnnotation | CircleAnnotation | null = null;

// ── Instances ─────────────────────────────────────────────────────────────────

const viewer = new PdfViewer();
const store  = new AnnotationStore();
const toolState = defaultToolState();
const toolbar   = new Toolbar();
const history   = new AnnotationHistory();
const compressModal      = new CompressModal();
const printModal         = new PrintModal();
const sigStore           = new SignatureStore();
const sigModal           = new SignatureModal(sigStore);
const settingsModal      = new SettingsModal();
// public/theme-boot.js already themed the first paint; this keeps it in step
// with the setting, the native title bar and live Windows theme changes.
const themeController    = new ThemeController({
  root: document.documentElement,
  system: typeof window.matchMedia === "function" ? window.matchMedia(SYSTEM_DARK_QUERY) : null,
  mode: settingsModal.getSettings().theme,
  native: (theme) => appWindow.setTheme(theme),
});
const pageManagerModal   = new PageManagerModal();
const splitModal         = new SplitModal();
const mergeModal         = new MergeModal();
const slideshowModal     = new SlideshowModal();
const slideshow          = new Slideshow();
const titleBar           = new TitleBar(appWindow);
const rail               = new ToolRail(document.getElementById("rail")!);

history.onChange = () => toolbar.setHistoryState(history.canUndo, history.canRedo);

/** Shows the frame for an open document (rail, context bar, file name) or the welcome screen. */
function showDocumentChrome(loaded: boolean): void {
  document.getElementById("app")!.classList.toggle("no-rail", !loaded);
  toolbar.setLoaded(loaded);
  refreshDocName();
}

function refreshDocName(): void {
  const path = viewer.isLoaded() ? filePath : null;
  titleBar.setDocument(path);
  // The document region is named after the file for screen readers.
  const name = path ? splitPath(path)[0] : "";
  document.getElementById("doc-heading")!.textContent = name;
  const scroll = document.getElementById("viewer-scroll")!;
  if (name) scroll.setAttribute("aria-label", name);
  else scroll.removeAttribute("aria-label");
}

async function applyFitMode(): Promise<void> {
  if (!viewer.isLoaded() || fitMode === "none") return;
  const scroll = document.getElementById("viewer-scroll")!;
  if (fitMode === "fit-width") {
    await viewer.setScale((scroll.clientWidth - 40) / viewer.pageWidthPt);
  } else {
    await viewer.setScale(scroll.clientHeight / viewer.pageHeightPt);
  }
  toolbar.updateZoom(viewer.scale);
}

viewer.onResizeCb = async () => {
  if (fitMode !== "none") await applyFitMode();
  else viewer.reflow();
};

function onFormChange(name: string, val: string): void {
  formValues.set(name, val);
  setDirty(true);
}

viewer.setup(toolState, store, formValues, onFormChange);

// ── Per-page overlay event wiring ─────────────────────────────────────────────

function wirePageOverlay(pv: PdfPageView): void {
  const ov = pv.overlay;

  ov.onAnnotationCreated((ann: Annotation) => {
    history.push(store.getAll());
    store.add(ann);
    setDirty(true);
    toolbar.clearActiveTool();
  });

  ov.onBeforeModify(() => history.push(store.getAll()));

  ov.onAnnotationMoved(() => setDirty(true));

  ov.onAnnotationRemoved((ann: Annotation) => {
    store.removeRef(ann);
    setDirty(true);
  });

  ov.onAnnotationReordered((ann: Annotation, dir) => {
    if (dir === "front") store.bringToFront(ann);
    else store.sendToBack(ann);
    setDirty(true);
  });

  ov.onTextAnnotationSelected((ann: TextAnnotation | null) => {
    editingTextAnn = ann;
    if (ann) {
      editingShapeAnn = null;
      toolbar.showTextStyles(ann);
      toolbar.hideShapeStyles();
    } else if (ov.currentTool !== "text") {
      toolbar.hideTextStyles();
    }
  });

  ov.onShapeAnnotationSelected((ann: RectAnnotation | CircleAnnotation | null) => {
    editingShapeAnn = ann;
    if (ann) {
      editingTextAnn = null;
      toolbar.showShapeStyles(ann);
      toolbar.hideTextStyles();
    } else if (ov.currentTool !== "rect" && ov.currentTool !== "circle") {
      toolbar.hideShapeStyles();
    }
  });
}

const wiredOverlays = new WeakSet<object>();
viewer.onLayoutChanged((pageViews) => {
  for (const pv of pageViews) {
    if (!wiredOverlays.has(pv.overlay)) {
      wirePageOverlay(pv);
      wiredOverlays.add(pv.overlay);
    }
    pv.overlay.setTool(toolState.tool);
    pv.overlay.setStyle(toolState);
  }
});

// ── Focused-page tracking → toolbar page indicator ────────────────────────────

document.getElementById("viewer-scroll")!.addEventListener("focused-page-changed", (e: Event) => {
  const { page } = (e as CustomEvent<{ page: number }>).detail;
  toolbar.updatePageInfo(page, viewer.pageCount);
});

// ── Translations ──────────────────────────────────────────────────────────────

{
  const t = getTranslations(settingsModal.getSettings().language);
  toolbar.applyTranslations(t);
  titleBar.applyTranslations(t);
  rail.applyTranslations(t);
  compressModal.applyTranslations(t);
  pageManagerModal.applyTranslations(t);
  printModal.applyTranslations(t);
  splitModal.applyTranslations(t);
  mergeModal.applyTranslations(t);
  slideshowModal.applyTranslations(t);
  slideshow.applyTranslations(t);
  sigModal.applyTranslations(t);
  applyTranslationsToDOM(t);
  fitHeadline();
}
settingsModal.onChange(s => {
  themeController.setMode(s.theme);
  const t = getTranslations(s.language);
  toolbar.applyTranslations(t);
  titleBar.applyTranslations(t);
  rail.applyTranslations(t);
  compressModal.applyTranslations(t);
  pageManagerModal.applyTranslations(t);
  printModal.applyTranslations(t);
  splitModal.applyTranslations(t);
  mergeModal.applyTranslations(t);
  slideshowModal.applyTranslations(t);
  slideshow.applyTranslations(t);
  sigModal.applyTranslations(t);
  applyTranslationsToDOM(t);
  fitHeadline();
});

/**
 * The welcome headline is set very large; in languages with long words
 * (Tamil, German…) its longest line may not fit the panel: shrink it until
 * it does.
 */
function fitHeadline(): void {
  const h = document.querySelector<HTMLElement>(".wl-headline");
  if (!h || h.offsetParent === null) return;
  h.style.fontSize = "";
  let size = parseFloat(getComputedStyle(h).fontSize);
  while (h.scrollWidth > h.clientWidth + 1 && size > 28) {
    size -= 2;
    h.style.fontSize = `${size}px`;
  }
}
window.addEventListener("resize", fitHeadline);
document.fonts?.ready.then(fitHeadline).catch(() => {});

// ── Startup handling ──────────────────────────────────────────────────────────

(async () => {
  try {
    const startup = await getStartupArgs();
    if (startup.shouldPrint) {
      await runPrintMode();
    } else if (startup.filePath) {
      await loadPdf(startup.filePath);
    }
  } catch {
    // Not running in Tauri (browser preview) — skip
  }
})();

/**
 * `--print` mode (Explorer's Print verb, one or several files): print every
 * queued file to the default printer, report failures in one dialog, close.
 */
async function runPrintMode(): Promise<void> {
  document.body.classList.add("print-mode");
  setWelcomeVisible(false);
  const status = document.createElement("div");
  status.className = "print-mode-status";
  document.body.appendChild(status);

  let printed = 0;
  try {
    await runPrintSession({
      takeJobs: takePrintJobs,
      finish: finishPrintSession,
      onProgress: (done, total, path) => {
        status.textContent = `Printing ${done + 1} of ${total}: ${fileName(path)}`;
      },
      printFile: async (path) => {
        // Load the file itself (not the annotation-stripped display copy used
        // for editing) so annotations are printed, and let errors propagate
        // instead of ending up in a toast nobody sees.
        try {
          await viewer.load(path);
        } catch (err) {
          throw new Error(describeLoadError(err));
        }
        const pages = await viewer.renderAllPagesForPrint(200);
        if (pages.length === 0) throw new Error("The PDF has no pages to print.");
        await printPages(pages);
        printed++;
      },
      // Shown while the queue is still open: files handed over meanwhile are
      // printed by this session once the dialog is dismissed.
      report: async (failures) => {
        const text = failureReport(failures, printed);
        status.textContent = "";
        try {
          await message(text, { title: "PDF Rider — printing failed", kind: "error" });
        } catch {
          status.textContent = text; // the dialog could not open: keep the report visible
          await new Promise(r => setTimeout(r, 15000));
        }
      },
    });
  } finally {
    await appWindow.close();
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const toaster = new Toaster(document.getElementById("toast")!);

/** The translations of the language chosen in Settings. */
function tr() {
  return getTranslations(settingsModal.getSettings().language);
}

function showToast(msg: string, isError = false, extra: Omit<ToastOptions, "message" | "error"> = {}): void {
  toaster.setLabels({ dismiss: tr().toastDismiss });
  toaster.show({ message: msg, error: isError, ...extra });
}

function setDirty(val: boolean): void {
  isDirty = val;
  toolbar.setDirty(val);
  if (val) { void registerCloseGuard(); }
  else      { unregisterCloseGuard(); }
}

let closeGuardBusy = false;

async function registerCloseGuard(): Promise<void> {
  // guardRegistering is a synchronous flag that prevents a second async call
  // from registering a second listener before the first await resolves.
  if (unlistenClose || guardRegistering) return;
  guardRegistering = true;
  try {
    unlistenClose = await appWindow.onCloseRequested(async (event) => {
      if (!isDirty) { return; }
      // If the dialog is already open (e.g. user clicked close twice), force-close.
      if (closeGuardBusy) {
        setDirty(false);
        await appWindow.destroy();
        return;
      }
      event.preventDefault();
      closeGuardBusy = true;
      try {
        const ok = await ask("Close without saving?", { title: "Unsaved changes", kind: "warning" });
        if (ok) {
          setDirty(false);
          await appWindow.destroy();
        }
      } finally {
        closeGuardBusy = false;
      }
    });
  } finally {
    guardRegistering = false;
  }
}

function unregisterCloseGuard(): void {
  unlistenClose?.();
  unlistenClose = null;
}

/** Re-sync annotation overlays for all currently-rendered pages. */
function syncAllPageOverlays(): void {
  for (const pv of viewer.pageViews) {
    if (!pv.rendered || !pv.viewport) continue;
    pv.overlay.syncToPage(
      pv.pageNum,
      viewer.scale,
      pv.viewport.height / viewer.scale,
      store.getForPage(pv.pageNum),
      pv.viewport
    );
  }
}

async function confirmUnsaved(): Promise<boolean> {
  if (!isDirty) return true;
  return ask("Discard unsaved changes and continue?", { title: "Unsaved changes", kind: "warning" });
}

// ── Load / Save ───────────────────────────────────────────────────────────────

async function promptPassword(fp: string): Promise<void> {
  const pw = window.prompt("This PDF is password-protected. Enter password:");
  if (pw === null) return;
  try {
    store.clear();
    formValues.clear();
    const saved = await readAnnotations(fp);
    for (const ann of saved) store.add(ann);

    await viewer.loadWithPassword(fp, pw);
    filePath = fp;
    outputPath = null;
    displayFilePath = null;
    history.clear();
    setDirty(false);
    setWelcomeVisible(false);
    // Sheets and Manage pages were set up for the previous document.
    Sheet.closeCurrent();
    pageManagerModal.close();
    showDocumentChrome(true);
    toolbar.updatePageInfo(1, viewer.pageCount);
    toolbar.updateZoom(viewer.scale);
  } catch {
    showToast("Wrong password or could not open file.", true);
  }
}

function setWelcomeVisible(visible: boolean): void {
  const el = document.getElementById("welcome-screen");
  if (el) el.classList.toggle("hidden", !visible);
}

async function loadPdf(path: string): Promise<void> {
  try {
    store.clear();
    formValues.clear();

    // Read annotations BEFORE viewer.load() so IntersectionObserver finds them populated
    const saved = await readAnnotations(path);
    for (const ann of saved) store.add(ann);

    let loadPath = path;
    if (saved.length > 0) {
      const tmp  = await tempDir();
      const base = await basename(path);
      const dp   = `${tmp}pdf-rider-display-${base}`;
      await stripAnnotationStreams(path, dp);
      displayFilePath = dp;
      loadPath = dp;
    } else {
      displayFilePath = null;
    }

    filePath = path;
    outputPath = null;

    await viewer.load(loadPath);

    history.clear();
    setDirty(false);
    setWelcomeVisible(false);
    // Sheets and Manage pages were set up for the previous document.
    Sheet.closeCurrent();
    pageManagerModal.close();
    showDocumentChrome(true);
    toolbar.updatePageInfo(1, viewer.pageCount);
    toolbar.updateZoom(viewer.scale);
  } catch (err: unknown) {
    const msg = String(err);
    if (msg.includes("PasswordException") || msg.includes("password")) {
      await promptPassword(path);
    } else {
      showToast(`Could not open file: ${msg}`, true);
    }
  }
}

async function openFile(): Promise<void> {
  const path = await openPdfDialog();
  if (!path) return;
  await loadPdf(path);
}

async function saveFile(forceDialog: boolean): Promise<void> {
  if (!filePath) return;
  let target: string;
  if (forceDialog) {
    const picked = await savePdfDialog(filePath);
    if (!picked) return;
    outputPath = picked;
    target = picked;
  } else {
    target = outputPath ?? filePath;
  }
  try {
    const fv: FormFieldValue[] = [...formValues.entries()].map(([name, value]) => ({ name, value }));
    await saveAnnotatedPdf(displayFilePath ?? filePath, target, store.getAll(), viewer.rotation, fv);
    filePath = target;
    refreshDocName();
    setDirty(false);
    const t = tr();
    showToast(splitPath(target)[0], false, {
      lead: t.toastSaved ?? "Saved.",
      action: { label: t.toastShowInFolder ?? "Show in folder", run: () => void runOrReport(() => showInFolder(target), msg => showToast(msg, true)) },
    });
  } catch (err: unknown) {
    const t = tr();
    showToast(errorText(err), true, {
      lead: t.toastSaveFailed ?? "Could not save.",
      action: { label: t.btnSaveAs, run: () => void saveFile(true) },
    });
  }
}

/**
 * Save a flattened copy: annotations and filled form fields burned into the
 * pages, no longer editable. Always a new file ("name - flattened.pdf" by
 * default); the open document keeps its editable annotations.
 */
async function flattenFile(): Promise<void> {
  if (!filePath) return;
  const t = tr();
  const suffix = t.flattenSuffix ?? "flattened";
  const suggested = filePath.replace(/\.pdf$/i, "") + ` - ${suffix}.pdf`;
  const target = await savePdfDialog(suggested);
  if (!target) return;
  try {
    const fv: FormFieldValue[] = [...formValues.entries()].map(([name, value]) => ({ name, value }));
    await flattenPdf(displayFilePath ?? filePath, target, store.getAll(), viewer.rotation, fv);
    showToast(splitPath(target)[0], false, {
      lead: t.flattenDone ?? "Flattened copy saved.",
      action: { label: t.toastShowInFolder ?? "Show in folder", run: () => void runOrReport(() => showInFolder(target), msg => showToast(msg, true)) },
    });
  } catch (err: unknown) {
    const msg = errorText(err);
    showToast(msg.includes("FLATTEN_UNSAFE") ? (t.flattenUnsafe ?? msg) : msg, true, {
      lead: t.flattenFailed ?? "Could not flatten the PDF.",
    });
  }
}

// ── Compress handler ──────────────────────────────────────────────────────────

compressModal.onConfirm(async (level) => {
  if (!filePath) return;
  const out = await savePdfDialog(filePath);
  if (!out) return;
  try {
    const result = await compressPdf(filePath, out, level);
    const fromMB = (result.originalBytes   / 1_048_576).toFixed(1);
    const toMB   = (result.compressedBytes / 1_048_576).toFixed(1);
    const pct    = result.originalBytes > 0
      ? Math.round((1 - result.compressedBytes / result.originalBytes) * 100)
      : 0;
    showToast(`Compressed: ${fromMB} MB \u2192 ${toMB} MB (${pct}% smaller)`);
  } catch (err) {
    showToast(`Compression failed: ${err}`, true);
  }
});

// ── Page manager handler ─────────────────────────────────────────────────────

pageManagerModal.onConfirm(async (operations) => {
  if (!filePath) return;
  const hasChanges = operations.some(op => op.delete || op.rotation !== 0);
  if (!hasChanges) return;
  try {
    const originalPath = filePath;
    const tmp  = await tempDir();
    const base = await basename(filePath);
    const tmpPath = `${tmp}pdf-rider-pages-${base}`;

    const fv: FormFieldValue[] = [...formValues.entries()].map(([name, value]) => ({ name, value }));
    // Skip the annotation-burn pass when there's nothing to burn. lopdf 0.39's
    // full-rewrite save mangles content streams of PDFs that use object streams
    // (iLovePDF / Acrobat output), so we feed modifyPages straight from the
    // source file in that case. modifyPages uses incremental updates and is safe.
    const hasMutations = store.getAll().length > 0 || viewer.rotation !== 0 || fv.length > 0;
    if (hasMutations) {
      await saveAnnotatedPdf(displayFilePath ?? filePath, tmpPath, store.getAll(), viewer.rotation, fv);
      await modifyPages(tmpPath, tmpPath, operations);
    } else {
      await modifyPages(displayFilePath ?? filePath, tmpPath, operations);
    }
    await loadPdf(tmpPath);
    filePath = originalPath;
    refreshDocName();
    if (!displayFilePath) displayFilePath = tmpPath;
    setDirty(true);
    showToast("Pages updated.");
  } catch (err) {
    showToast(`Page modification failed: ${err}`, true);
  }
});

splitModal.onConfirm(async (req) => {
  if (!filePath) return;
  const t = getTranslations(settingsModal.getSettings().language);
  try {
    const dir = await pickDirectoryDialog();
    if (!dir) return;
    const fullName = await basename(filePath);
    const stem = fullName.replace(/\.pdf$/i, "");
    const created = await splitPdf(filePath, dir, stem, req.ranges);
    const tmpl = t.splitDoneToast ?? "Split into {n} file(s) in {dir}";
    showToast(tmpl.replace("{n}", String(created.length)).replace("{dir}", dir));
  } catch (err) {
    const tmpl = t.splitFailedToast ?? "Split failed: {err}";
    showToast(tmpl.replace("{err}", String(err)), true);
  }
});

// ── Merge ─────────────────────────────────────────────────────────────────────

/** Opens the merge dialog, starting with the open document (as saved on disk). */
function openMergeModal(): void {
  const t = getTranslations(settingsModal.getSettings().language);
  const note = filePath && isDirty
    ? (t.mergeUnsavedNote ?? "Unsaved changes to {name} are not included. Save them first to merge them.")
        .replace("{name}", fileNameOf(filePath))
    : null;
  mergeModal.open(filePath ? [filePath] : [], note, filePath);
}

mergeModal.setConfirmHandler(async (paths) => {
  const t = getTranslations(settingsModal.getSettings().language);
  const out = await savePdfDialog(defaultMergedName(paths));
  if (!out) return false;
  let pages: number;
  try {
    pages = await mergePdfs(paths, out);
  } catch (err) {
    const tmpl = t.mergeFailedToast ?? "Merge failed: {err}";
    showToast(tmpl.replace("{err}", errorText(err)), true);
    return false;
  }
  const tmpl = t.mergeDoneToast ?? "Merged {files} files ({pages} pages) into {name}";
  showToast(tmpl
    .replace("{files}", String(paths.length))
    .replace("{pages}", String(pages))
    .replace("{name}", fileNameOf(out)));
  // Show the result; the current document goes through the usual unsaved-changes prompt.
  if (await confirmUnsaved()) await loadPdf(out);
  return true;
});

document.getElementById("welcome-merge-btn")?.addEventListener("click", () => openMergeModal());

printModal.setPageSource({
  size: (n) => viewer.pageSizeForPrint(n),
  render: (n, widthPx) => viewer.renderPageForPreview(n, widthPx),
});

printModal.onConfirm(async (settings) => {
  if (!viewer.isLoaded() || !filePath) return;
  try {
    if (isPdfPrinter(settings.printerName)) {
      const out = await savePdfDialog(filePath);
      if (!out) return;
      try {
        await extractPdfPages(filePath, out, settings.pageRange);
      } catch (err) {
        showToast(`Could not save the PDF to ${out}: ${errorText(err)}. Check that the folder exists and is writable, and that the file is not open in another program.`, true);
        return;
      }
      showToast("PDF saved.");
    } else {
      // Rasterise and print in-process: handing the file to the shell's
      // "printto" verb fails when the default PDF app (e.g. Edge, the
      // Windows 10 default) registers no print verbs.
      let pages: string[];
      try {
        pages = await viewer.renderPagesForPrint(settings.pageRange, 200);
      } catch (err) {
        showToast(`Print failed: the pages could not be rendered (${errorText(err)}). Try printing fewer pages at a time.`, true);
        return;
      }
      await printPages(pages, settings.printerName, settings.copies, settings.fitMode);
      showToast("Sent to printer.");
    }
  } catch (err) {
    if (isPrintCancelled(err)) showToast("Printing cancelled.");
    else showToast(`Print failed: ${errorText(err)}`, true);
  }
});

// ── Slideshow ─────────────────────────────────────────────────────────────────

function openSlideshowModal(from: "first" | "current"): void {
  if (!viewer.isLoaded() || slideshow.isActive()) return;
  slideshowModal.open(viewer.currentPage, from);
}

slideshowModal.onConfirm(req => {
  const doc = viewer.document;
  if (!doc) return;
  void slideshow.start({
    doc,
    rotation: viewer.rotation,
    annotationsFor: page => store.getForPage(page),
    formValues,
  }, req);
});

// Back in the viewer on the page the slideshow ended on.
slideshow.onExit(page => {
  if (viewer.isLoaded()) viewer.goToPage(page, "instant");
});

// ── Welcome screen ────────────────────────────────────────────────────────────

document.getElementById("welcome-open-btn")?.addEventListener("click", async () => {
  await openFile();
});

// ── Toolbar events ────────────────────────────────────────────────────────────

toolbar.on(async (e) => {
  switch (e.type) {
    case "open":
      if (await confirmUnsaved()) await openFile();
      break;

    case "save":
      await saveFile(false);
      break;

    case "save-as":
      await saveFile(true);
      break;

    case "flatten":
      await flattenFile();
      break;

    case "compress":
      if (filePath) compressModal.open();
      break;

    case "rotate":
      if (viewer.isLoaded()) {
        await viewer.rotate();
        setDirty(true);
      }
      break;

    case "pages":
      openPages();
      break;

    case "split":
      openSplit();
      break;

    case "merge":
      openMergeModal();
      break;

    case "zoom-in":
    case "zoom-out":
      if (viewer.isLoaded()) {
        fitMode = "none"; toolbar.updateFitMode(fitMode);
        await viewer.setScale(snapZoom(viewer.scale, e.type === "zoom-in" ? 1 : -1));
        toolbar.updateZoom(viewer.scale);
      }
      break;

    case "zoom-set":
      if (viewer.isLoaded()) {
        fitMode = "none"; toolbar.updateFitMode(fitMode);
        await viewer.setScale(e.scale);
        toolbar.updateZoom(viewer.scale);
      }
      break;

    case "fit-width":
      if (viewer.isLoaded()) {
        fitMode = fitMode === "fit-width" ? "none" : "fit-width";
        toolbar.updateFitMode(fitMode);
        if (fitMode === "fit-width") await applyFitMode();
      }
      break;

    case "fit-height":
      if (viewer.isLoaded()) {
        fitMode = fitMode === "fit-height" ? "none" : "fit-height";
        toolbar.updateFitMode(fitMode);
        if (fitMode === "fit-height") await applyFitMode();
      }
      break;

    case "page-prev":
      if (viewer.isLoaded()) viewer.goToPage(viewer.currentPage - viewer.columnCount);
      break;

    case "page-next":
      if (viewer.isLoaded()) viewer.goToPage(viewer.currentPage + viewer.columnCount);
      break;

    case "page-goto":
      if (viewer.isLoaded()) viewer.goToPage(e.page);
      break;

    case "tool-change":
      toolState.tool = e.tool;
      for (const pv of viewer.pageViews) pv.overlay.setTool(e.tool);
      editingTextAnn  = null;
      editingShapeAnn = null;
      if (e.tool === "text") {
        toolbar.showTextStyles(toolState);
        toolbar.hideShapeStyles();
      } else if (e.tool === "rect" || e.tool === "circle") {
        toolbar.showShapeStyles(toolState);
        toolbar.hideTextStyles();
      } else {
        toolbar.hideTextStyles();
        toolbar.hideShapeStyles();
      }
      break;

    case "style-change":
      Object.assign(toolState, e.style);
      for (const pv of viewer.pageViews) pv.overlay.setStyle(toolState);
      if (editingTextAnn) {
        const pv = viewer.pageViews.find(p => p.pageNum === editingTextAnn!.page);
        pv?.overlay.applyTextAnnotationStyle(editingTextAnn, e.style);
        setDirty(true);
      } else if (editingShapeAnn) {
        const pv = viewer.pageViews.find(p => p.pageNum === editingShapeAnn!.page);
        pv?.overlay.applyShapeAnnotationStyle(editingShapeAnn, e.style.color, e.style.strokeWidth);
        setDirty(true);
      }
      break;

    case "layer-change": {
      const ann = editingTextAnn ?? editingShapeAnn;
      if (ann) {
        if (e.dir === "front") store.bringToFront(ann);
        else store.sendToBack(ann);
        const pv = viewer.pageViews.find(p => p.pageNum === ann.page);
        pv?.overlay.reorderTextAnnotation(ann, e.dir);
        setDirty(true);
      }
      break;
    }

    case "signature":
      sigModal.open();
      break;

    case "print":
      openPrint();
      break;

    case "settings":
      void openSettings();
      break;

    case "annotate-done":
      setAnnotationMode(false);
      break;

    case "slideshow":
      openSlideshowModal(e.from);
      break;

    case "undo":
      undo();
      break;

    case "redo":
      redo();
      break;
  }
});

// ── Keyboard shortcuts ────────────────────────────────────────────────────────

async function zoomBy(dir: 1 | -1 | 0): Promise<void> {
  if (!viewer.isLoaded()) return;
  fitMode = "none"; toolbar.updateFitMode(fitMode);
  await viewer.setScale(dir === 0 ? CSS_UNITS : snapZoom(viewer.scale, dir));
  toolbar.updateZoom(viewer.scale);
}

function undo(): void {
  const prev = history.undo(store.getAll());
  if (prev) { store.replaceAll(prev); syncAllPageOverlays(); setDirty(true); }
}

function redo(): void {
  const next = history.redo(store.getAll());
  if (next) { store.replaceAll(next); syncAllPageOverlays(); setDirty(true); }
}

async function runShortcut(action: ShortcutAction): Promise<void> {
  switch (action) {
    case "slideshow-first":
    case "slideshow-current":
      if (!slideshowModal.isOpen()) openSlideshowModal(action === "slideshow-current" ? "current" : "first");
      break;
    case "undo": undo(); break;
    case "redo": redo(); break;
    case "open": if (await confirmUnsaved()) await openFile(); break;
    case "save-as": await saveFile(true); break;
    case "save": await saveFile(false); break;
    case "print": openPrint(); break;
    case "compress": if (filePath) compressModal.open(); break;
    case "zoom-in": await zoomBy(1); break;
    case "zoom-out": await zoomBy(-1); break;
    case "zoom-reset": await zoomBy(0); break;
    case "page-next": viewer.goToPage(viewer.currentPage + viewer.columnCount); break;
    case "page-prev": viewer.goToPage(viewer.currentPage - viewer.columnCount); break;
  }
}

document.addEventListener("keydown", async (e) => {
  // F5 / Shift+F5 work even in a text field (F5 would reload WebView2).
  const typing = isTyping(document.activeElement);
  const action = typing ? globalShortcutFor(e) : shortcutFor(e);
  if (!action) return;
  // Page keys only act (and only swallow the key) with a document open.
  if ((action === "page-next" || action === "page-prev") && !viewer.isLoaded()) return;
  e.preventDefault();
  await runShortcut(action);
});

// ── Tool rail ─────────────────────────────────────────────────────────────────

/** Back to the document: closes any sheet, Settings and Manage pages (asking before dropping page changes). */
async function leavePages(): Promise<boolean> {
  if (!(await confirmDiscardPages())) return false;
  Sheet.closeCurrent();
  settingsModal.close(false);
  pageManagerModal.close();
  return true;
}

function setAnnotationMode(on: boolean): void {
  toolbar.setAnnotationMode(on);
  rail.setActive(on ? "annotate" : "read");
}

function openPrint(): void {
  if (viewer.isLoaded()) printModal.open(viewer.pageCount, viewer.currentPage);
}

function openSplit(): void {
  const doc = viewer.document;
  if (!viewer.isLoaded() || !filePath || !doc) return;
  const stem = splitPath(filePath)[0].replace(/\.pdf$/i, "");
  splitModal.open(viewer.pageCount, stem, page => renderPageThumbnail(doc, page, 30));
}

// The rail shows which tool's sheet is open, then goes back to Read or Annotate.
const SHEET_TOOLS: Record<string, RailTool> = {
  "signature-modal": "sign",
  "merge-modal": "merge",
  "split-modal": "split",
  "compress-modal": "compress",
  "print-modal": "print",
  "slideshow-modal": "present",
};
function restoreRail(): void {
  rail.setActive(pageManagerModal.isOpen() ? "pages" : toolbar.annotationMode ? "annotate" : "read");
}

/** Manage pages has rotations or deletions not applied yet: ask before dropping them. */
async function confirmDiscardPages(): Promise<boolean> {
  if (!pageManagerModal.isOpen() || !pageManagerModal.hasChanges()) return true;
  try {
    return await ask("Discard the changes to the pages?", { title: "Manage pages", kind: "warning" });
  } catch {
    return window.confirm("Discard the changes to the pages?"); // browser preview
  }
}

document.addEventListener("sheet-change", (e: Event) => {
  const { id, open } = (e as CustomEvent<{ id: string; open: boolean }>).detail;
  const tool = SHEET_TOOLS[id];
  if (!tool) return;
  if (open) {
    // A sheet sits beside the document, or beside Manage pages (whose pending
    // changes stay); Settings gives way. Focus is already in the sheet.
    settingsModal.close(false);
    rail.setActive(tool);
  } else if (rail.current === tool) {
    restoreRail();
  }
});

// Manage pages and Settings take over the work area; the rail stays.
function openPages(): void {
  if (!viewer.isLoaded() || !viewer.document) return;
  if (pageManagerModal.isOpen()) { rail.setActive("pages"); return; } // keep its pending changes
  Sheet.closeCurrent();
  settingsModal.close(false);
  void pageManagerModal.open(viewer.document, viewer.pageCount);
  rail.setActive("pages");
}

async function openSettings(): Promise<void> {
  if (!(await confirmDiscardPages())) return;
  Sheet.closeCurrent();
  pageManagerModal.close();
  settingsModal.open();
  rail.setActive("settings");
}

pageManagerModal.onClose(() => { if (rail.current === "pages") restoreRail(); });
settingsModal.onClose(() => { if (rail.current === "settings") restoreRail(); });

rail.onSelect((tool: RailTool) => {
  switch (tool) {
    case "read":
      void leavePages().then(ok => { if (ok) setAnnotationMode(false); else rail.setActive("pages"); });
      break;
    case "annotate":
      void leavePages().then(ok => { if (ok) setAnnotationMode(!toolbar.annotationMode); else rail.setActive("pages"); });
      break;
    case "sign": sigModal.open(); break;
    case "pages": openPages(); break;
    case "split": openSplit(); break;
    case "merge": openMergeModal(); break;
    case "compress": if (filePath) compressModal.open(); break;
    case "print": openPrint(); break;
    case "present": openSlideshowModal("first"); break;
    case "settings": void openSettings(); break;
  }
});

// ── Signature events ──────────────────────────────────────────────────────────

// Floating signature preview that follows the cursor during placement
const sigPreview = document.createElement("img");
sigPreview.className = "sig-preview";
document.body.appendChild(sigPreview);

function showSigPreview(b64: string): void {
  sigPreview.src = `data:image/png;base64,${b64}`;
  sigPreview.style.display = "block";
}

function hideSigPreview(): void {
  sigPreview.style.display = "none";
  sigPreview.src = "";
}

document.addEventListener("mousemove", (e: MouseEvent) => {
  if (!pendingSignature) return;
  sigPreview.style.left = `${e.clientX}px`;
  sigPreview.style.top  = `${e.clientY}px`;
});

sigModal.onSignatureReady((imageData: string, width: number, height: number, vector?: SignatureVector) => {
  pendingSignature = imageData;
  pendingSignatureVector = vector;
  pendingSignatureSize = signatureStampSize(width, height);
  showSigPreview(imageData);
  document.getElementById("viewer-scroll")!.style.cursor = "none";
  showToast("Click on the page to place your signature. Press Esc to cancel.");
});

// Click on a page wrapper to place signature
document.getElementById("viewer-scroll")!.addEventListener("click", (e: MouseEvent) => {
  if (!pendingSignature) return;
  const wrapper = (e.target as HTMLElement).closest(".page-wrapper") as HTMLElement | null;
  if (!wrapper) return;

  const pageNum = parseInt(wrapper.dataset.page ?? "0");
  const pv = viewer.pageViews.find(p => p.pageNum === pageNum);
  if (!pv) return;

  const rect = wrapper.getBoundingClientRect();
  const x = e.clientX - rect.left;
  const y = e.clientY - rect.top;

  history.push(store.getAll());
  const ann = pv.overlay.placeSignature(x, y, pendingSignature, pendingSignatureSize.width, pendingSignatureSize.height, pendingSignatureVector);
  store.add(ann);
  setDirty(true);

  pendingSignature = null;
  hideSigPreview();
  document.getElementById("viewer-scroll")!.style.cursor = "";
  toolbar.clearActiveTool();
});

// ── Context menu ──────────────────────────────────────────────────────────────

const ctxMenu    = document.getElementById("ctx-menu")!;
const ctxCopyBtn = document.getElementById("ctx-copy") as HTMLButtonElement;

document.addEventListener("contextmenu", (e: MouseEvent) => {
  e.preventDefault();
  const sel = window.getSelection()?.toString() ?? "";
  ctxCopyBtn.disabled = sel.length === 0;
  ctxMenu.style.left = `${e.clientX}px`;
  ctxMenu.style.top  = `${e.clientY}px`;
  ctxMenu.classList.remove("hidden");
});

ctxCopyBtn.addEventListener("click", async () => {
  const text = window.getSelection()?.toString() ?? "";
  if (text) await navigator.clipboard.writeText(text);
  ctxMenu.classList.add("hidden");
});

document.addEventListener("mousedown", (e: MouseEvent) => {
  if (!ctxMenu.contains(e.target as Node)) ctxMenu.classList.add("hidden");
});

// ── Escape / zoom keyboard shortcuts (window-level) ──────────────────────────

window.addEventListener("keydown", async (e: KeyboardEvent) => {
  if (e.ctrlKey && (e.key === "+" || e.key === "=" || e.key === "-")) {
    // Already zoomed by the shortcut handler (it runs first, on document):
    // only zoom here when a text field had focus. Zooming twice skipped a step.
    if (e.defaultPrevented || !viewer.isLoaded()) return;
    e.preventDefault();
    fitMode = "none"; toolbar.updateFitMode(fitMode);
    await viewer.setScale(snapZoom(viewer.scale, e.key === "-" ? -1 : 1));
    toolbar.updateZoom(viewer.scale);
    return;
  }
  if (e.key !== "Escape") return;
  const handled = e.defaultPrevented; // a menu, Manage pages or Settings took it
  if (pendingSignature) {
    pendingSignature = null;
    hideSigPreview();
    document.getElementById("viewer-scroll")!.style.cursor = "";
    showToast("Signature placement cancelled.");
  } else if (toolState.tool !== "select") {
    toolState.tool = "select";
    for (const pv of viewer.pageViews) pv.overlay.setTool("select");
    toolbar.clearActiveTool();
    editingTextAnn  = null;
    editingShapeAnn = null;
    toolbar.hideTextStyles();
    toolbar.hideShapeStyles();
  } else if (!handled && Sheet.isAnyOpen()) {
    // Esc closes the open sheet even when focus is outside it (e.g. on the document).
    Sheet.closeCurrent(true);
  }
});

// ── Ctrl+wheel zoom ───────────────────────────────────────────────────────────

document.getElementById("viewer-scroll")!.addEventListener("wheel", async (e: WheelEvent) => {
  if (!e.ctrlKey || !viewer.isLoaded()) return;
  e.preventDefault();
  fitMode = "none"; toolbar.updateFitMode(fitMode);
  await viewer.setScale(snapZoom(viewer.scale, e.deltaY < 0 ? 1 : -1));
  toolbar.updateZoom(viewer.scale);
}, { passive: false });

// ── Drag-drop ─────────────────────────────────────────────────────────────────

/** Shows what dropping will do: open the file, or merge several. */
function showDropOverlay(paths: string[]): void {
  const t = tr();
  const pdfs = paths.filter(p => p.toLowerCase().endsWith(".pdf"));
  const merging = mergeModal.isOpen() || pdfs.length >= 2;
  document.getElementById("drop-file")!.textContent = pdfs.length >= 2
    ? plural(t, "mergeFilesOne", "mergeFilesOther", pdfs.length)
    : splitPath(paths[0] ?? "")[0];
  document.getElementById("drop-title")!.textContent = merging
    ? (mergeModal.isOpen() ? t.dropAddTitle : t.mergeTitle) ?? ""
    : t.dropTitle ?? "";
  document.getElementById("drop-sub")!.textContent = merging ? "" : t.dropSub ?? "";
  document.getElementById("drop-overlay")!.classList.remove("hidden");
}

function hideDropOverlay(): void {
  document.getElementById("drop-overlay")!.classList.add("hidden");
}

(async () => {
  try {
    await appWindow.onDragDropEvent(async (event) => {
      if (event.payload.type === "enter") {
        if (!slideshow.isActive()) showDropOverlay(event.payload.paths);
      } else if (event.payload.type === "leave") {
        hideDropOverlay();
      } else if (event.payload.type === "drop") {
        hideDropOverlay();
        if (slideshow.isActive()) return; // the slideshow keeps showing its document
        if (mergeModal.isOpen()) {
          // Files dropped while merging are added to the list.
          const pdfs = event.payload.paths.filter((p: string) => p.toLowerCase().endsWith(".pdf"));
          if (pdfs.length > 0) mergeModal.addFiles(pdfs);
          if (pdfs.length < event.payload.paths.length) showToast("Only PDF files can be merged.", true);
          return;
        }
        const pdfs = event.payload.paths.filter((p: string) => p.toLowerCase().endsWith(".pdf"));
        if (pdfs.length >= 2) {
          // Several PDFs: merge them (the open document is not replaced).
          mergeModal.open(pdfs);
          if (pdfs.length < event.payload.paths.length) showToast("Only PDF files can be merged.", true);
          return;
        }
        const pdfPath = pdfs[0];
        if (pdfPath) {
          if (await confirmUnsaved()) void loadPdf(pdfPath);
        } else if (event.payload.paths.length > 0) {
          showToast("Only PDF files can be opened.", true);
        }
      }
    });
  } catch {
    // Fallback for dev server / browser preview
  }
})();
