import type { PointerEvent } from "react";

/** How far a pointer moves before it is a drag and no longer a press. */
const SLACK = 4;
/** So close to an edge everything scrolls along; at the edge itself with this many pixels a second. */
const EDGE = 80;
const SPEED = 1100;

interface Drag {
  start: () => void;
  /** How far it is from where it began, scrolling included. Once per frame. */
  move: (dx: number, dy: number) => void;
  /** Let go, or given up: Escape, another window in front, a phone call. */
  end: (dropped: boolean) => void;
  /** What scrolls sideways when the pointer comes near its sides. Up and down it is the page. */
  sideways?: HTMLElement | null;
}

/** -1 to 1, and nothing towards an edge that the pointer did not move to: something can be picked up right there. */
const pull = (at: number, from: number, low: number, high: number) =>
  at < low + EDGE && at < from ? Math.max(-1, (at - low) / EDGE - 1) : at > high - EDGE && at > from ? Math.min(1, 1 - (high - at) / EDGE) : 0;

const stop = (e: Event) => {
  e.preventDefault();
  e.stopPropagation();
};

let busy = false;

/** Follows a mouse or a finger from the press until it lets go. What a finger grabs needs `touch-action: none`. */
export function follow(press: PointerEvent, { start, move, end, sideways }: Drag) {
  if (busy || press.button !== 0 || !press.isPrimary) return; // such as a second finger
  busy = true;
  const { pointerId, clientX, clientY, currentTarget: grabbed } = press;
  const page = document.documentElement;
  const width = window.innerWidth;
  const at = { x: clientX, y: clientY };
  const scrolled = () => ({ x: sideways?.scrollLeft ?? 0, y: window.scrollY });
  const from = scrolled();
  // What is dragged sticks out and makes the page longer by that: without an end it would scroll on for ever.
  const last = { x: sideways ? sideways.scrollWidth - sideways.clientWidth : 0, y: page.scrollHeight - page.clientHeight };
  let frame = 0; // 0: it is still a press
  let before = 0;

  const over = new AbortController();
  const listen = <K extends keyof WindowEventMap>(type: K, what: (e: WindowEventMap[K]) => void) => window.addEventListener(type, what, { capture: true, signal: over.signal });

  const scroll = (seconds: number) => {
    const down = Math.round(pull(at.y, clientY, 0, window.innerHeight) * SPEED * seconds);
    if (down) window.scrollTo(window.scrollX, Math.min(last.y, window.scrollY + down));
    if (!sideways) return;
    const { left, right } = sideways.getBoundingClientRect();
    const along = Math.round(pull(at.x, clientX, left + (parseFloat(getComputedStyle(sideways).scrollPaddingLeft) || 0), right) * SPEED * seconds);
    if (along) sideways.scrollLeft = Math.min(last.x, sideways.scrollLeft + along);
  };
  const passOn = () => {
    const here = scrolled();
    move(at.x - clientX + here.x - from.x, at.y - clientY + here.y - from.y);
  };
  const tick = (now: number) => {
    if (!grabbed.isConnected) return finish(false); // somebody went to another page
    scroll(Math.min(now - before, 50) / 1000);
    before = now;
    passOn();
    frame = requestAnimationFrame(tick);
  };
  const finish = (dropped: boolean) => {
    busy = false;
    over.abort();
    if (!frame) return;
    cancelAnimationFrame(frame);
    if (dropped) passOn(); // to where it is now, not a frame ago
    window.addEventListener("click", stop, { capture: true, once: true }); // a mouse that lets go also clicks
    setTimeout(() => window.removeEventListener("click", stop, true));
    end(dropped);
  };

  listen("pointermove", (e) => {
    if (e.pointerId !== pointerId) return;
    if (e.buttons === 0) return finish(false); // it let go where nobody could see that
    at.x = e.clientX;
    at.y = e.clientY;
    if (frame || Math.hypot(at.x - clientX, at.y - clientY) < SLACK) return;
    grabbed.setPointerCapture(pointerId); // goes on outside the window
    listen("click", stop); // of a second finger, or the keyboard
    start();
    before = performance.now();
    frame = requestAnimationFrame(tick);
  });
  listen("pointerup", (e) => e.pointerId === pointerId && finish(true));
  listen("pointercancel", (e) => e.pointerId === pointerId && finish(false));
  listen("keydown", (e) => {
    if (e.key !== "Escape" || !frame) return;
    stop(e);
    finish(false);
  });
  listen("blur", (e) => e.target === window && finish(false));
  listen("resize", () => window.innerWidth !== width && finish(false)); // a tablet that is turned; scrolling only changes the height
  listen("selectstart", stop);
  listen("dragstart", stop);
}
