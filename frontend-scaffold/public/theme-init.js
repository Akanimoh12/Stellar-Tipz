(() => {
  const stored = localStorage.getItem("tipz_theme");
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const theme = stored === "dark" || (!stored && systemDark) ? "dark" : "light";
  document.documentElement.classList.toggle("dark", theme === "dark");
})();
