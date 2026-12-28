/** The list of software, and tickets about it. Who may do what is in access.test.ts. */
import type { MailMessage } from "@rond/platform";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TicketSummary } from "../server/ticket-view.ts";
import { ok, refused, report, somebody, startRond, upload, type Somebody, type TestPlatform } from "./helpers.ts";
import { addSoftware, decline, idea, plan, read, software } from "./proposals-world.ts";

let t: TestPlatform;
let [jan, fixer, milan, lead, admin] = [] as unknown as Somebody[];
test.beforeEach(async () => {
  t = await startRond();
  t.p.ctx.db.prepare("UPDATE users SET roles = '[]'").run(); // the first administrator would only be in the way
  jan = somebody(t, "jan");
  fixer = somebody(t, "fixer", ["fixer"]);
  milan = somebody(t, "milan", ["fixer"]);
  lead = somebody(t, "lead", ["lead"]);
  admin = somebody(t, "boss", ["admin"]);
});
test.afterEach(() => t.stop());

const change = (id: number, body: object, who = fixer) => who("PATCH", `/api/software/${id}`, body);
const setCategory = (id: number, body: object) => ok(admin("PUT", `/api/settings/categories/${id}`, body));
const events = () => (t.p.ctx.db.prepare("SELECT COUNT(*) AS n FROM ticket_messages").get() as { n: number }).n;

test("software: added, changed and put away, by name", async () => {
  await setCategory(2, { fixerIds: [milan.id] });
  const player = await addSoftware(fixer, "  Player\n1 ".replace("\n", " ").trim(), { about: "Plays clips", icon: "tv", url: "HTTPS://Player.example.com", categoryId: 2 });
  assert.deepEqual(player, { id: player.id, name: "Player 1", about: "Plays clips", icon: "tv", url: "https://player.example.com/", archived: false, categoryId: 2, goesTo: [milan.person], bugs: 0, ideas: 0 });
  await addSoftware(lead, "agenda");
  await addSoftware(lead, "Zoom desk");
  assert.deepEqual((await software(jan)).map((s) => s.name), ["agenda", "Player 1", "Zoom desk"]);

  await ok(change(player.id, { name: "PLAYER 1" })); // its own name is not taken
  assert.deepEqual((await software(jan))[1], { ...player, name: "PLAYER 1" });
  await ok(change(player.id, { archived: true }));
  assert.deepEqual((await software(jan)).map((s) => s.name), ["agenda", "Zoom desk"]);
  assert.deepEqual((await software(lead)).map((s) => [s.name, s.archived]), [["agenda", false], ["Zoom desk", false], ["PLAYER 1", true]]);
  await ok(change(player.id, { archived: false }));

  await ok(admin("DELETE", `/api/software/${player.id}`));
  await refused(admin("DELETE", `/api/software/${player.id}`), 404, "not_found");
  await refused(change(player.id, { about: "x" }), 404, "not_found");
});

test("what is refused, and then nothing changes", async () => {
  const { id } = await addSoftware(fixer);
  await setCategory(3, { archived: true });
  const before = await software(fixer);
  const whole = { name: "Other", about: "", icon: "app", url: "", categoryId: null };
  for (const [wrong, status, code] of [
    [{ name: "player" }, 409, "software_name_taken"],
    [{ url: "player.example.com" }, 400, "address_invalid"],
    [{ url: "javascript:alert(1)" }, 400, "address_invalid"],
    [{ url: "/tickets/1" }, 400, "address_invalid"],
    [{ url: "https://name:password@example.com" }, 400, "address_invalid"],
    [{ url: `https://example.com/${"x".repeat(500)}` }, 400, "address_invalid"],
    [{ categoryId: 3 }, 400, "category_unknown"],
    [{ categoryId: 99 }, 400, "category_unknown"],
    [{ name: "x" }, 400, "validation_failed"],
    [{ about: "x".repeat(141) }, 400, "validation_failed"],
    [{ icon: "skull" }, 400, "validation_failed"],
    [{ bugs: 3 }, 400, "validation_failed"],
  ] as const) {
    await refused(fixer("POST", "/api/software", { ...whole, ...wrong }), status, code);
    if (code !== "software_name_taken") await refused(change(id, wrong), status, code);
  }
  const other = await addSoftware(fixer, "Radio");
  await refused(change(other.id, { name: "PLAYER" }), 409, "software_name_taken");
  await ok(admin("DELETE", `/api/software/${other.id}`));
  assert.deepEqual(await software(fixer), before);
});

test("a category that is put away or deleted counts as none", async () => {
  const { id } = await addSoftware(fixer, "Player", { categoryId: 2 });
  await setCategory(2, { archived: true });
  const none = async () => {
    const [s] = await software(jan);
    assert.deepEqual([s!.categoryId, s!.goesTo], [null, []]);
  };
  await none();
  await ok(change(id, { about: "Plays clips" }));
  await setCategory(2, { archived: false });
  assert.equal((await software(jan))[0]!.categoryId, 2);
  await ok(admin("DELETE", "/api/settings/categories/2"));
  await none();
});

test("the numbers: open tickets and open ideas about it, for everybody", async () => {
  const { id } = await addSoftware(fixer);
  await addSoftware(fixer, "Radio");
  const [first] = [await report(jan, { softwareId: id }), await report(milan, { softwareId: id }), await report(jan, { title: "Nothing to do with it" })];
  const declined = await idea(jan, "Louder", { softwareId: id });
  await idea(jan, "Softer", { softwareId: id });
  await plan(fixer, "New buttons", { softwareId: id });
  await ok(jan("POST", `/api/tickets/${first}/close`));
  await decline(lead, declined.id);
  assert.deepEqual((await software(jan)).map((s) => [s.name, s.bugs, s.ideas]), [["Player", 1, 1], ["Radio", 0, 0]]);

  const { db } = t.p.ctx;
  const asked = new Set<string>();
  const prepare = db.prepare.bind(db);
  db.prepare = (sql) => prepare((asked.add(sql), sql));
  await software(jan);
  const steps = [...asked].flatMap((sql) => (prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((step) => step.detail));
  const walks = steps.filter((step) => /(tickets|proposals)\b/.test(step));
  assert.equal(walks.length, 2);
  for (const step of walks) assert.match(step, /USING (COVERING )?INDEX (tickets_open|proposals_open)/);
});

test("a ticket about software: who sees the ticket sees it, and it stays when the software goes", async () => {
  const { id, name, icon } = await addSoftware(fixer);
  const ticket = await report(jan, { softwareId: id });
  const about = { id, name, icon };
  assert.deepEqual((await ok(jan("GET", `/api/tickets/${ticket}`))).software, about);
  for (const [who, url] of [[jan, "/api/tickets/mine"], [fixer, "/api/tickets"]] as const) assert.deepEqual((await ok<{ tickets: TicketSummary[] }>(who("GET", url))).tickets[0]!.software, about);
  await ok(change(id, { archived: true }));
  assert.deepEqual((await ok(jan("GET", `/api/tickets/${ticket}`))).software, about);
  for (const softwareId of [id, 999]) await refused(jan("POST", "/api/tickets", { categoryId: 1, title: "No light", body: "x", softwareId }), 400, "software_unknown");
  const about2 = await idea(jan, "Louder");
  await ok(admin("DELETE", `/api/software/${id}`));
  assert.equal((await ok(jan("GET", `/api/tickets/${ticket}`))).software, null);
  assert.equal((await read(jan, about2.id)).software, null);
});

test("other software in a ticket: no line in the history, not new for anybody", async () => {
  const [player, radio] = [await addSoftware(fixer), await addSoftware(fixer, "Radio")];
  const ticket = await report(jan, { softwareId: player.id });
  const url = `/api/tickets/${ticket}`;
  const before = await ok(jan("GET", url));
  assert.equal((await ok(fixer("PATCH", url, { softwareId: radio.id }))).software!.name, "Radio");
  const after = await ok(jan("GET", url));
  assert.deepEqual([after.updatedAt, after.unread, after.messages, events()], [before.updatedAt, false, [], 0]);
  await ok(change(radio.id, { archived: true }));
  await ok(fixer("PATCH", url, { softwareId: radio.id, categoryId: 2 })); // it is about that already
  await refused(fixer("PATCH", url, { softwareId: 999, categoryId: 3 }), 400, "software_unknown");
  assert.equal((await ok(fixer("GET", url))).category.id, 2, "all of it or nothing");
  assert.equal((await ok(fixer("PATCH", url, { softwareId: null }))).software, null);
  await refused(fixer("PATCH", url, { softwareId: radio.id }), 400, "software_unknown");
});

test("the same report again is one ticket; the same words about other software are two", async () => {
  const [player, radio] = [await addSoftware(fixer), await addSoftware(fixer, "Radio")];
  const first = await report(jan, { softwareId: player.id });
  assert.equal(await report(jan, { softwareId: player.id }), first);
  const others = [await report(jan, { softwareId: radio.id }), await report(jan)];
  assert.equal(new Set([first, ...others]).size, 3);
  await ok(change(player.id, { archived: true }));
  assert.equal(await report(jan, { softwareId: player.id }), first, "put away meanwhile");

  // A colleague was quick, and the answer got lost. The pictures were sent only once.
  const attachmentIds = [await upload(jan)];
  const withPicture = await report(jan, { softwareId: radio.id, attachmentIds });
  await ok(fixer("PATCH", `/api/tickets/${withPicture}`, { softwareId: null }));
  assert.equal(await report(jan, { softwareId: radio.id, attachmentIds }), withPicture);
});

test("the mail to who gets it names the software, the one to who reported it does not", async () => {
  const sent: MailMessage[] = [];
  t.p.mail.saveConfig({ enabled: true, host: "mail.example.com", fromAddress: "rond@example.com" });
  t.p.mail.open = async () => ({ outdated: false, send: async (mail) => sent.push(mail) as never, close: () => undefined });
  const { id } = await addSoftware(fixer, "Player $& {{actor}}");
  const waiting = () => (t.p.ctx.db.prepare("SELECT COUNT(*) AS n FROM mail_outbox").get() as { n: number }).n;
  const allSent = async () => {
    while (waiting()) await new Promise((resolve) => setTimeout(resolve, 1));
    return sent.splice(0);
  };
  const ticket = await report(jan, { softwareId: id });
  const mails = await allSent();
  assert.deepEqual(mails.map((m) => m.to).sort(), ["fixer@example.com", "milan@example.com"]);
  for (const m of mails) assert.match(m.text, /\n\nSoftware: Player \$& \{\{actor\}\}\n\njan reported something/);
  await ok(lead("PUT", `/api/tickets/${ticket}/assignee`, { userId: milan.id }));
  for (const m of await allSent()) assert.equal(m.text.includes("Software: "), m.to === "milan@example.com");
  await ok(fixer("PATCH", `/api/tickets/${ticket}`, { softwareId: null }));
  assert.deepEqual([await allSent(), events()], [[], 1]);
  await report(jan, { title: "No light" });
  for (const m of await allSent()) assert.doesNotMatch(m.text, /Software/);
});
