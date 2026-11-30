// Title-bar menus and the context bar (direction C).
//
// Menus: File, Edit, View, Pages, built from MENUS (menus.ts) into the title
// bar, with the same entries, shortcut hints and keyboard handling as before,
// plus menubar ARIA roles.
// Context bar: page navigation, zoom, fit, rotate, undo/redo, Save as… and
// Save in read mode; in annotate mode, the tools (with an explicit Select),
// colour presets, the text or shape style controls, Done and Save.

import {
  defaultToolState,
  hexToRgb,
  rgbToHex,
  type ActiveToolState,
  type TextAlignmentValue,
  type ToolKind,
  CSS_UNITS,
} from "./models";
import type { Translations } from "./i18n";
import { MENUS, type ToolbarEvent } from "./menus";
import { RIDER_EN } from "./i18n-rider";
import {
  ICON_PAGE_UP, ICON_PAGE_DOWN, ICON_ZOOM_OUT, ICON_ZOOM_IN, ICON_EDITOR_FREE_TEXT,
  ICON_RECT, ICON_CIRCLE, ICON_ALIGN_LEFT, ICON_ALIGN_CENTER, ICON_ALIGN_RIGHT,
  ICON_FIT_WIDTH, ICON_FIT_HEIGHT, ICON_ROTATE_CW,
  ICON_C_UNDO, ICON_C_REDO, ICON_C_SAVE, ICON_C_POINTER, ICON_C_BOLD, ICON_C_ITALIC,
  ICON_C_UNDERLINE, ICON_C_LAYER_UP, ICON_C_LAYER_DOWN, ICON_C_CHECK, ICON_C_STROKE_WIDTH,
} from "./icons";

export type { ToolbarEvent } from "./menus";
type EventHandler = (e: ToolbarEvent) => void;

/** Colour presets of annotate mode: [hex, translation key of its name]. */
export const COLOR_PRESETS: readonly [string, keyof Translations][] = [
  ["#b3133d", "colorCrimson"],
  ["#000000", "colorBlack"],
  ["#1f6fd1", "colorBlue"],
  ["#1e8a4c", "colorGreen"],
  ["#f2c200", "colorYellow"],
];

export class Toolbar {
  private state: ActiveToolState = defaultToolState();
  private handlers: EventHandler[] = [];

  private menuBarEl: HTMLElement;
  private contextEl: HTMLElement;

  // Menu bar state
  private activeMenuId: string | null = null;
  private dropdowns = new Map<string, HTMLElement>();
  private menuButtons = new Map<string, HTMLButtonElement>();
  private docMenuEntries: HTMLButtonElement[] = [];

  // Context bar
  private readSection!: HTMLElement;
  private annotateSection!: HTMLElement;
  private isAnnotationMode = false;
  private pageInput!: HTMLInputElement;
  private pageTotal!: HTMLSpanElement;
  private pageNavSection!: HTMLElement;
  private zoomInput!: HTMLInputElement;
  private fitWidthBtn!: HTMLButtonElement;
  private fitHeightBtn!: HTMLButtonElement;
  private _lastScale = CSS_UNITS;
  private toolBtns: Partial<Record<ToolKind, HTMLButtonElement>> = {};
  private undoBtns: HTMLButtonElement[] = [];
  private redoBtns: HTMLButtonElement[] = [];
  private saveBtns: HTMLButtonElement[] = [];
  private dirty = false;
  private t: Partial<Translations> = {};

  private _i18nText  = new Map<HTMLElement, keyof Translations>();
  private _i18nTitle = new Map<HTMLElement, keyof Translations>();

  // Style controls (annotate mode)
  private colorGroup!: HTMLElement;
  private colorPicker!: HTMLInputElement;
  private presetBtns: HTMLButtonElement[] = [];
  private textStyleSection!: HTMLElement;
  private sizeInput!: HTMLInputElement;
  private boldBtn!: HTMLButtonElement;
  private italicBtn!: HTMLButtonElement;
  private underlineBtn!: HTMLButtonElement;
  private alignBtns: HTMLButtonElement[] = [];
  private shapeStyleSection!: HTMLElement;
  private shapeStrokeInput!: HTMLInputElement;
  private textVisible = false;
  private shapeVisible = false;

  constructor() {
    this.menuBarEl = document.getElementById("menubar-row")!;
    this.contextEl = document.getElementById("context-toolbar")!;
    this.buildMenuBar();
    this.buildContextToolbar();
    this.setupMenuInteraction();
  }

  on(handler: EventHandler): void {
    this.handlers.push(handler);
  }

  applyTranslations(t: Translations): void {
    this.t = t;
    this._i18nText.forEach((key, el)  => { const v = t[key]; if (typeof v === "string") el.textContent = v; });
    this._i18nTitle.forEach((key, el) => {
      const v = t[key];
      if (typeof v !== "string") return;
      el.title = v;
      // Icon-only controls are named by their tooltip.
      if (!el.textContent?.trim() || el.tagName === "INPUT") el.setAttribute("aria-label", v);
    });
    if (t.annColorPresets) this.colorGroup.setAttribute("aria-label", t.annColorPresets);
    COLOR_PRESETS.forEach(([, key], i) => {
      const v = t[key];
      if (typeof v === "string") { this.presetBtns[i].title = v; this.presetBtns[i].setAttribute("aria-label", v); }
    });
    this.renderSave();
    if (this.lastPage) this.updatePageInfo(...this.lastPage);
  }

  private reg(el: HTMLElement, text?: keyof Translations, title?: keyof Translations): void {
    if (text)  this._i18nText.set(el, text);
    if (title) this._i18nTitle.set(el, title);
  }

  private emit(e: ToolbarEvent): void {
    this.handlers.forEach((h) => h(e));
  }

  updateZoom(scale: number): void {
    this._lastScale = scale;
    if (this.zoomInput && document.activeElement !== this.zoomInput) {
      this.zoomInput.value = `${Math.round(scale / CSS_UNITS * 100)}%`;
    }
  }

  updateFitMode(mode: "none" | "fit-width" | "fit-height"): void {
    this.setPressed(this.fitWidthBtn, mode === "fit-width");
    this.setPressed(this.fitHeightBtn, mode === "fit-height");
  }

  private lastPage: [number, number] | null = null;

  updatePageInfo(current: number, total: number): void {
    this.lastPage = [current, total];
    if (this.pageInput) { this.pageInput.value = String(current); this.pageInput.max = String(total); }
    if (this.pageTotal) this.pageTotal.textContent = `/ ${total}`;
    if (this.pageNavSection) {
      this.pageNavSection.style.display = total >= 2 ? "flex" : "none";
    }
    const flag = document.getElementById("page-flag");
    if (flag) {
      const tmpl = this.t.pageFlag ?? "Page {n} of {total}";
      flag.textContent = tmpl.replace("{n}", String(current)).replace("{total}", String(total));
      flag.hidden = total < 1;
    }
  }

  setLoaded(loaded: boolean): void {
    this.contextEl.style.display = loaded ? "flex" : "none";
    for (const btn of this.docMenuEntries) {
      btn.disabled = !loaded;
    }
  }

  /** Shows ● on Save while there are unsaved changes. */
  setDirty(dirty: boolean): void {
    this.dirty = dirty;
    this.renderSave();
  }

  setHistoryState(canUndo: boolean, canRedo: boolean): void {
    this.undoBtns.forEach(b => { b.disabled = !canUndo; });
    this.redoBtns.forEach(b => { b.disabled = !canRedo; });
  }

  get annotationMode(): boolean { return this.isAnnotationMode; }

  getStyle(): ActiveToolState {
    return { ...this.state };
  }

  showTextStyles(state: Pick<ActiveToolState, "color" | "fontSize" | "bold" | "italic" | "underline" | "alignment">): void {
    this.state.color     = { ...state.color };
    this.state.fontSize  = state.fontSize;
    this.state.bold      = state.bold;
    this.state.italic    = state.italic;
    this.state.underline = state.underline;
    this.state.alignment = state.alignment;

    this.sizeInput.value = String(state.fontSize);
    this.setPressed(this.boldBtn, state.bold);
    this.setPressed(this.italicBtn, state.italic);
    this.setPressed(this.underlineBtn, state.underline);
    this.alignBtns.forEach(b => this.setPressed(b, b.dataset["align"] === state.alignment));

    this.textVisible = true;
    this.textStyleSection.style.display = "flex";
    this.refreshColor();
  }

  hideTextStyles(): void {
    this.textVisible = false;
    this.textStyleSection.style.display = "none";
    this.refreshColor();
  }

  showShapeStyles(state: Pick<ActiveToolState, "color" | "strokeWidth">): void {
    this.state.color       = { ...state.color };
    this.state.strokeWidth = state.strokeWidth;
    this.shapeStrokeInput.value = String(state.strokeWidth);
    this.shapeVisible = true;
    this.shapeStyleSection.style.display = "flex";
    this.refreshColor();
  }

  hideShapeStyles(): void {
    this.shapeVisible = false;
    this.shapeStyleSection.style.display = "none";
    this.refreshColor();
  }

  /** Enters or leaves annotate mode (the rail's Read and Annotate tools, Done). */
  setAnnotationMode(on: boolean): void {
    if (on === this.isAnnotationMode) return;
    this.isAnnotationMode = on;
    this.contextEl.dataset["mode"] = on ? "annotate" : "read";
    this.readSection.style.display = on ? "none" : "flex";
    this.annotateSection.style.display = on ? "flex" : "none";
    if (!on) {
      this.clearActiveTool();
      this.hideTextStyles();
      this.hideShapeStyles();
    } else {
      this.markTool(this.state.tool);
    }
  }

  // ── Small builders ──────────────────────────────────────────────────────────

  private sep(): HTMLElement {
    const d = document.createElement("div");
    d.className = "vsep";
    d.setAttribute("role", "separator");
    d.setAttribute("aria-orientation", "vertical");
    return d;
  }

  private spacer(): HTMLElement {
    const d = document.createElement("div");
    d.className = "ctx-spacer";
    return d;
  }

  private group(cls: string): HTMLElement {
    const d = document.createElement("div");
    d.className = cls;
    return d;
  }

  private iconBtn(icon: string, title: string, ttKey?: keyof Translations): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ib";
    b.innerHTML = icon;
    b.title = title;
    b.setAttribute("aria-label", title);
    this.reg(b, undefined, ttKey);
    return b;
  }

  private textBtn(cls: string, icon: string, label: string, key: keyof Translations): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.innerHTML = icon;
    const span = document.createElement("span");
    span.textContent = label;
    this.reg(span, key);
    b.append(span);
    return b;
  }

  private setPressed(b: HTMLButtonElement, on: boolean): void {
    b.classList.toggle("on", on);
    b.setAttribute("aria-pressed", String(on));
  }

  // ── Menu Bar ────────────────────────────────────────────────────────────────

  private buildMenuBar(): void {
    this.menuBarEl.setAttribute("role", "menubar");
    for (const menu of MENUS) {
      const wrapper = document.createElement("div");
      wrapper.className = "menu-wrap";

      // Top-level menu button
      const menuBtn = document.createElement("button");
      menuBtn.type = "button";
      menuBtn.className = "menubar-item";
      menuBtn.dataset["menuId"] = menu.id;
      menuBtn.setAttribute("role", "menuitem");
      menuBtn.setAttribute("aria-haspopup", "menu");
      menuBtn.setAttribute("aria-expanded", "false");
      menuBtn.tabIndex = menu === MENUS[0] ? 0 : -1;
      menuBtn.id = `menu-btn-${menu.id}`;
      this.reg(menuBtn, menu.label);
      this.menuButtons.set(menu.id, menuBtn);

      // Dropdown panel (flyout)
      const dropdown = document.createElement("div");
      dropdown.className = "menu-dropdown flyout";
      dropdown.setAttribute("role", "menu");
      dropdown.setAttribute("aria-labelledby", menuBtn.id);

      for (const item of menu.items) {
        if (item === null) {
          const sep = document.createElement("div");
          sep.className = "menu-sep";
          sep.setAttribute("role", "separator");
          dropdown.append(sep);
          continue;
        }

        const entry = document.createElement("button");
        entry.type = "button";
        entry.className = "menu-entry";
        entry.setAttribute("role", "menuitem");
        entry.tabIndex = -1;

        const icon = document.createElement("span");
        icon.className = "menu-icon";
        icon.setAttribute("aria-hidden", "true");
        if (item.icon) icon.innerHTML = item.icon;

        const labelSpan = document.createElement("span");
        labelSpan.className = "menu-label";
        this.reg(labelSpan, item.label);
        entry.append(icon, labelSpan);

        if (item.shortcut) {
          const shortcutSpan = document.createElement("span");
          shortcutSpan.className = "shortcut";
          shortcutSpan.textContent = item.shortcut;
          entry.setAttribute("aria-keyshortcuts", item.shortcut.replace("−", "-").replace("Ctrl++", "Control+Plus").replace(/Ctrl/g, "Control"));
          entry.append(shortcutSpan);
        }

        const ev = item.event;
        entry.addEventListener("click", () => {
          this.closeAllMenus(false);
          this.emit(ev);
        });

        if (item.requiresDoc) {
          entry.disabled = true; // disabled until setLoaded(true)
          this.docMenuEntries.push(entry);
        }

        dropdown.append(entry);
      }

      this.dropdowns.set(menu.id, dropdown);
      wrapper.append(menuBtn, dropdown);
      this.menuBarEl.append(wrapper);
    }
  }

  private setupMenuInteraction(): void {
    // Click on menu button: toggle
    this.menuBarEl.addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest(".menubar-item") as HTMLButtonElement | null;
      if (!btn) return;
      const id = btn.dataset["menuId"]!;
      if (this.activeMenuId === id) {
        this.closeAllMenus(true);
      } else {
        this.openMenu(id);
      }
    });

    // Hover: switch when another menu is already open
    this.menuBarEl.addEventListener("mouseover", (e) => {
      if (!this.activeMenuId) return;
      const btn = (e.target as HTMLElement).closest(".menubar-item") as HTMLButtonElement | null;
      if (!btn) return;
      const id = btn.dataset["menuId"]!;
      if (id !== this.activeMenuId) {
        this.openMenu(id);
      }
    });

    // Click outside: close
    document.addEventListener("mousedown", (e) => {
      if (!this.activeMenuId) return;
      if (this.menuBarEl.contains(e.target as Node)) return;
      this.closeAllMenus(false);
    });

    // Keys on a closed menu bar: move between menus, open with Down/Enter/Space.
    this.menuBarEl.addEventListener("keydown", (e) => {
      if (this.activeMenuId) return;
      const btn = (e.target as HTMLElement).closest(".menubar-item") as HTMLButtonElement | null;
      if (!btn) return;
      const ids = Array.from(this.menuButtons.keys());
      const i = ids.indexOf(btn.dataset["menuId"]!);
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopPropagation(); // not a page turn
        const next = ids[(i + (e.key === "ArrowRight" ? 1 : ids.length - 1)) % ids.length];
        this.focusMenuButton(next);
      } else if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        e.stopPropagation();
        this.openMenu(ids[i]);
      }
    });

    // Keyboard navigation in an open menu
    document.addEventListener("keydown", (e) => {
      if (!this.activeMenuId) return;

      const dropdown = this.dropdowns.get(this.activeMenuId)!;
      const entries = Array.from(dropdown.querySelectorAll<HTMLButtonElement>(".menu-entry:not(:disabled)"));
      const currentIdx = entries.indexOf(document.activeElement as HTMLButtonElement);

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.closeAllMenus(true);
      } else if (e.key === "Tab") {
        this.closeAllMenus(false);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopImmediatePropagation();
        const next = currentIdx < entries.length - 1 ? currentIdx + 1 : 0;
        entries[next]?.focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopImmediatePropagation();
        const prev = currentIdx > 0 ? currentIdx - 1 : entries.length - 1;
        entries[prev]?.focus();
      } else if (e.key === "Home" || e.key === "End") {
        e.preventDefault();
        e.stopImmediatePropagation();
        entries[e.key === "Home" ? 0 : entries.length - 1]?.focus();
      } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopImmediatePropagation();
        const menuIds = Array.from(this.menuButtons.keys());
        const curIdx = menuIds.indexOf(this.activeMenuId!);
        const nextIdx = e.key === "ArrowRight"
          ? (curIdx + 1) % menuIds.length
          : (curIdx - 1 + menuIds.length) % menuIds.length;
        this.openMenu(menuIds[nextIdx]);
      }
    });
  }

  private focusMenuButton(id: string): void {
    for (const [mid, b] of this.menuButtons) b.tabIndex = mid === id ? 0 : -1;
    this.menuButtons.get(id)?.focus();
  }

  private openMenu(id: string): void {
    // Close previous
    if (this.activeMenuId && this.activeMenuId !== id) {
      this.dropdowns.get(this.activeMenuId)?.classList.remove("open");
      const prev = this.menuButtons.get(this.activeMenuId);
      prev?.classList.remove("open");
      prev?.setAttribute("aria-expanded", "false");
    }

    this.activeMenuId = id;
    const dropdown = this.dropdowns.get(id)!;
    const btn = this.menuButtons.get(id)!;
    dropdown.classList.add("open");
    btn.classList.add("open");
    btn.setAttribute("aria-expanded", "true");
    for (const [mid, b] of this.menuButtons) b.tabIndex = mid === id ? 0 : -1;

    // Check if dropdown overflows right edge
    requestAnimationFrame(() => {
      const rect = dropdown.getBoundingClientRect();
      if (rect.right > window.innerWidth) {
        dropdown.style.left = "auto";
        dropdown.style.right = "0";
      } else {
        dropdown.style.left = "0";
        dropdown.style.right = "auto";
      }
    });

    // Focus first enabled entry
    const first = dropdown.querySelector<HTMLButtonElement>(".menu-entry:not(:disabled)");
    first?.focus();
  }

  /** Closes the open menu; with `refocus`, focus goes back to its menu button. */
  private closeAllMenus(refocus: boolean): void {
    if (!this.activeMenuId) return;
    const id = this.activeMenuId;
    this.dropdowns.get(id)?.classList.remove("open");
    const btn = this.menuButtons.get(id);
    btn?.classList.remove("open");
    btn?.setAttribute("aria-expanded", "false");
    this.activeMenuId = null;
    if (refocus) btn?.focus();
  }

  // ── Context bar ─────────────────────────────────────────────────────────────

  private buildContextToolbar(): void {
    const ctx = this.contextEl;
    ctx.setAttribute("role", "toolbar");
    ctx.dataset["mode"] = "read";

    this.readSection = this.group("ctx-section");
    this.annotateSection = this.group("ctx-section");
    this.annotateSection.style.display = "none";
    ctx.append(this.readSection, this.annotateSection);

    this.buildReadSection(this.readSection);
    this.buildAnnotateSection(this.annotateSection);
  }

  private buildReadSection(s: HTMLElement): void {
    // Page navigation
    const prevBtn = this.iconBtn(ICON_PAGE_UP, "Previous page", "ttPagePrev");
    prevBtn.addEventListener("click", () => this.emit({ type: "page-prev" }));

    this.pageInput = document.createElement("input");
    this.pageInput.type = "number";
    this.pageInput.className = "pill-input";
    this.pageInput.value = "1";
    this.pageInput.min = "1";
    this.pageInput.setAttribute("aria-label", "Page number");
    this.reg(this.pageInput, undefined, "ctxPageNumber");
    this.pageInput.addEventListener("change", () => {
      const n = parseInt(this.pageInput.value, 10);
      if (!isNaN(n)) this.emit({ type: "page-goto", page: n });
    });

    this.pageTotal = document.createElement("span");
    this.pageTotal.className = "pill-total";
    this.pageTotal.textContent = "/ –";

    const nextBtn = this.iconBtn(ICON_PAGE_DOWN, "Next page", "ttPageNext");
    nextBtn.addEventListener("click", () => this.emit({ type: "page-next" }));

    const nav = this.group("pill page-nav");
    nav.append(prevBtn, this.pageInput, this.pageTotal, nextBtn);

    this.pageNavSection = this.group("ctx-group");
    this.pageNavSection.style.display = "none";
    this.pageNavSection.append(nav, this.sep());
    s.append(this.pageNavSection);

    // Zoom
    const zoomOut = this.iconBtn(ICON_ZOOM_OUT, "Zoom out (Ctrl+−)", "ttZoomOut");
    zoomOut.addEventListener("click", () => this.emit({ type: "zoom-out" }));

    this.zoomInput = document.createElement("input");
    this.zoomInput.type = "text";
    this.zoomInput.className = "pill-input zoom-input";
    this.zoomInput.value = "100%";
    this.zoomInput.title = "Zoom (free input)";
    this.reg(this.zoomInput, undefined, "ttZoomInput");
    this.zoomInput.addEventListener("focus", () => this.zoomInput.select());
    this.zoomInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        this.commitZoomInput();
        this.zoomInput.blur();
      } else if (e.key === "Escape") {
        this.zoomInput.value = `${Math.round(this._lastScale / CSS_UNITS * 100)}%`;
        this.zoomInput.blur();
      }
    });
    this.zoomInput.addEventListener("blur", () => {
      this.zoomInput.value = `${Math.round(this._lastScale / CSS_UNITS * 100)}%`;
    });

    const zoomIn = this.iconBtn(ICON_ZOOM_IN, "Zoom in (Ctrl++)", "ttZoomIn");
    zoomIn.addEventListener("click", () => this.emit({ type: "zoom-in" }));

    const zoom = this.group("pill zoom");
    zoom.append(zoomOut, this.zoomInput, zoomIn);

    this.fitWidthBtn = this.iconBtn(ICON_FIT_WIDTH, "Fit to width", "ttFitWidth");
    this.fitWidthBtn.setAttribute("aria-pressed", "false");
    this.fitWidthBtn.addEventListener("click", () => this.emit({ type: "fit-width" }));
    this.fitHeightBtn = this.iconBtn(ICON_FIT_HEIGHT, "Fit to height", "ttFitHeight");
    this.fitHeightBtn.setAttribute("aria-pressed", "false");
    this.fitHeightBtn.addEventListener("click", () => this.emit({ type: "fit-height" }));
    const rotateBtn = this.iconBtn(ICON_ROTATE_CW, "Rotate 90° clockwise", "ttRotate");
    rotateBtn.addEventListener("click", () => this.emit({ type: "rotate" }));

    s.append(zoom, this.fitWidthBtn, this.fitHeightBtn, rotateBtn, this.spacer());
    s.append(...this.historyButtons(), this.sep());

    const saveAs = this.textBtn("btn ghost", "", "Save As…", "btnSaveAs");
    saveAs.title = "Save PDF as…";
    this.reg(saveAs, undefined, "ttSaveAs");
    saveAs.addEventListener("click", () => this.emit({ type: "save-as" }));
    s.append(saveAs, this.saveButton());
  }

  private historyButtons(): HTMLButtonElement[] {
    const undo = this.iconBtn(ICON_C_UNDO, "Undo (Ctrl+Z)", "menuUndo");
    undo.addEventListener("click", () => this.emit({ type: "undo" }));
    const redo = this.iconBtn(ICON_C_REDO, "Redo (Ctrl+Y)", "menuRedo");
    redo.addEventListener("click", () => this.emit({ type: "redo" }));
    undo.disabled = true;
    redo.disabled = true;
    this.undoBtns.push(undo);
    this.redoBtns.push(redo);
    return [undo, redo];
  }

  private saveButton(): HTMLButtonElement {
    const b = this.textBtn("btn brand save-btn", ICON_C_SAVE, "Save", "btnSave");
    const dot = document.createElement("span");
    dot.className = "dirty-dot";
    dot.setAttribute("aria-hidden", "true");
    dot.textContent = "●";
    b.append(dot);
    b.title = "Save PDF (Ctrl+S)";
    b.addEventListener("click", () => this.emit({ type: "save" }));
    this.saveBtns.push(b);
    return b;
  }

  private renderSave(): void {
    for (const b of this.saveBtns) {
      b.classList.toggle("dirty", this.dirty);
      const label = this.t.btnSave ?? "Save";
      b.setAttribute("aria-label", this.dirty ? `${label} (${this.t.ctxUnsaved ?? "Unsaved changes"})` : label);
    }
  }

  private buildAnnotateSection(s: HTMLElement): void {
    // Tools: Select, Rectangle, Ellipse, Text
    const tools = this.group("seg tools");
    tools.setAttribute("role", "group");
    const defs: [ToolKind, string, string, keyof Translations][] = [
      ["select", ICON_C_POINTER,        "Select",    "annSelect"],
      ["rect",   ICON_RECT,             "Rectangle", "ttRect"],
      ["circle", ICON_CIRCLE,           "Circle",    "ttCircle"],
      ["text",   ICON_EDITOR_FREE_TEXT, "Text",      "ttText"],
    ];
    for (const [kind, icon, label, key] of defs) {
      const b = this.textBtn("seg-btn", icon, label, key);
      b.dataset["tool"] = kind;
      b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", () => this.setActiveTool(kind));
      this.toolBtns[kind] = b;
      tools.append(b);
    }
    s.append(tools, this.sep());

    // Colour: presets and a custom colour (text and shapes share it)
    this.colorGroup = this.group("ctx-group color-group");
    this.colorGroup.setAttribute("role", "group");
    this.colorGroup.setAttribute("aria-label", "Colour");
    for (const [hex, key] of COLOR_PRESETS) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "swatch";
      b.style.setProperty("--swatch", hex);
      b.dataset["color"] = hex;
      b.setAttribute("aria-pressed", "false");
      b.title = RIDER_EN[key as keyof typeof RIDER_EN] ?? hex;
      b.setAttribute("aria-label", b.title);
      b.addEventListener("click", () => this.pickColor(hex));
      this.presetBtns.push(b);
      this.colorGroup.append(b);
    }
    this.colorPicker = document.createElement("input");
    this.colorPicker.type = "color";
    this.colorPicker.className = "color-picker";
    this.colorPicker.title = "Custom colour";
    this.reg(this.colorPicker, undefined, "annCustomColor");
    this.colorPicker.addEventListener("input", () => this.pickColor(this.colorPicker.value));
    this.colorGroup.append(this.colorPicker);
    this.colorGroup.style.display = "none";
    s.append(this.colorGroup);

    this.buildTextStyleSection(s);
    this.buildShapeStyleSection(s);
    s.append(this.spacer());

    const [undo] = this.historyButtons();
    const done = this.textBtn("btn", ICON_C_CHECK, "Done", "annDone");
    done.addEventListener("click", () => this.emit({ type: "annotate-done" }));
    s.append(undo, done, this.saveButton());
  }

  private pickColor(hex: string): void {
    this.state.color = hexToRgb(hex);
    this.refreshColor();
    this.emitStyleChange();
  }

  private refreshColor(): void {
    const visible = this.textVisible || this.shapeVisible;
    this.colorGroup.style.display = visible ? "flex" : "none";
    const hex = rgbToHex(this.state.color).toLowerCase();
    this.colorPicker.value = hex;
    for (const b of this.presetBtns) this.setPressed(b, b.dataset["color"] === hex);
  }

  private buildTextStyleSection(container: HTMLElement): void {
    this.textStyleSection = this.group("ctx-group");
    this.textStyleSection.style.display = "none";

    // Font size
    this.sizeInput = document.createElement("input");
    this.sizeInput.type = "number";
    this.sizeInput.className = "field-input size-input";
    this.sizeInput.title = "Font size";
    this.reg(this.sizeInput, undefined, "annFontSize");
    this.sizeInput.value = String(this.state.fontSize);
    this.sizeInput.min = "6";
    this.sizeInput.max = "72";
    this.sizeInput.addEventListener("change", () => {
      const n = parseInt(this.sizeInput.value, 10);
      if (!isNaN(n) && n > 0) { this.state.fontSize = n; this.emitStyleChange(); }
    });

    // Bold / Italic / Underline
    this.boldBtn      = this.iconBtn(ICON_C_BOLD,      "Bold",      "ttBold");
    this.italicBtn    = this.iconBtn(ICON_C_ITALIC,    "Italic",    "ttItalic");
    this.underlineBtn = this.iconBtn(ICON_C_UNDERLINE, "Underline", "ttUnderline");
    ([
      [this.boldBtn,      "bold"]      as const,
      [this.italicBtn,    "italic"]    as const,
      [this.underlineBtn, "underline"] as const,
    ] as const).forEach(([b, key]) => {
      this.setPressed(b, false);
      b.addEventListener("click", () => {
        (this.state[key] as boolean) = !this.state[key];
        this.setPressed(b, this.state[key] as boolean);
        this.emitStyleChange();
      });
    });

    // Alignment
    const alignDefs: [TextAlignmentValue, string, string, keyof Translations][] = [
      ["left",   ICON_ALIGN_LEFT,   "Align left",   "ttAlignLeft"],
      ["center", ICON_ALIGN_CENTER, "Align center", "ttAlignCenter"],
      ["right",  ICON_ALIGN_RIGHT,  "Align right",  "ttAlignRight"],
    ];
    this.alignBtns = alignDefs.map(([val, icon, title, ttKey]) => {
      const b = this.iconBtn(icon, title, ttKey);
      b.dataset["align"] = val;
      this.setPressed(b, val === "left");
      b.addEventListener("click", () => {
        this.state.alignment = val;
        this.alignBtns.forEach(ab => this.setPressed(ab, ab === b));
        this.emitStyleChange();
      });
      return b;
    });

    this.textStyleSection.append(
      this.sizeInput, this.boldBtn, this.italicBtn, this.underlineBtn,
      ...this.alignBtns, ...this.layerButtons(),
    );
    container.append(this.textStyleSection);
  }

  private layerButtons(): HTMLButtonElement[] {
    const frontBtn = this.iconBtn(ICON_C_LAYER_UP,   "Bring to front", "ttBringFront");
    const backBtn  = this.iconBtn(ICON_C_LAYER_DOWN, "Send to back",   "ttSendBack");
    frontBtn.addEventListener("click", () => this.emit({ type: "layer-change", dir: "front" }));
    backBtn.addEventListener ("click", () => this.emit({ type: "layer-change", dir: "back"  }));
    return [frontBtn, backBtn];
  }

  private buildShapeStyleSection(container: HTMLElement): void {
    this.shapeStyleSection = this.group("ctx-group");
    this.shapeStyleSection.style.display = "none";

    const strokeIcon = document.createElement("span");
    strokeIcon.className = "field-icon";
    strokeIcon.setAttribute("aria-hidden", "true");
    strokeIcon.innerHTML = ICON_C_STROKE_WIDTH;

    this.shapeStrokeInput = document.createElement("input");
    this.shapeStrokeInput.type = "number";
    this.shapeStrokeInput.className = "field-input size-input";
    this.shapeStrokeInput.title = "Line width";
    this.reg(this.shapeStrokeInput, undefined, "annStrokeWidth");
    this.shapeStrokeInput.value = String(this.state.strokeWidth);
    this.shapeStrokeInput.min = "0.5";
    this.shapeStrokeInput.max = "20";
    this.shapeStrokeInput.step = "0.5";
    this.shapeStrokeInput.addEventListener("change", () => {
      const sw = parseFloat(this.shapeStrokeInput.value);
      if (!isNaN(sw) && sw > 0) { this.state.strokeWidth = sw; this.emitStyleChange(); }
    });

    this.shapeStyleSection.append(strokeIcon, this.shapeStrokeInput, ...this.layerButtons());
    container.append(this.shapeStyleSection);
  }

  // ── Shared logic ────────────────────────────────────────────────────────────

  private commitZoomInput(): void {
    const raw = this.zoomInput.value.replace("%", "").trim();
    const pct = parseFloat(raw);
    if (!isNaN(pct) && pct >= 10 && pct <= 500) {
      const scale = Math.round(pct) / 100 * CSS_UNITS;
      this._lastScale = scale;
      this.zoomInput.value = `${Math.round(scale / CSS_UNITS * 100)}%`;
      this.emit({ type: "zoom-set", scale });
    }
  }

  private emitStyleChange(): void {
    this.emit({ type: "style-change", style: this.getStyle() });
  }

  private markTool(tool: ToolKind): void {
    for (const [kind, btn] of Object.entries(this.toolBtns) as [ToolKind, HTMLButtonElement][]) {
      this.setPressed(btn, kind === tool);
    }
  }

  private setActiveTool(tool: ToolKind): void {
    this.state.tool = tool;
    this.markTool(tool);
    this.emit({ type: "tool-change", tool });
  }

  clearActiveTool(): void {
    this.state.tool = "select";
    this.markTool("select");
    this.emit({ type: "tool-change", tool: "select" });
  }
}
