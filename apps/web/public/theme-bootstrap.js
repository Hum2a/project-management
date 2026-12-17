// Theme bootstrap (PRJ-720): external file so script-src needs no
// 'unsafe-inline'. Runs before first paint, same behaviour as the old
// inline script.
try {
  var t = localStorage.getItem("pm-theme");
  if (t === "light") document.documentElement.classList.remove("dark");
  else if (t === "system" && matchMedia("(prefers-color-scheme: light)").matches) {
    document.documentElement.classList.remove("dark");
  }
  document.documentElement.dataset.density = localStorage.getItem("pm-density") === "compact" ? "compact" : "comfortable";
  document.documentElement.dataset.accent = localStorage.getItem("pm-accent") || "violet";
  document.documentElement.dataset.pageEffects = localStorage.getItem("pm-page-effects") === "0" ? "off" : "on";
  document.documentElement.dataset.reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches
    ? "true"
    : "false";
  document.documentElement.dataset.colorblindCharts =
    localStorage.getItem("pm-colorblind-charts") === "1" ? "on" : "off";
} catch {}
