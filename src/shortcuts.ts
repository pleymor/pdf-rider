// Application keyboard shortcuts, as a pure mapping from a key event to an
// action (main.ts performs it). Unchanged by the redesign; the menus show the
// same combinations (src/__tests__/shortcuts.test.ts checks both agree).

export type ShortcutAction =
  | "slideshow-first" | "slideshow-current"
  | "undo" | "redo"
  | "open" | "save" | "save-as" | "print" | "compress"
  | "zoom-in" | "zoom-out" | "zoom-reset"
  | "page-next" | "page-prev";

export interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/**
 * Shortcuts that work even while a text field has focus (F5 would otherwise
 * reload WebView2).
 */
export function globalShortcutFor(e: KeyLike): ShortcutAction | null {
  if (e.key === "F5" && !e.ctrlKey && !e.metaKey && !e.altKey) {
    return e.shiftKey ? "slideshow-current" : "slideshow-first";
  }
  return null;
}

/** Shortcuts that apply when no text field has focus. */
export function shortcutFor(e: KeyLike): ShortcutAction | null {
  const g = globalShortcutFor(e);
  if (g) return g;
  const ctrl = e.ctrlKey || e.metaKey;
  const shift = e.shiftKey;
  const k = e.key;
  if (ctrl && !shift && k === "z") return "undo";
  if (ctrl && (k === "y" || (shift && k === "Z"))) return "redo";
  if (ctrl && !shift && k === "o") return "open";
  if (ctrl && shift && k === "S") return "save-as";
  if (ctrl && !shift && k === "s") return "save";
  if (ctrl && !shift && k === "p") return "print";
  if (ctrl && shift && k === "E") return "compress";
  if (ctrl && (k === "+" || k === "=")) return "zoom-in";
  if (ctrl && k === "-") return "zoom-out";
  if (ctrl && k === "0") return "zoom-reset";
  if (!ctrl && (k === "ArrowRight" || k === "PageDown")) return "page-next";
  if (!ctrl && (k === "ArrowLeft" || k === "PageUp")) return "page-prev";
  return null;
}

/** True when keys typed now go to a text field rather than to the app. */
export function isTyping(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (el as HTMLElement).isContentEditable === true;
}
