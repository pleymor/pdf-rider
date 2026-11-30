// Applies the saved theme before the first paint, so the app never flashes in
// the wrong theme. A classic blocking script (the CSP forbids inline scripts),
// loaded from <head> before the stylesheet. src/theme.ts takes over at startup
// and writes the same attributes; keep the key and default in sync with
// src/settings.ts and src/theme.ts (src/__tests__/theme-boot.test.ts checks it).
(function () {
  var mode = "auto";
  try {
    var saved = JSON.parse(localStorage.getItem("pdf-rider-settings") || "{}");
    if (saved && (saved.theme === "auto" || saved.theme === "light" || saved.theme === "dark")) {
      mode = saved.theme;
    }
  } catch (e) {
    // corrupted or unavailable storage: keep the default
  }
  var dark = false;
  try {
    dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  } catch (e) {
    // no matchMedia: treat the system as light
  }
  var theme = mode === "auto" ? (dark ? "dark" : "light") : mode;
  var root = document.documentElement;
  root.setAttribute("data-theme", theme);
  root.setAttribute("data-theme-mode", mode);
  root.style.colorScheme = theme;
})();
