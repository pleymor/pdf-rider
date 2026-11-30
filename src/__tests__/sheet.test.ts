// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { Sheet } from "../sheet";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const press = (k: string, shift = false) => {
  const ev = new KeyboardEvent("keydown", { key: k, shiftKey: shift, bubbles: true, cancelable: true });
  (document.activeElement ?? document.body).dispatchEvent(ev);
  return ev;
};

function markup(id: string): string {
  return `<aside id="${id}" class="sheet hidden" role="dialog" aria-modal="true" aria-labelledby="${id}-t">
    <h2 id="${id}-t">Title</h2>
    <button id="${id}-close">x</button>
    <input id="${id}-field" />
    <button id="${id}-off" disabled>off</button>
    <button id="${id}-primary">Go</button>
  </aside>`;
}

describe("Sheet", () => {
  let a: Sheet;
  let b: Sheet;

  beforeEach(() => {
    document.body.innerHTML = `<button id="opener">open</button>${markup("a")}${markup("b")}`;
    a = new Sheet($("#a"));
    b = new Sheet($("#b"));
    $("#opener").focus();
  });

  it("opens beside the document and moves focus into it", () => {
    a.open();
    expect(a.isOpen()).toBe(true);
    expect($("#a").classList.contains("hidden")).toBe(false);
    expect(document.activeElement).toBe($("#a-close"));
  });

  it("focuses the element it is asked to", () => {
    a.open($("#a-primary"));
    expect(document.activeElement).toBe($("#a-primary"));
  });

  it("traps Tab and Shift+Tab inside, skipping disabled controls", () => {
    a.open($("#a-primary"));
    const tab = press("Tab");
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe($("#a-close"));
    press("Tab", true);
    expect(document.activeElement).toBe($("#a-primary"));
  });

  it("lets Tab move normally between inner controls", () => {
    a.open($("#a-close"));
    expect(press("Tab").defaultPrevented).toBe(false);
  });

  it("closes on Escape without letting the key reach the app", () => {
    let reachedApp = false;
    document.addEventListener("keydown", () => { reachedApp = true; });
    a.open();
    const esc = press("Escape");
    expect(a.isOpen()).toBe(false);
    expect(esc.defaultPrevented).toBe(true);
    expect(reachedApp).toBe(false);
  });

  it("gives focus back to the control that opened it", () => {
    a.open();
    a.close();
    expect(document.activeElement).toBe($("#opener"));
  });

  it("keeps a single sheet open at a time", () => {
    a.open();
    b.open();
    expect(a.isOpen()).toBe(false);
    expect(b.isOpen()).toBe(true);
    b.close();
    expect(document.activeElement).toBe($("#opener"));
  });

  it("tells listeners when it opens and closes", () => {
    const seen: string[] = [];
    document.addEventListener("sheet-change", e => seen.push(`${(e as CustomEvent).detail.id}:${(e as CustomEvent).detail.open}`));
    let closed = 0;
    a.onClose(() => closed++);
    a.open();
    a.close();
    a.close();
    expect(seen).toEqual(["a:true", "a:false"]);
    expect(closed).toBe(1);
  });
});

describe("Sheet that cannot close yet", () => {
  it("stays open while busy: other sheets and closeCurrent wait", () => {
    document.body.innerHTML = `<button id="opener">open</button>${markup("a")}${markup("b")}`;
    let busy = true;
    const a = new Sheet($("#a"), { canClose: () => !busy });
    const b = new Sheet($("#b"));
    a.open();
    b.open();
    expect(a.isOpen()).toBe(true);
    expect(b.isOpen()).toBe(false);
    Sheet.closeCurrent();
    expect(a.isOpen()).toBe(true);
    busy = false;
    Sheet.closeCurrent();
    expect(a.isOpen()).toBe(false);
  });

  it("closes the open sheet from outside it, focus going back to its opener", () => {
    document.body.innerHTML = `<button id="opener">open</button>${markup("a")}<button id="elsewhere">x</button>`;
    const a = new Sheet($("#a"));
    $("#opener").focus();
    a.open();
    $("#elsewhere").focus();
    expect(Sheet.isAnyOpen()).toBe(true);
    Sheet.closeCurrent(true);
    expect(a.isOpen()).toBe(false);
    expect(document.activeElement).toBe($("#opener"));
  });
});
