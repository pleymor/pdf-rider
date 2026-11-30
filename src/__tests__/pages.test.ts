// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import indexHtml from "../../index.html?raw";
import { SettingsModal, LANGUAGES, type AppSettings } from "../settings";
import { PageManagerModal } from "../page-manager";
import { getTranslations } from "../i18n";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PageOperation } from "../tauri-bridge";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const $$ = <T extends HTMLElement>(sel: string) => Array.from(document.querySelectorAll<T>(sel));

function mountApp(): void {
  const doc = new DOMParser().parseFromString(indexHtml, "text/html");
  document.body.innerHTML = "";
  document.body.appendChild(document.importNode(doc.getElementById("app")!, true));
}

describe("Settings page", () => {
  let settings: SettingsModal;
  let changes: AppSettings[];

  beforeEach(() => {
    localStorage.clear();
    mountApp();
    settings = new SettingsModal();
    changes = [];
    settings.onChange(s => changes.push(s));
  });

  it("lists every language under its own name", () => {
    const options = $$<HTMLOptionElement>("#settings-lang option");
    expect(options.map(o => o.textContent)).toEqual(LANGUAGES.map(l => l.native));
    expect(options.find(o => o.value === "de")?.lang).toBe("de");
  });

  it("picks the theme from the three cards", () => {
    expect($$<HTMLInputElement>("input[name='settings-theme']").map(r => r.value)).toEqual(["auto", "light", "dark"]);
    const dark = $<HTMLInputElement>("input[name='settings-theme'][value='dark']");
    dark.checked = true;
    dark.dispatchEvent(new Event("change"));
    expect(changes.at(-1)?.theme).toBe("dark");
  });

  it("takes over the work area and gives it back on Esc, focus included", () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    settings.open();
    expect(settings.isOpen()).toBe(true);
    expect($("#app").classList.contains("page-open")).toBe(true);
    $("#settings-modal").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(settings.isOpen()).toBe(false);
    expect($("#app").classList.contains("page-open")).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it("can close without taking focus back, when something else takes it", () => {
    const opener = document.createElement("button");
    const other = document.createElement("button");
    document.body.append(opener, other);
    opener.focus();
    settings.open();
    other.focus();
    settings.close(false);
    expect(document.activeElement).toBe(other);
  });
});

describe("Manage pages", () => {
  // Thumbnails never finish rendering here: only the page logic is tested.
  const fakeDoc = { getPage: () => new Promise(() => {}) } as unknown as PDFDocumentProxy;
  let pm: PageManagerModal;
  let applied: PageOperation[][];

  beforeEach(async () => {
    mountApp();
    pm = new PageManagerModal();
    pm.applyTranslations(getTranslations("en"));
    applied = [];
    pm.onConfirm(ops => applied.push(ops));
    await pm.open(fakeDoc, 3);
  });

  const cards = () => $$(".page-thumbnail-card");
  const click = (i: number, init: MouseEventInit = {}) =>
    cards()[i].querySelector(".page-thumbnail-canvas-wrapper")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, ...init }));
  const bar = (label: string) => $$<HTMLButtonElement>(".pm-bar button").find(b => b.textContent === label)!;

  it("opens in the work area, beside the rail", () => {
    expect($("#work .pm-page")).toBeTruthy();
    expect(pm.isOpen()).toBe(true);
    expect($("#app").classList.contains("page-open")).toBe(true);
  });

  it("counts the selection and acts on it from the bar", () => {
    expect($(".pm-count").textContent).toBe("0 of 3 selected");
    expect(bar("Rotate").disabled).toBe(true);
    click(0);
    click(2, { ctrlKey: true });
    expect($(".pm-count").textContent).toBe("2 of 3 selected");
    expect(cards().map(c => c.getAttribute("aria-selected"))).toEqual(["true", "false", "true"]);
    bar("Rotate").click();
    expect($(".pm-pending").textContent).toBe("2 changes waiting: page 1 rotated, page 3 rotated.");
  });

  it("tags rotated and deleted pages with words, not colour alone", () => {
    click(1);
    bar("Rotate").click();
    expect(cards()[1].querySelector(".pm-tag")!.textContent).toBe("90°");
    bar("Delete").click();
    expect(cards()[1].querySelector(".pm-tag")!.textContent).toBe("Delete");
    expect(cards()[1].classList.contains("deleted")).toBe(true);
    expect($(".pm-pending").textContent).toBe("1 change waiting: page 2 deleted.");
  });

  it("never deletes the last page", () => {
    click(0);
    click(2, { shiftKey: true });
    expect(bar("Delete").disabled).toBe(true);
  });

  it("says whether there are pending changes", () => {
    expect(pm.hasChanges()).toBe(false);
    click(0);
    bar("Rotate").click();
    expect(pm.hasChanges()).toBe(true);
  });

  it("applies the operations, or discards them", () => {
    click(0);
    bar("Rotate").click();
    $$<HTMLButtonElement>(".pm-footer button").find(b => b.textContent === "Apply changes")!.click();
    expect(applied).toEqual([[
      { page: 1, rotation: 90, delete: false },
      { page: 2, rotation: 0, delete: false },
      { page: 3, rotation: 0, delete: false },
    ]]);
    expect(pm.isOpen()).toBe(false);
  });
});
