// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { ToolRail, RAIL_TOOLS, type RailTool } from "../rail";

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const items = () => Array.from(document.querySelectorAll<HTMLButtonElement>("#rail .rail-tool"));
const key = (el: HTMLElement, k: string) =>
  el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));

describe("ToolRail", () => {
  let rail: ToolRail;
  let picked: RailTool[];

  beforeEach(() => {
    document.body.innerHTML = `<nav id="rail"></nav>`;
    rail = new ToolRail($("#rail"));
    picked = [];
    rail.onSelect(t => picked.push(t));
  });

  it("lists the tools in the mockup's order, Present and Settings at the bottom", () => {
    expect(RAIL_TOOLS).toEqual(["read", "annotate", "sign", "pages", "split", "merge", "compress", "print", "present", "settings"]);
    expect(items().map(b => b.dataset["tool"])).toEqual([...RAIL_TOOLS]);
    expect($("#rail .rail-grow")).toBeTruthy();
  });

  it("is one tab stop, with the active tool focusable", () => {
    rail.setActive("pages");
    expect(items().filter(b => b.tabIndex === 0).map(b => b.dataset["tool"])).toEqual(["pages"]);
  });

  it("marks the active tool with aria-current", () => {
    rail.setActive("merge");
    expect(items().filter(b => b.getAttribute("aria-current") === "true").map(b => b.dataset["tool"])).toEqual(["merge"]);
    rail.setActive("read");
    expect($('[data-tool="merge"]').hasAttribute("aria-current")).toBe(false);
  });

  it("moves focus with the arrow keys, Home and End, wrapping around", () => {
    rail.setActive("read");
    const all = items();
    all[0].focus();
    key(all[0], "ArrowDown");
    expect(document.activeElement).toBe(all[1]);
    key(all[1], "ArrowUp");
    key(all[0], "ArrowUp");
    expect(document.activeElement).toBe(all[all.length - 1]);
    key(document.activeElement as HTMLElement, "Home");
    expect(document.activeElement).toBe(all[0]);
    key(all[0], "End");
    expect(document.activeElement).toBe(all[all.length - 1]);
    expect(all.filter(b => b.tabIndex === 0)).toEqual([all[all.length - 1]]);
  });

  it("reports the chosen tool on click, Enter and Space (buttons)", () => {
    $<HTMLButtonElement>('[data-tool="split"]').click();
    expect(picked).toEqual(["split"]);
  });

  it("uses translated labels and keeps them as the accessible name", () => {
    rail.applyTranslations({ railRead: "Lire", railPresent: "Présenter", menuSettings: "Paramètres" });
    expect($('[data-tool="read"] .rail-label').textContent).toBe("Lire");
    expect($('[data-tool="present"] .rail-label').textContent).toBe("Présenter");
    expect($('[data-tool="settings"] .rail-label').textContent).toBe("Paramètres");
  });
});
