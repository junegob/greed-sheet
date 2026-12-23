// Loaded in the head, so the page never flashes in the wrong colors. Follows the system until the button is used.
(function () {
  "use strict";
  const KEY = "greed-sheet-theme", root = document.documentElement, system = matchMedia("(prefers-color-scheme: dark)");
  const valid = (theme) => (theme === "light" || theme === "dark" ? theme : null);
  let chosen = null;
  try { chosen = valid(localStorage.getItem(KEY)); } catch { /* follow the system */ }

  function apply() {
    const theme = chosen || (system.matches ? "dark" : "light"), button = document.getElementById("theme-button");
    root.dataset.theme = theme;
    if (!button) return;
    button.title = theme === "dark" ? "Light mode" : "Dark mode";
    button.setAttribute("aria-label", button.title);
  }
  apply();
  system.addEventListener("change", apply);
  addEventListener("storage", (e) => { if (e.key === KEY) { chosen = valid(e.newValue); apply(); } });
  document.addEventListener("DOMContentLoaded", () => {
    apply();
    document.getElementById("theme-button").addEventListener("click", () => {
      chosen = root.dataset.theme === "dark" ? "light" : "dark";
      try { localStorage.setItem(KEY, chosen); } catch { /* lasts until the page closes */ }
      apply();
    });
  });
})();
