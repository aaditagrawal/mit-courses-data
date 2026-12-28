// This runs before the stylesheet to avoid painting in the wrong theme.
const root = document.documentElement;
const systemTheme = matchMedia("(prefers-color-scheme: dark)");
function applyTheme(theme: string | null) {
  const dark = theme === "dark" || (theme !== "light" && systemTheme.matches);
  root.classList.toggle("dark", dark);
  root.classList.toggle("light", !dark);
  root.style.colorScheme = dark ? "dark" : "light";
}
function readTheme() {
  try {
    applyTheme(localStorage.getItem("theme"));
  } catch {
    applyTheme(null);
  }
}
readTheme();
systemTheme.addEventListener("change", readTheme);
addEventListener("storage", readTheme);
addEventListener("pageshow", readTheme);
document.addEventListener("click", (event) => {
  if (event.target instanceof Element && event.target.closest("[data-toggle-theme]")) {
    const theme = root.classList.contains("dark") ? "light" : "dark";
    applyTheme(theme);
    try {
      localStorage.setItem("theme", theme);
    } catch {
      /* The current page still switches in private mode. */
    }
  }
});
