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

// Without the start file the page is empty, without the stylesheet it is a mess, and it stays that way: a phone lost it on
// the way, or Rond is being updated this very moment. A page can load itself again, so whoever looks at it did not ask for
// that and does not know what to do.
addEventListener(
  "error",
  function (e) {
    var file = e.target;
    if (file.type === "module") setTimeout(function () { location.reload(); }, 5000);
    // Somebody can be typing by then, so not by loading the page again. Safari only asks for it again when it is a copy.
    if (file.rel === "stylesheet") setTimeout(function () { file.replaceWith(file.cloneNode()); }, 5000);
  },
  true,
);
