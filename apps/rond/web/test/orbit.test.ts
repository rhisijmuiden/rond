import assert from "node:assert/strict";
import { test } from "node:test";
import type { Person, Status, TicketSummary } from "../contract";
import { PLOT, RADIUS, layoutOrbit, pointAt } from "../tickets/orbit";

const person = (id: number): Person => ({ id, name: `Person ${String(id).padStart(2, "0")}` });
let id = 1000;
const ticket = (assignee: Person | null, status: Status = assignee ? "busy" : "new", urgent = false): TicketSummary => ({
  id: ++id,
  title: `Ticket ${id}`,
  software: null,
  category: { id: 1, name: { en: "Studio", nl: "Studio" } },
  status,
  urgent,
  reporter: person(99),
  assignee,
  helpers: [],
  createdAt: "2026-12-24T09:00:00Z",
  updatedAt: "2026-12-24T09:00:00Z",
  closedAt: null,
  unread: false,
});
const several = (n: number, ...args: Parameters<typeof ticket>) => Array.from({ length: n }, () => ticket(...args));
const dotsOf = (tickets: TicketSummary[]) => layoutOrbit(tickets).sectors.flatMap((s) => s.dots);

/** What must always hold, however many tickets and people there are. */
function check(tickets: TicketSummary[]) {
  const { size, sectors } = layoutOrbit(tickets);
  const dots = sectors.flatMap((s) => s.dots);
  assert.deepEqual(dots.flatMap((d) => d.tickets.map((t) => t.id)).sort(), tickets.map((t) => t.id).sort(), "every ticket is in the picture once");
  assert.equal(new Set(dots.map((d) => d.key)).size, dots.length);
  if (sectors.length) assert.ok(Math.abs(sectors.reduce((sum, s) => sum + s.span, 0) - 360) < 1e-6, "the circle is full");
  for (const [i, a] of dots.entries()) {
    assert.ok(a.x >= size / 2 && a.x <= PLOT.width - size / 2 && a.y >= size / 2 && a.y <= PLOT.height - size / 2);
    assert.ok(Math.abs(Math.hypot(a.x - PLOT.x, a.y - PLOT.y) - RADIUS[a.status]) < 1e-6, "the distance says how far it is");
    for (const b of dots.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= size, `${a.key} and ${b.key} overlap`);
  }
}

test("nothing to do gives an empty picture", () => assert.deepEqual(layoutOrbit([]).sectors, []));

test("one ticket stands at the top, on the outer circle", () => {
  const [dot] = dotsOf([ticket(null)]);
  assert.deepEqual([Math.round(dot!.x), Math.round(dot!.y)], [PLOT.x, PLOT.y - RADIUS.new]);
  check([ticket(person(1))]);
});

test("the tickets nobody has come first, people follow by name", () => {
  const { sectors } = layoutOrbit([ticket(person(3)), ticket(person(2)), ticket(null)]);
  assert.deepEqual(sectors.map((s) => s.key), ["free", "p2", "p3"]);
});

test("everything stays apart with 40 tickets and one, four or twelve people", () => {
  for (const people of [1, 4, 12]) {
    const who = Array.from({ length: people }, (_, i) => person(i + 1));
    const taken = Array.from({ length: 28 }, (_, i) => ticket(who[i % people]!, i % 3 ? "busy" : "waiting"));
    check([...several(12, null), ...taken]);
    check(taken);
  }
});

test("any mix of people and tickets works", () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 400; round++) {
    const people = 1 + random(20);
    check(Array.from({ length: random(60) }, () => (random(4) ? ticket(person(1 + random(people)), random(3) ? "busy" : "waiting", random(5) === 0) : ticket(null))));
  }
});

test("what does not fit is counted together, and urgent tickets stay visible", () => {
  const tickets = [ticket(person(1), "busy", true), ...several(19, person(1)), ...several(20, null), ...several(20, person(2))];
  const { sectors } = layoutOrbit(tickets);
  const mine = sectors.find((s) => s.key === "p1")!.dots;
  assert.ok(mine.at(-1)!.tickets.length > 1);
  assert.deepEqual(mine.filter((d) => d.urgent).map((d) => d.tickets.length), [1]);
  check(tickets);
});

test("with more people than names that fit, the least busy ones share a part", () => {
  const tickets = Array.from({ length: 16 }, (_, i) => several(i < 3 ? 1 : 2, person(i + 1))).flat();
  const { sectors } = layoutOrbit([...tickets, ticket(null)]);
  assert.equal(sectors.length, 13);
  const others = sectors.at(-1)!;
  assert.equal(others.who, "others");
  for (const id of [1, 2, 3]) assert.ok(others.dots.some((d) => d.tickets.some((t) => t.assignee!.id === id)));
  check(tickets);
});

test("names stay within the picture", () => {
  for (const n of [1, 2, 5, 12])
    for (const { label } of layoutOrbit(Array.from({ length: n }, (_, i) => ticket(person(i + 1)))).sectors) {
      assert.ok(label.x - label.width / 2 >= -5 && label.x + label.width / 2 <= PLOT.width + 5);
      assert.ok(label.width >= 60);
    }
});

test("angles start on the right and go clockwise", () => {
  assert.deepEqual(pointAt(0, 100), { x: PLOT.x + 100, y: PLOT.y });
  assert.equal(Math.round(pointAt(90, 100).y), PLOT.y + 100);
});
