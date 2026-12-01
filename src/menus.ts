// The title-bar menus, as data: labels, shortcut hints and the event each
// entry sends. Unchanged by the redesign apart from the icons the flyouts show.

import type { ActiveToolState, ToolKind } from "./models";
import { CSS_UNITS } from "./models";
import type { Translations } from "./i18n";
import {
  ICON_C_SAVE, ICON_FEAT_COMPRESS, ICON_FEAT_MERGE, ICON_FEAT_PRINT, ICON_SETTINGS,
  ICON_C_UNDO, ICON_C_REDO, ICON_ZOOM_IN, ICON_ZOOM_OUT, ICON_FIT_WIDTH, ICON_FIT_HEIGHT,
  ICON_ROTATE_CW, ICON_SLIDESHOW, ICON_FEAT_PAGES, ICON_FEAT_SPLIT, ICON_OPEN_FILE,
} from "./icons";

export type ToolbarEvent =
  | { type: "open" }
  | { type: "save" }
  | { type: "save-as" }
  | { type: "flatten" }
  | { type: "compress" }
  | { type: "rotate" }
  | { type: "zoom-in" }
  | { type: "zoom-out" }
  | { type: "zoom-set"; scale: number }
  | { type: "fit-width" }
  | { type: "fit-height" }
  | { type: "page-prev" }
  | { type: "page-next" }
  | { type: "page-goto"; page: number }
  | { type: "tool-change"; tool: ToolKind }
  | { type: "style-change"; style: ActiveToolState }
  | { type: "layer-change"; dir: "front" | "back" }
  | { type: "annotate-done" }
  | { type: "signature" }
  | { type: "pages" }
  | { type: "split" }
  | { type: "merge" }
  | { type: "print" }
  | { type: "slideshow"; from: "first" | "current" }
  | { type: "settings" }
  | { type: "undo" }
  | { type: "redo" };

export interface MenuItemDef {
  label: keyof Translations;
  shortcut?: string;
  event: ToolbarEvent;
  icon?: string;
  requiresDoc?: boolean;
}

export interface MenuDef {
  id: string;
  label: keyof Translations;
  items: (MenuItemDef | null)[]; // null = separator
}

export const MENUS: readonly MenuDef[] = [
  {
    id: "file",
    label: "menuFile",
    items: [
      { label: "btnOpen", shortcut: "Ctrl+O", event: { type: "open" }, icon: ICON_OPEN_FILE },
      null,
      { label: "btnSave", shortcut: "Ctrl+S", event: { type: "save" }, icon: ICON_C_SAVE, requiresDoc: true },
      { label: "btnSaveAs", shortcut: "Ctrl+Shift+S", event: { type: "save-as" }, requiresDoc: true },
      { label: "menuFlatten", event: { type: "flatten" }, requiresDoc: true },
      { label: "btnCompress", shortcut: "Ctrl+Shift+E", event: { type: "compress" }, icon: ICON_FEAT_COMPRESS, requiresDoc: true },
      { label: "menuMerge", event: { type: "merge" }, icon: ICON_FEAT_MERGE },
      null,
      { label: "menuPrint", shortcut: "Ctrl+P", event: { type: "print" }, icon: ICON_FEAT_PRINT, requiresDoc: true },
      null,
      { label: "menuSettings", event: { type: "settings" }, icon: ICON_SETTINGS },
    ],
  },
  {
    id: "edit",
    label: "menuEdit",
    items: [
      { label: "menuUndo", shortcut: "Ctrl+Z", event: { type: "undo" }, icon: ICON_C_UNDO, requiresDoc: true },
      { label: "menuRedo", shortcut: "Ctrl+Y", event: { type: "redo" }, icon: ICON_C_REDO, requiresDoc: true },
    ],
  },
  {
    id: "view",
    label: "menuView",
    items: [
      { label: "menuZoomIn", shortcut: "Ctrl++", event: { type: "zoom-in" }, icon: ICON_ZOOM_IN, requiresDoc: true },
      { label: "menuZoomOut", shortcut: "Ctrl+−", event: { type: "zoom-out" }, icon: ICON_ZOOM_OUT, requiresDoc: true },
      { label: "menuResetZoom", shortcut: "Ctrl+0", event: { type: "zoom-set", scale: CSS_UNITS }, requiresDoc: true },
      null,
      { label: "menuFitWidth", event: { type: "fit-width" }, icon: ICON_FIT_WIDTH, requiresDoc: true },
      { label: "menuFitHeight", event: { type: "fit-height" }, icon: ICON_FIT_HEIGHT, requiresDoc: true },
      null,
      { label: "menuRotate", event: { type: "rotate" }, icon: ICON_ROTATE_CW, requiresDoc: true },
      null,
      { label: "menuSlideshowStart", shortcut: "F5", event: { type: "slideshow", from: "first" }, icon: ICON_SLIDESHOW, requiresDoc: true },
      { label: "menuSlideshowCurrent", shortcut: "Shift+F5", event: { type: "slideshow", from: "current" }, requiresDoc: true },
    ],
  },
  {
    id: "pages",
    label: "menuPages",
    items: [
      { label: "menuManagePages", event: { type: "pages" }, icon: ICON_FEAT_PAGES, requiresDoc: true },
      { label: "menuSplit", event: { type: "split" }, icon: ICON_FEAT_SPLIT, requiresDoc: true },
    ],
  },
];
