(() => {
  document.documentElement.dataset.ui = /^zh\b/i.test(navigator.language) ? "zh" : "en";
  let mode = "system";
  try { mode = localStorage.getItem("theme") || "system"; } catch {}
  const q = matchMedia("(prefers-color-scheme: dark)");
  const apply = () => {
    const root = document.documentElement;
    if (mode === "system") delete root.dataset.theme; else root.dataset.theme = mode;
    root.style.colorScheme = mode === "system" ? "light dark" : mode;
    document.querySelectorAll("button.theme").forEach((b) => { b.dataset.mode = mode; b.title = "Theme: " + mode; });
  };
  q.addEventListener("change", apply);
  window.cycleTheme = () => {
    mode = { system: "light", light: "dark", dark: "system" }[mode];
    try { mode === "system" ? localStorage.removeItem("theme") : localStorage.setItem("theme", mode); } catch {}
    apply();
  };
  apply();
  document.addEventListener("DOMContentLoaded", apply);
})();
