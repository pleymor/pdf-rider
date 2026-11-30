// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import indexHtml from "../../index.html?raw";
import { TitleBar, type WindowControls } from "../titlebar";

/** The title bar's markup, taken from index.html so the test follows the real page. */
function mount(): void {
  const doc = new DOMParser().parseFromString(indexHtml, "text/html");
  document.body.innerHTML = "";
  document.body.appendChild(document.importNode(doc.getElementById("titlebar")!, true));
}

class FakeWindow implements WindowControls {
  calls: string[] = [];
  titles: string[] = [];
  maximized = false;
  private resized: (() => void)[] = [];
  async minimize() { this.calls.push("minimize"); }
  async toggleMaximize() {
    this.calls.push("toggleMaximize");
    this.maximized = !this.maximized;
    this.resized.forEach(cb => cb());
  }
  async close() { this.calls.push("close"); }
  async isMaximized() { return this.maximized; }
  async onResized(cb: () => void) { this.resized.push(cb); return () => {}; }
  async setTitle(t: string) { this.titles.push(t); }
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const flush = () => new Promise(r => setTimeout(r, 0));

describe("TitleBar", () => {
  let win: FakeWindow;
  let bar: TitleBar;

  beforeEach(async () => {
    mount();
    win = new FakeWindow();
    bar = new TitleBar(win);
    await flush();
  });

  it("minimizes, maximizes and closes the window from the caption buttons", async () => {
    $("#caption-min").click();
    $("#caption-max").click();
    $("#caption-close").click();
    await flush();
    expect(win.calls).toEqual(["minimize", "toggleMaximize", "close"]);
  });

  it("closes through close(), so the unsaved-changes guard still runs", async () => {
    $("#caption-close").click();
    await flush();
    expect(win.calls).toEqual(["close"]);
    expect(win.calls).not.toContain("destroy");
  });

  it("switches the maximize button to restore while maximized", async () => {
    const max = $<HTMLButtonElement>("#caption-max");
    expect(max.dataset["state"]).toBe("normal");
    expect(max.title).toBe("Maximize (Win+Z: snap layouts)");
    max.click();
    await flush(); await flush();
    expect(max.dataset["state"]).toBe("maximized");
    expect(max.getAttribute("aria-label")).toBe("Restore");
    max.click();
    await flush(); await flush();
    expect(max.dataset["state"]).toBe("normal");
    expect(max.getAttribute("aria-label")).toBe("Maximize");
  });

  it("shows the file name and folder, and names the window after the file", async () => {
    bar.setDocument("C:\\Users\\Camille\\Documents\\Riverside annual report.pdf");
    await flush();
    expect($("#docname").textContent).toBe("Riverside annual report.pdf · Documents");
    expect($("#docname b").textContent).toBe("Riverside annual report.pdf");
    expect(win.titles.at(-1)).toBe("Riverside annual report.pdf - PDF Rider");
    bar.setDocument(null);
    await flush();
    expect($("#docname").textContent).toBe("");
    expect(win.titles.at(-1)).toBe("PDF Rider");
  });

  it("keeps the empty parts of the bar draggable, never the controls", () => {
    for (const sel of ["#titlebar", "#titlebar .tb-brand", "#docname"]) {
      expect($(sel).hasAttribute("data-tauri-drag-region"), sel).toBe(true);
    }
    for (const b of document.querySelectorAll("#titlebar button")) {
      expect(b.hasAttribute("data-tauri-drag-region"), b.id).toBe(false);
    }
  });

  it("labels the caption buttons for screen readers and translates them", () => {
    expect($("#caption-min").getAttribute("aria-label")).toBe("Minimize");
    expect($("#caption-close").getAttribute("aria-label")).toBe("Close");
    bar.applyTranslations({ captionMinimize: "Réduire", captionMaximize: "Agrandir", captionRestore: "Restaurer", captionClose: "Fermer" });
    expect($("#caption-min").getAttribute("aria-label")).toBe("Réduire");
    expect($("#caption-max").getAttribute("aria-label")).toBe("Agrandir");
    expect($("#caption-close").getAttribute("title")).toBe("Fermer");
  });
});
