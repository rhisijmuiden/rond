import { ChevronDown, ChevronUp, GripVertical } from "lucide-react";
import { useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { move, placeAfter } from "../reorder";
import { cx } from "./ui";

interface Props<T> {
  items: T[];
  keyOf: (item: T) => number;
  /** How the item is called when it is read aloud. */
  nameOf: (item: T) => string;
  /** The whole list in its new order, after a drop or a press on an arrow. Show it right away. */
  onOrder: (items: T[]) => void;
  /** What a row shows next to the handle and the arrows. */
  children: (item: T) => ReactNode;
}

interface Drag {
  from: number;
  to: number;
  /** How far the row was dragged, and how high it is. */
  shift: number;
  height: number;
}

const ARROW = "grid h-7 w-9 place-items-center rounded-sm text-muted transition-colors hover:bg-surface-2 hover:text-fg aria-disabled:opacity-30";

/** A list that people put in order by dragging a row, or with the arrows: those work with a keyboard too. */
export function Reorder<T>({ items, keyOf, nameOf, onOrder, children }: Props<T>) {
  const { t } = useTranslation();
  const list = useRef<HTMLUListElement>(null);
  const grip = useRef<{ y: number; rows: DOMRect[] } | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  // The places in a drag are those in the list as it was. When somebody else changes that, the row is let go.
  const order = items.map(keyOf).join();
  useLayoutEffect(() => setDrag(null), [order]);
  const [said, setSaid] = useState("");
  // A row that changes places in the document loses the focus: give it back to the arrow that was pressed.
  const pressed = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    pressed.current?.focus();
    pressed.current = null;
  });

  const put = (from: number, to: number, arrow: HTMLButtonElement | null = null) => {
    if (to === from || to < 0 || to >= items.length) return;
    pressed.current = arrow;
    onOrder(move(items, from, to));
    setSaid(t("order.moved", { name: nameOf(items[from]!), place: to + 1, total: items.length }));
  };

  const pick = (from: number) => (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rows = [...list.current!.children].map((row) => row.getBoundingClientRect());
    grip.current = { y: e.pageY, rows };
    setDrag({ from, to: from, shift: 0, height: rows[from]!.height });
  };
  const pull = (e: PointerEvent) => {
    if (!drag || !grip.current) return;
    const shift = e.pageY - grip.current.y;
    setDrag({ ...drag, shift, to: placeAfter(grip.current.rows, drag.from, shift) });
  };
  const drop = () => {
    if (drag) put(drag.from, drag.to);
    setDrag(null);
  };

  /** Rows between the old and the new place make room. */
  const offset = (i: number, { from, to, shift, height }: Drag) => (i === from ? shift : i > from && i <= to ? -height : i < from && i >= to ? height : 0);
  return (
    <>
      <ul ref={list}>
        {items.map((item, i) => (
          <li
            key={keyOf(item)}
            style={drag ? { transform: `translateY(${offset(i, drag)}px)` } : undefined}
            className={cx("flex items-center gap-1 border-b border-line bg-surface last:border-b-0", drag && (i === drag.from ? "relative z-1 rounded-md shadow-lg ring-2 ring-brand-light" : "transition-transform"))}
          >
            <span
              aria-hidden
              title={t("order.drag")}
              onMouseDown={(e) => e.preventDefault()} // or the browser selects text, or drags what was selected
              onPointerDown={pick(i)}
              onPointerMove={pull}
              onPointerUp={drop}
              onPointerCancel={() => setDrag(null)}
              className="flex cursor-grab touch-none self-stretch py-3 pl-2.5 text-muted active:cursor-grabbing"
            >
              <GripVertical className="my-auto size-5" strokeWidth={1.8} />
            </span>
            <span className="flex flex-col py-1.5">
              {([-1, 1] as const).map((step) => {
                const Icon = step < 0 ? ChevronUp : ChevronDown;
                return (
                  <button
                    key={step}
                    type="button"
                    aria-label={t(step < 0 ? "order.up" : "order.down", { name: nameOf(item) })}
                    aria-disabled={i + step < 0 || i + step >= items.length || undefined}
                    onClick={(e) => put(i, i + step, e.currentTarget)}
                    className={ARROW}
                  >
                    <Icon className="size-4" aria-hidden />
                  </button>
                );
              })}
            </span>
            {children(item)}
          </li>
        ))}
      </ul>
      <p aria-live="polite" className="sr-only">
        {said}
      </p>
    </>
  );
}
