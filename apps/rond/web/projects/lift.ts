import type { PointerEvent } from "react";
import { flushSync } from "react-dom";
import { follow } from "./follow";
import { closest, type Column, type Move, type Place } from "../../shared/projects/places";

/** What moves aside: the cards, the buttons below them, and the titles of the columns when those are below each other. */
const partsOf = (board: HTMLElement) => [...board.querySelectorAll<HTMLElement>("[data-part]")];

/** Changes the board, and lets everything glide from where it was to its new place. With `stay` the page scrolls along, so this card stays where it is on the screen. */
export function glide(board: HTMLElement, id: number, change: () => void, stay = false) {
  const topOf = () => board.querySelector(`[data-part="${id}"]`)!.getBoundingClientRect().top;
  const top = topOf();
  const before = new Map(partsOf(board).map((el) => [el.dataset.part, el.getBoundingClientRect()]));
  flushSync(change);
  if (stay) window.scrollBy(0, topOf() - top);
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const shifts = partsOf(board).map((el) => {
    const was = before.get(el.dataset.part);
    const is = el.getBoundingClientRect();
    return { el, x: was ? was.left - is.left : 0, y: was ? was.top - is.top : 0 };
  });
  for (const { el, x, y } of shifts) {
    if (!x && !y) continue;
    const zIndex = el.dataset.part === String(id) ? 10 : 0;
    el.animate([{ transform: `translate(${x}px, ${y}px)`, zIndex }, { transform: "none", zIndex }], { duration: 220, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
  }
}

/**
 * Drags a card over the board. Nothing is drawn again by React meanwhile: the card follows the pointer, the rest makes
 * room with a transform, and `slot` shows where it would land. All places are measured once, at the start and without
 * the card, so it does not matter whether the columns are next to each other or below each other.
 */
export function lift(press: PointerEvent, card: HTMLElement, board: HTMLElement, slot: HTMLElement, { onStart, onEnd }: { onStart: () => void; onEnd: (move: Move | null) => void }) {
  const id = Number(card.dataset.part);
  let parts: { el: HTMLElement; was: number; is: number; x: number }[] = [];
  let places: (Place & { /** How far the rest goes down for it. */ room: number })[] = [];
  let home: DOMRect;
  let first: Place;
  let to: Place;

  const show = (place: (typeof places)[number]) => {
    to = place;
    for (const { el, was, is, x } of parts) {
      const y = Math.round(is - was + (Math.abs(x - to.x) < 1 && is > to.y - 1 ? place.room : 0));
      el.style.transform = y ? `translateY(${y}px)` : "";
    }
    slot.style.transform = `translate(${to.x}px, ${to.y}px)`;
  };

  follow(press, {
    sideways: board,
    start() {
      onStart();
      const spot = (el: Element) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        const { left, top } = board.getBoundingClientRect();
        return new DOMRect(x - left + board.scrollLeft, y - top, width, height);
      };
      board.dataset.dragging = "";
      board.style.minHeight = `${board.offsetHeight}px`; // or the page gets shorter at the end of it, and jumps
      home = spot(card);
      parts = partsOf(board).filter((el) => el !== card).map((el) => ({ el, was: spot(el).y, is: 0, x: 0 }));
      card.style.display = "none"; // so everything lies as it would without this card
      for (const part of parts) ({ x: part.x, y: part.is } = spot(part.el));
      places = [...board.querySelectorAll<HTMLElement>("[data-column]")].flatMap((list) => {
        const column = list.dataset.column as Column;
        const gap = parseFloat(getComputedStyle(list).rowGap);
        const { x, y } = spot(list);
        const others = [...list.children].filter((el) => el !== card) as HTMLElement[];
        const room = home.height + (others.length || !list.children.length ? gap : 0); // below the last one there is room already
        return [{ column, after: null, x, y, room }, ...others.map((el) => ({ column, after: Number(el.dataset.part), x, y: spot(el).bottom + gap, room }))];
      });
      card.style.display = "";
      const above = card.previousElementSibling as HTMLElement | null;
      card.dataset.lifted = "";
      Object.assign(slot.style, { width: `${home.width}px`, height: `${home.height}px` });
      show(places.find((p) => p.column === (card.parentElement!.dataset.column as Column) && p.after === (above ? Number(above.dataset.part) : null))!);
      first = to;
    },
    move(dx, dy) {
      card.style.transform = `translate(${dx}px, ${dy}px)`;
      const place = closest(places, home.x + dx, home.y + dy) as (typeof places)[number];
      if (place !== to) show(place);
    },
    end(dropped) {
      glide(board, id, () => {
        delete board.dataset.dragging;
        delete card.dataset.lifted;
        for (const { el } of parts) el.style.transform = "";
        card.style.transform = board.style.minHeight = "";
        onEnd(dropped && to !== first ? { id, column: to.column, after: to.after } : null);
      });
    },
  });
}
