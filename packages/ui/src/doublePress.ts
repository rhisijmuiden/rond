interface Press {
  at: number;
  x: number;
  y: number;
  /** How many in a row, as the browser counts them. It knows how fast a double click is on this computer, but often not about taps. */
  count: number;
  /** What it was on. */
  on: unknown;
}

/**
 * Says of every press whether it is the second half of a double click or double tap that lands on something else: after the
 * first half a row left the list, or a dialog closed. What lies there now was not meant.
 */
export function strayPress() {
  let last: Press = { at: -Infinity, x: 0, y: 0, count: 0, on: null };
  return (press: Press) => {
    const again = (press.count > 1 || press.at - last.at < 400) && Math.hypot(press.x - last.x, press.y - last.y) < 12;
    if (again && press.on !== last.on) return true;
    last = press;
    return false;
  };
}

/** A label passes the press on to its field, so those two are one thing. */
const thing = (el: Element) => el.closest("label")?.control ?? el.closest("a, button, input, select, textarea, summary") ?? el;

/** Such a press does nothing, anywhere on the page. */
export function ignoreStrayPresses() {
  const isStray = strayPress();
  const check = (e: MouseEvent) => {
    if (e.detail === 0) return; // the keyboard
    if (!isStray({ at: e.timeStamp, x: e.clientX, y: e.clientY, count: e.detail, on: thing(e.target as Element) })) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  window.addEventListener("click", check, true);
}
