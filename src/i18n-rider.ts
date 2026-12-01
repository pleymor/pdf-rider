import { RIDER_GROUP_A } from "./i18n-rider-a";
import { RIDER_GROUP_B } from "./i18n-rider-b";
// Strings added by the direction C ("Rider") redesign: title bar, tool rail,
// context bar, side sheets, welcome screen, settings page, toasts. Every key is
// optional in `Translations`; a language without one falls back to English.
// Templates use {n}-style placeholders; plural forms are chosen with
// Intl.PluralRules (see `plural()` in i18n.ts): "one" / "other" keys.

export interface RiderStrings {
  // Title bar
  captionMinimize: string;
  captionMaximize: string;
  captionRestore: string;
  captionSnapHint: string;
  captionClose: string;
  appMenu: string;
  // Tool rail
  railTools: string;
  railRead: string;
  railPresent: string;
  railSign: string;
  railSplit: string;
  railMerge: string;
  railCompress: string;
  railPrint: string;
  // Context bar
  ctxPageNumber: string;
  ctxUnsaved: string;
  annSelect: string;
  annDone: string;
  annColorPresets: string;
  annCustomColor: string;
  annFontSize: string;
  annStrokeWidth: string;
  colorCrimson: string;
  colorBlack: string;
  colorBlue: string;
  colorGreen: string;
  colorYellow: string;
  pageFlag: string;
  // Sheets
  sheetClose: string;
  signLede: string;
  signNew: string;
  signNewSignature: string;
  signDraw: string;
  signImageFile: string;
  signSaveForNext: string;
  signPlace: string;
  signPadLabel: string;
  signResize: string;
  menuFlatten: string;
  flattenSuffix: string;
  flattenDone: string;
  flattenFailed: string;
  flattenUnsafe: string;
  printPreview: string;
  printSheetOf: string;
  printPrevSheet: string;
  printNextSheet: string;
  mergeAddOrDrop: string;
  mergeFilesOne: string;
  mergeFilesOther: string;
  mergePagesOne: string;
  mergePagesOther: string;
  mergeOpenDoc: string;
  splitLede: string;
  splitCreatesOne: string;
  splitCreatesOther: string;
  splitPartPagesOne: string;
  splitPartPagesOther: string;
  splitRangesExample: string;
  splitPagesPerFileOne: string;
  splitPagesPerFileOther: string;
  compressLede: string;
  compressNote: string;
  printAllN: string;
  printCurrentN: string;
  // Welcome and drop overlay
  welcomeHeadline1: string;
  welcomeHeadline2: string;
  welcomeHeadline3: string;
  welcomeLede: string;
  welcomeDropTitle: string;
  welcomeDropSub: string;
  welcomeOrPress: string;
  dropTitle: string;
  dropSub: string;
  dropAddTitle: string;
  // Settings page
  settingsAppearance: string;
  settingsThemeDesc: string;
  settingsThemeAutoShort: string;
  settingsLanguageDesc: string;
  settingsWindows: string;
  settingsDefaultAppName: string;
  settingsDefaultAppDesc: string;
  settingsIsDefault: string;
  settingsAbout: string;
  settingsAboutDesc: string;
  // Manage pages
  pmSelected: string;
  pmChangesOne: string;
  pmChangesOther: string;
  pmNoChanges: string;
  pmRotatedPage: string;
  pmDeletedPage: string;
  pmDiscard: string;
  pmApplyChanges: string;
  pmDeleteTag: string;
  // Toasts
  toastDismiss: string;
  toastShowInFolder: string;
  toastSaved: string;
  toastSaveFailed: string;
  // Slideshow player
  slideshowNextIn: string;
  slideshowPressEsc: string;
  slideshowPressEscAfter: string;
}

export const RIDER_EN: RiderStrings = {
  captionMinimize: "Minimize",
  captionMaximize: "Maximize",
  captionRestore: "Restore",
  captionSnapHint: "Win+Z: snap layouts",
  captionClose: "Close",
  appMenu: "Application menu",
  railTools: "Tools",
  railRead: "Read",
  railPresent: "Present",
  railSign: "Sign",
  railSplit: "Split",
  railMerge: "Merge",
  railCompress: "Compress",
  railPrint: "Print",
  ctxPageNumber: "Page number",
  ctxUnsaved: "Unsaved changes",
  annSelect: "Select",
  annDone: "Done",
  annColorPresets: "Colour",
  annCustomColor: "Custom colour",
  annFontSize: "Font size",
  annStrokeWidth: "Line width",
  colorCrimson: "Crimson",
  colorBlack: "Black",
  colorBlue: "Blue",
  colorGreen: "Green",
  colorYellow: "Yellow",
  pageFlag: "Page {n} of {total}",
  sheetClose: "Close",
  signLede: "Pick a saved signature or draw a new one, then click on the page where it goes.",
  signNew: "New",
  signNewSignature: "New signature",
  signDraw: "Draw",
  signImageFile: "Image file…",
  signSaveForNext: "Save this signature for next time",
  signPlace: "Place on page",
  signPadLabel: "Signature pad: draw with the mouse, pen or finger",
  signResize: "Resize the panel (left and right arrow keys)",
  menuFlatten: "Flatten annotations…",
  flattenSuffix: "flattened",
  flattenDone: "Flattened copy saved: its annotations and form fields can no longer be edited.",
  flattenFailed: "Could not flatten the PDF.",
  flattenUnsafe: "This PDF could not be flattened safely. Nothing was written; the original is untouched.",
  printPreview: "Preview",
  printSheetOf: "Sheet {n} of {total}",
  printPrevSheet: "Previous sheet",
  printNextSheet: "Next sheet",
  mergeAddOrDrop: "Add files, or drop them here",
  mergeFilesOne: "{n} file",
  mergeFilesOther: "{n} files",
  mergePagesOne: "{n} page",
  mergePagesOther: "{n} pages",
  mergeOpenDoc: "the open document",
  splitLede: "Cut the {n} pages into separate files.",
  splitCreatesOne: "Creates {n} file",
  splitCreatesOther: "Creates {n} files",
  splitPartPagesOne: "Page {range}",
  splitPartPagesOther: "Pages {range}",
  splitRangesExample: "For example 1-3, 5, 7-9",
  splitPagesPerFileOne: "page per file",
  splitPagesPerFileOther: "pages per file",
  compressLede: "Your original file is kept. You choose where to save the smaller copy.",
  compressNote: "After saving, PDF Rider tells you how much smaller the copy is.",
  printAllN: "All {n}",
  printCurrentN: "Current ({n})",
  welcomeHeadline1: "Read it.",
  welcomeHeadline2: "Mark it.",
  welcomeHeadline3: "Sign it.",
  welcomeLede: "PDF Rider opens, annotates, signs and reshapes your PDFs, on your computer, without an account.",
  welcomeDropTitle: "Drop a PDF here",
  welcomeDropSub: "Drop several at once to merge them.",
  welcomeOrPress: "or press",
  dropTitle: "Drop to open",
  dropSub: "Drop several PDFs to merge them",
  dropAddTitle: "Drop to add to the merge",
  settingsAppearance: "Appearance",
  settingsThemeDesc: "Auto follows Windows",
  settingsThemeAutoShort: "Auto",
  settingsLanguageDesc: "Menus, dialogs and messages",
  settingsWindows: "Windows",
  settingsDefaultAppName: "Default PDF app",
  settingsDefaultAppDesc: "Open PDF files with PDF Rider when you double-click them",
  settingsIsDefault: "PDF Rider is the default",
  settingsAbout: "About",
  settingsAboutDesc: "Free software under the MIT licence. Display font: Bricolage Grotesque, SIL Open Font License 1.1.",
  pmSelected: "{n} of {total} selected",
  pmChangesOne: "{n} change waiting:",
  pmChangesOther: "{n} changes waiting:",
  pmNoChanges: "Rotate or delete pages, then apply the changes.",
  pmRotatedPage: "page {n} rotated",
  pmDeletedPage: "page {n} deleted",
  pmDiscard: "Discard",
  pmApplyChanges: "Apply changes",
  pmDeleteTag: "Delete",
  toastDismiss: "Dismiss",
  toastShowInFolder: "Show in folder",
  toastSaved: "Saved.",
  toastSaveFailed: "Could not save.",
  slideshowNextIn: "Next in {n} s",
  slideshowPressEsc: "Press",
  slideshowPressEscAfter: "to leave",
};

/** The other 19 languages (src/i18n-rider-a.ts and -b.ts). */
export const RIDER_TRANSLATIONS: Record<string, Partial<RiderStrings>> = { ...RIDER_GROUP_A, ...RIDER_GROUP_B };
