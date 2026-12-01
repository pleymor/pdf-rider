// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import indexHtml from "../../index.html?raw";
import { Toolbar, type ToolbarEvent, COLOR_PRESETS } from "../toolbar";
import { getTranslations } from "../i18n";

function mount(): void {
  const doc = new DOMParser().parseFromString(indexHtml, "text/html");
  document.body.innerHTML = "";
  document.body.appendChild(document.importNode(doc.getElementById("app")!, true));
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const $$ = <T extends HTMLElement>(sel: string) => Array.from(document.querySelectorAll<T>(sel));
const key = (k: string, target: EventTarget = document.activeElement ?? document) =>
  target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
const menuBtn = (id: string) => $<HTMLButtonElement>(`.menubar-item[data-menu-id="${id}"]`);
const visibleEntries = (id: string) => $$<HTMLButtonElement>(`#menu-btn-${id} + .menu-dropdown .menu-entry`);

describe("title-bar menus", () => {
  let bar: Toolbar;
  let events: ToolbarEvent[];

  // Each Toolbar listens on document: close what a test left open.
  afterEach(() => { key("Escape", document); });

  beforeEach(() => {
    mount();
    bar = new Toolbar();
    bar.applyTranslations(getTranslations("en"));
    events = [];
    bar.on(e => events.push(e));
  });

  it("lives in the title bar as a menubar of four menus", () => {
    const menubar = $("#titlebar #menubar-row");
    expect(menubar.getAttribute("role")).toBe("menubar");
    expect($$(".menubar-item").map(b => b.textContent)).toEqual(["File", "Edit", "View", "Pages"]);
    expect($$(".menu-dropdown").every(d => d.getAttribute("role") === "menu")).toBe(true);
  });

  it("opens on click, focuses the first entry and reports it as expanded", () => {
    menuBtn("file").click();
    expect(menuBtn("file").getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement?.textContent).toContain("Open");
  });

  it("disables entries that need a document until one is loaded", () => {
    const save = visibleEntries("file").find(b => b.textContent?.includes("Save"))!;
    expect(save.disabled).toBe(true);
    bar.setLoaded(true);
    expect(save.disabled).toBe(false);
  });

  it("moves through entries and menus with the arrow keys", () => {
    bar.setLoaded(true);
    menuBtn("file").click();
    key("ArrowDown");
    expect(document.activeElement?.textContent).toMatch(/^Save/);
    key("ArrowUp");
    key("ArrowUp");
    expect(document.activeElement?.textContent).toMatch(/^Settings/);
    key("ArrowRight");
    expect(menuBtn("edit").getAttribute("aria-expanded")).toBe("true");
    expect(menuBtn("file").getAttribute("aria-expanded")).toBe("false");
    key("ArrowLeft");
    key("ArrowLeft");
    expect(menuBtn("pages").getAttribute("aria-expanded")).toBe("true");
  });

  it("closes on Escape and gives focus back to the menu button", () => {
    menuBtn("view").click();
    key("Escape");
    expect(menuBtn("view").getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(menuBtn("view"));
  });

  it("opens from the keyboard on a closed menu bar", () => {
    menuBtn("file").focus();
    key("ArrowRight");
    expect(document.activeElement).toBe(menuBtn("edit"));
    key("ArrowDown");
    expect(menuBtn("edit").getAttribute("aria-expanded")).toBe("true");
  });

  it("sends the entry's event and closes", () => {
    bar.setLoaded(true);
    menuBtn("file").click();
    visibleEntries("file").find(b => b.textContent?.startsWith("Print"))!.click();
    expect(events).toEqual([{ type: "print" }]);
    expect(menuBtn("file").getAttribute("aria-expanded")).toBe("false");
  });

  it("keeps the shortcut hints next to the entries", () => {
    expect(visibleEntries("file").map(b => b.querySelector(".shortcut")?.textContent ?? "")).toEqual(
      ["Ctrl+O", "Ctrl+S", "Ctrl+Shift+S", "", "Ctrl+Shift+E", "", "Ctrl+P", ""]);
  });
});

describe("context bar", () => {
  let bar: Toolbar;
  let events: ToolbarEvent[];

  beforeEach(() => {
    mount();
    bar = new Toolbar();
    bar.applyTranslations(getTranslations("en"));
    bar.setLoaded(true);
    events = [];
    bar.on(e => events.push(e));
  });

  const ctx = () => $("#context-toolbar");
  const visible = (el: HTMLElement) => {
    for (let e: HTMLElement | null = el; e && e !== ctx(); e = e.parentElement) if (e.style.display === "none") return false;
    return true;
  };
  const button = (label: string) =>
    $$<HTMLButtonElement>("#context-toolbar button").filter(visible)
      .find(b => b.textContent?.trim() === label || b.getAttribute("aria-label") === label)!;

  it("redraws the page flag in the new language", () => {
    bar.updatePageInfo(2, 6);
    expect($("#page-flag").textContent).toBe("Page 2 of 6");
    bar.applyTranslations(getTranslations("fr"));
    expect($("#page-flag").textContent).toBe(getTranslations("fr").pageFlag!.replace("{n}", "2").replace("{total}", "6"));
  });

  it("offers Save as… and a crimson Save in read mode", () => {
    expect(button("Save As…")).toBeTruthy();
    expect(button("Save").classList.contains("brand")).toBe(true);
    button("Save").click();
    button("Save As…").click();
    expect(events).toEqual([{ type: "save" }, { type: "save-as" }]);
  });

  it("marks unsaved changes with a dot and in the accessible name", () => {
    bar.setDirty(true);
    const save = $$<HTMLButtonElement>(".save-btn")[0];
    expect(save.classList.contains("dirty")).toBe(true);
    expect(save.getAttribute("aria-label")).toBe("Save (Unsaved changes)");
    bar.setDirty(false);
    expect(save.getAttribute("aria-label")).toBe("Save");
  });

  it("enables undo and redo from the history", () => {
    const undo = button("Undo");
    expect(undo.disabled).toBe(true);
    bar.setHistoryState(true, false);
    expect(undo.disabled).toBe(false);
    expect(button("Redo").disabled).toBe(true);
  });

  it("swaps to the annotation tools in annotate mode, with an explicit Select", () => {
    bar.setAnnotationMode(true);
    expect(ctx().dataset["mode"]).toBe("annotate");
    expect(button("Save As…")).toBeUndefined();
    expect(button("Select").getAttribute("aria-pressed")).toBe("true");
    button("Rectangle").click();
    expect(button("Rectangle").getAttribute("aria-pressed")).toBe("true");
    expect(button("Select").getAttribute("aria-pressed")).toBe("false");
    expect(events).toEqual([{ type: "tool-change", tool: "rect" }]);
  });

  it("Done asks to leave annotate mode; leaving resets the tool", () => {
    bar.setAnnotationMode(true);
    button("Done").click();
    expect(events).toEqual([{ type: "annotate-done" }]);
    bar.setAnnotationMode(false);
    expect(events.at(-1)).toEqual({ type: "tool-change", tool: "select" });
    expect(ctx().dataset["mode"]).toBe("read");
  });

  it("applies a colour preset to the current style", () => {
    bar.setAnnotationMode(true);
    bar.showTextStyles({ color: { r: 0, g: 0, b: 0 }, fontSize: 18, bold: false, italic: false, underline: false, alignment: "left" });
    const [crimson] = COLOR_PRESETS[0];
    const swatch = $<HTMLButtonElement>(`.swatch[data-color="${crimson}"]`);
    expect(swatch.getAttribute("aria-label")).toBe("Crimson");
    expect($<HTMLButtonElement>('.swatch[data-color="#000000"]').getAttribute("aria-pressed")).toBe("true");
    swatch.click();
    const last = events.at(-1)!;
    expect(last.type).toBe("style-change");
    expect(last.type === "style-change" && last.style.color).toEqual({ r: 0xb3, g: 0x13, b: 0x3d });
    expect(swatch.getAttribute("aria-pressed")).toBe("true");
  });

  it("names every icon-only control for screen readers", () => {
    bar.setAnnotationMode(true);
    bar.showTextStyles({ color: { r: 0, g: 0, b: 0 }, fontSize: 18, bold: false, italic: false, underline: false, alignment: "left" });
    bar.setAnnotationMode(false);
    for (const b of $$<HTMLButtonElement>("#context-toolbar button")) {
      const name = b.getAttribute("aria-label") ?? b.textContent?.trim();
      expect(name, b.outerHTML.slice(0, 80)).toBeTruthy();
    }
  });
});
