import { describe, it, expect } from "vitest";
import { shortcutFor, globalShortcutFor, isTyping, type KeyLike, type ShortcutAction } from "../shortcuts";
import { MENUS } from "../menus";

const key = (k: string, mods: Partial<KeyLike> = {}): KeyLike =>
  ({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });

/** "Ctrl+Shift+S" → the key event Chromium sends for it. */
function parse(hint: string): KeyLike {
  const parts = hint.replace("−", "-").split("+");
  // "Ctrl++" splits into ["Ctrl", "", ""]
  const last = parts[parts.length - 1] === "" ? "+" : parts[parts.length - 1];
  const shift = parts.includes("Shift");
  const k = last.length === 1 ? (shift ? last.toUpperCase() : last.toLowerCase()) : last;
  return key(k, { ctrlKey: parts.includes("Ctrl"), shiftKey: shift });
}

describe("keyboard shortcuts", () => {
  it("keeps every shortcut of v0.2.33", () => {
    const table: [KeyLike, ShortcutAction][] = [
      [key("F5"), "slideshow-first"],
      [key("F5", { shiftKey: true }), "slideshow-current"],
      [key("z", { ctrlKey: true }), "undo"],
      [key("y", { ctrlKey: true }), "redo"],
      [key("Z", { ctrlKey: true, shiftKey: true }), "redo"],
      [key("o", { ctrlKey: true }), "open"],
      [key("s", { ctrlKey: true }), "save"],
      [key("S", { ctrlKey: true, shiftKey: true }), "save-as"],
      [key("p", { ctrlKey: true }), "print"],
      [key("E", { ctrlKey: true, shiftKey: true }), "compress"],
      [key("+", { ctrlKey: true }), "zoom-in"],
      [key("=", { ctrlKey: true }), "zoom-in"],
      [key("-", { ctrlKey: true }), "zoom-out"],
      [key("0", { ctrlKey: true }), "zoom-reset"],
      [key("ArrowRight"), "page-next"],
      [key("PageDown"), "page-next"],
      [key("ArrowLeft"), "page-prev"],
      [key("PageUp"), "page-prev"],
      [key("s", { metaKey: true }), "save"],
    ];
    for (const [e, action] of table) expect(shortcutFor(e), JSON.stringify(e)).toBe(action);
  });

  it("ignores other keys and F5 with a modifier", () => {
    expect(shortcutFor(key("a"))).toBeNull();
    expect(shortcutFor(key("F5", { ctrlKey: true }))).toBeNull();
    expect(shortcutFor(key("ArrowRight", { ctrlKey: true }))).toBeNull();
    expect(globalShortcutFor(key("s", { ctrlKey: true }))).toBeNull();
  });

  it("lets F5 through while typing, nothing else", () => {
    expect(globalShortcutFor(key("F5"))).toBe("slideshow-first");
    const input = { tagName: "INPUT" } as Element;
    expect(isTyping(input)).toBe(true);
    expect(isTyping({ tagName: "BUTTON" } as Element)).toBe(false);
    expect(isTyping(null)).toBe(false);
  });

  it("menu shortcut hints trigger the menu entry's own action", () => {
    const toAction: Record<string, ShortcutAction> = {
      open: "open", save: "save", "save-as": "save-as", compress: "compress", print: "print",
      undo: "undo", redo: "redo", "zoom-in": "zoom-in", "zoom-out": "zoom-out", "zoom-set": "zoom-reset",
    };
    let checked = 0;
    for (const menu of MENUS) {
      for (const item of menu.items) {
        if (!item?.shortcut) continue;
        const ev = item.event;
        const expected = ev.type === "slideshow" ? (ev.from === "first" ? "slideshow-first" : "slideshow-current") : toAction[ev.type];
        expect(shortcutFor(parse(item.shortcut)), item.shortcut).toBe(expected);
        checked++;
      }
    }
    expect(checked).toBe(12);
  });

  it("keeps the four menus and every entry", () => {
    expect(MENUS.map(m => m.id)).toEqual(["file", "edit", "view", "pages"]);
    const entries = MENUS.map(m => m.items.map(i => i?.label ?? "|"));
    expect(entries).toEqual([
      ["btnOpen", "|", "btnSave", "btnSaveAs", "menuFlatten", "btnCompress", "menuMerge", "|", "menuPrint", "|", "menuSettings"],
      ["menuUndo", "menuRedo"],
      ["menuZoomIn", "menuZoomOut", "menuResetZoom", "|", "menuFitWidth", "menuFitHeight", "|", "menuRotate", "|", "menuSlideshowStart", "menuSlideshowCurrent"],
      ["menuManagePages", "menuSplit"],
    ]);
  });
});
