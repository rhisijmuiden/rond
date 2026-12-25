/** The list with one item on another place. */
export function move<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** Where row `from` ends up when it is dragged `shift` pixels down (or up, below zero): past every row whose middle it passed. */
export function placeAfter(rows: { top: number; bottom: number }[], from: number, shift: number): number {
  const middle = (row: { top: number; bottom: number }) => (row.top + row.bottom) / 2;
  const mine = middle(rows[from]!) + shift;
  return rows.filter((row, i) => i !== from && middle(row) < mine).length;
}
