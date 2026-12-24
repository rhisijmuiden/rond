// Sets the theme before the first paint, so a dark screen does not flash white. A file of its own because the
// Content-Security-Policy allows no inline scripts. packages/ui/src/theme.ts takes over from here.
(function () {
  var theme = null;
  try {
    theme = localStorage.getItem("rond.theme");
  } catch (e) {
    // Storage is off: follow the system.
  }
  if (theme !== "light" && theme !== "dark") theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  document.documentElement.dataset.theme = theme;
})();
