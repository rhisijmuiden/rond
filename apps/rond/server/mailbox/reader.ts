// Looks in the mailbox once a minute, and makes of every mail what take.ts says. An administrator can do the rest by hand.
import { HttpError, MailboxTrouble, type GraphMessage, type Platform } from "@rond/platform";
import type { FastifyInstance } from "fastify";
import type { AttachmentStore } from "../attachments.js";
import { mailAddress } from "../people.js";
import { findTicket, type StoredMail } from "../ticket-view.js";
import type { TicketWork } from "../ticket-work.js";
import { bring, chosen, howMany, type Along } from "./files.js";
import type { MailRow, Mails } from "./mails.js";
import { isAbout } from "./place.js";
import { at, type Mailbox } from "./state.js";
import { decide, isStranger, textOf, wordsOf } from "./take.js";
import { words } from "./words.js";

const CHECK_EVERY_MS = 5_000;
const HOUR = 60 * 60_000;
/** Minutes to the next attempt for one mail. So the fourth is the last. */
const WAITS = [1, 5, 15];
/** With less in a page the usual look, for what is new, is a small question. */
const PAGE = { news: 50, all: 1000 };
/** With these nobody checked who the sender is. */
const NOT_CHECKED = ["unsure", "bounce", "unreadable", "outside", "automatic"];

/** What a ticket or a message gets out of a mail. */
interface Taken {
  personId: number;
  /** Null: a new ticket. */
  ticketId: number | null;
  note: boolean;
  /** Null: the ticket says it already. */
  subject: string | null;
  text: string;
  /** Another mail stood in it, and that stayed out. */
  cut?: boolean;
  along: Along;
  /** The reporter got this mail himself. */
  hasIt?: boolean;
  /** The administrator who did it. */
  byHand?: { id: number; unchecked: boolean };
}
const NO_FILES: Along = { taken: [], left: [], locked: false };

export class Reader {
  private looking: Promise<void> | null = null;
  private closed = false;
  /** When Rond went through the whole list. Never after a start, or after a list that broke off: older mail can lie behind what is known already. */
  private readAllAt = 0;
  private cleanedAt = 0;
  constructor(
    private platform: Platform,
    private mailbox: Mailbox,
    private mails: Mails,
    private work: TicketWork,
    private attachments: AttachmentStore,
  ) {}

  private get db() {
    return this.platform.ctx.db;
  }
  private get graph() {
    return this.platform.mail.graph;
  }

  /** Looks now. Never two at once: whoever asks in the meantime waits for the same. */
  look() {
    return (this.looking ??= this.round().finally(() => (this.looking = null)));
  }

  private async round() {
    const { on, startAt } = this.mailbox.choice;
    if (!on) return;
    /** Somebody can turn it off, or off and on again, while Microsoft is thinking. */
    const goesOn = () => {
      const { choice } = this.mailbox;
      return !this.closed && choice.on && choice.startAt === startAt;
    };
    let failure: { code: string; retryAfterS?: number } | undefined;
    try {
      const address = this.mailbox.ready();
      if (!(await this.mailbox.isOursAlone(address))) return;
      await this.list(address, startAt!, goesOn);
      for (let row; goesOn() && (row = this.mails.next()); ) await this.workOff(address, row);
    } catch (err) {
      const known = err instanceof HttpError;
      if (known) this.platform.ctx.log.warn({ code: err.code, said: (err.cause as Error | undefined)?.message }, "reading the mailbox failed");
      else this.platform.ctx.log.error({ err }, "reading the mailbox failed");
      failure = known ? err : { code: "mailbox_unreachable" };
    }
    if (goesOn()) await this.mailbox.ended(failure);
  }

  /** Newest first. Page by page goes in the table, and everything after that works from there. */
  private async list(address: string, since: string, goesOn: () => boolean) {
    const all = Date.now() - this.readAllAt >= 24 * HOUR;
    const readAllAt = all ? Date.now() : this.readAllAt;
    this.readAllAt = 0; // until it got through
    for await (const page of this.graph.list(address, since, all ? PAGE.all : PAGE.news)) {
      if (!goesOn()) return;
      const news = this.db.transaction(() => page.filter((mail) => this.mails.writeDown(mail)).length);
      if (!all && news === 0) break;
    }
    this.readAllAt = readAllAt;
  }

  private async workOff(address: string, row: MailRow) {
    if (row.tries > WAITS.length) return this.wait(row, { reason: "unreadable", text: row.text ?? undefined });
    // First the attempt, then the work: a mail that makes Rond fall over counts as well.
    this.mails.attempt(row.id, row.tries + 1, at(WAITS[row.tries] ?? 0));
    try {
      const mail = await this.graph.read(address, row.graph_id);
      if (mail) await this.take(address, row, mail, row.tries === WAITS.length);
      // Somebody deleted it. When it waited here before, it waits again, with the words that Rond has.
      else if (row.reason) this.mails.end(row, { state: "waiting", reason: row.reason, text: row.text ?? undefined });
      else this.mails.end(row, { state: "gone" });
    } catch (err) {
      if (err instanceof MailboxTrouble) {
        if (!err.counts) this.mails.attempt(row.id, row.tries, row.next_try_at);
        throw err;
      }
      if ((err as HttpError).code === "mail_done") return; // somebody turned it off, or was first
      this.platform.ctx.log.warn({ mail: row.id, attempt: row.tries + 1, error: this.nameOf(err) }, "a mail did not work");
    }
  }
  /** For the log: no words out of a mail, and those can be in the text of an error. Then the place is enough. What the platform says about an answer of Microsoft has none. */
  private nameOf(err: unknown) {
    const { name, message, code, stack } = err as Error & { code?: string };
    return /^HTTP \d{3}\b/.test(message) ? message : [name, code, stack?.split("\n").find((line) => line.startsWith("    at "))?.trim()].filter(Boolean).join(" ");
  }

  /** `last`: the last attempt, so what does not come now stays out. */
  private async take(address: string, row: MailRow, mail: GraphMessage, last: boolean) {
    const world = this.mails.world(row);
    let outcome = decide(mail, world, 0);
    let along = NO_FILES;
    if (outcome.to === "new" || outcome.to === "ticket" || (outcome.to === "check" && outcome.reason === "empty")) {
      along = await bring(this.graph, address, row.graph_id, last);
      // Only a photo is a report too. And while the files came in, somebody can have deleted that ticket.
      outcome = decide(mail, world, howMany(along));
      // The words of such a mail are those of Microsoft.
      if (along.locked && outcome.to !== "quiet") outcome = { to: "check", reason: "empty", ticketId: "ticketId" in outcome ? outcome.ticketId : undefined };
    }
    if (outcome.to === "later") return this.mails.attempt(row.id, row.tries, at(1));
    if (outcome.to === "check") return this.wait(row, outcome);
    if (outcome.to === "quiet") {
      const { reason, ticketId, bounced } = outcome;
      return this.db.transaction(() => {
        this.mails.end(row, { state: "quiet", reason, ticketId });
        if (bounced !== undefined) this.bounced(bounced);
      });
    }
    const personId = outcome.from.id ?? this.platform.sso.addPerson(outcome.from.address, row.sender_name);
    const ticketId = outcome.to === "ticket" ? outcome.ticketId : null;
    try {
      const { text, cut } = outcome;
      const answer = outcome.to === "ticket" ? outcome : null;
      await this.become(row, { personId, ticketId, note: answer?.as === "note", hasIt: answer?.hasIt, subject: answer ? null : (mail.subject ?? ""), text, cut, along });
    } catch (err) {
      if ((err as HttpError).statusCode !== 429) throw err;
      this.wait(row, { reason: "tooMany", ticketId: ticketId ?? undefined, text: outcome.whole });
    }
  }

  private wait(row: MailRow, { reason, ticketId, text, detail }: { reason: string; ticketId?: number; text?: string; detail?: string }) {
    this.db.transaction(() => {
      this.mails.end(row, { state: "waiting", reason, ticketId, text, detail });
      if (row.state === "new" && reason !== row.reason) this.mailbox.note({ news: true }); // not when somebody is looking at it right now
    });
  }
  /** That a mail did not arrive says nothing about another address, so the address is what counts. */
  private bounced(userId: number) {
    const user = this.db.prepare("SELECT email, username FROM users WHERE id = ?").get(userId) as { email: string | null; username: string } | undefined;
    if (user) this.db.prepare("UPDATE users SET mail_bounced = ? WHERE id = ?").run(mailAddress(user), userId);
  }

  /** Makes a ticket of a mail, or a message in one. All of it or nothing, and exactly once. */
  private async become(row: MailRow, { personId, ticketId, note, hasIt, subject, text, cut, along, byHand }: Taken) {
    const person = this.db.prepare("SELECT language, COALESCE(NULLIF(TRIM(display_name), ''), username) AS name FROM users WHERE id = ?").get(personId) as { language: "en" | "nl"; name: string };
    const { taken, left, small } = chosen(along, text);
    const leftOut = [...left];
    const attachmentIds: string[] = [];
    try {
      // The files first: that takes a while, and in a transaction nothing can wait.
      for (const file of taken) {
        if (this.attachments.hasRoom()) attachmentIds.push(await this.attachments.keep(personId, file));
        else leftOut.push({ name: file.name, why: "failed" });
      }
      const sent = [...taken.map((file) => ({ picture: file.type !== "file" })), ...left.filter((file) => file.name).map(() => ({ picture: false }))];
      const { title, body, cut: tooLong } = words({ opens: ticketId === null, subject, text, name: person.name, files: sent }, person.language);
      const mail: StoredMail = {
        at: row.received_at,
        ...(leftOut.length > 0 && { leftOut }),
        ...(small > 0 && { small }),
        ...((cut || tooLong) && { cut: true as const }),
        ...(byHand?.unchecked && { takenInBy: byHand.id }),
      };
      return this.db.transaction(() => {
        const id = ticketId ?? this.work.create(personId, { categoryId: this.mailbox.choice.categoryId!, title, body, attachmentIds, mail }, !byHand);
        if (ticketId !== null) this.work.write(findTicket(this.db, ticketId)!, personId, { body, note, waiting: false, attachmentIds, mail, hasIt }, !byHand);
        this.mails.end(row, { state: ticketId === null ? "ticket" : "answer", ticketId: id });
        this.mails.endCopies(row, id);
        if (!byHand?.unchecked) this.db.prepare("UPDATE users SET mail_bounced = NULL WHERE id = ?").run(personId); // this address works
        return id;
      });
    } catch (err) {
      this.attachments.drop(attachmentIds);
      throw err;
    }
  }

  // ---- by hand -------------------------------------------------------------

  /** The mail as it is now, or null when it is gone. What goes wrong is for whoever asks. */
  private async fetch(row: MailRow) {
    const { mailbox } = this.mailbox.choice;
    return this.graph.read(mailbox!, row.graph_id).catch((err) => {
      if (err instanceof HttpError) throw err;
      this.platform.ctx.log.warn({ mail: row.id, error: this.nameOf(err) }, "a mail did not work");
      throw new HttpError(502, "mailbox_unreachable");
    });
  }

  /** Makes a ticket of a mail that waits, or adds it to one, for this person or else for the sender. Gives where it is now, and whether only staff can read it. */
  async takeIn(id: number, adminId: number, { personId, ticketId = null }: { personId?: number; ticketId?: number | null }) {
    const row = this.mails.onPage(id);
    const exists = (table: "tickets" | "users", rowId: number) => !!this.db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(rowId);
    const mustBeThere = () => {
      if (ticketId !== null && !exists("tickets", ticketId)) throw new HttpError(404, "ticket_unknown");
      if (personId === undefined ? !this.mails.whoHas(row.sender) : !exists("users", personId)) throw new HttpError(400, "person_needed");
    };
    mustBeThere();
    const mail = await this.fetch(row);
    if (!mail && row.text === null) throw new HttpError(404, "mail_gone");
    const along = mail ? await bring(this.graph, this.mailbox.choice.mailbox!, row.graph_id, true) : NO_FILES;
    // From here on somebody else can have been first, also with the account.
    this.mails.onPage(id);
    mustBeThere();
    const whole = mail && !along.locked ? (textOf(mail) ?? "") : (row.text ?? "");
    const subject = mail?.subject ?? row.subject ?? "";
    const { text: found, cut } = wordsOf(mail, whole, subject, this.mails.world(row), howMany(along), true);
    // Nothing new in it, and nothing else either: then all of it.
    const text = found || (howMany(along) > 0 ? "" : whole);
    const ticket = ticketId === null ? undefined : findTicket(this.db, ticketId)!;
    const senderId = this.mails.whoHas(row.sender)?.id ?? null;
    const reporterId = personId ?? senderId ?? this.platform.sso.addPerson(row.sender!, row.sender_name);
    // All of it can hold words that were only for colleagues.
    const note = !!ticket && (ticket.reporterId !== reporterId || text !== found);
    const made = await this.become(row, {
      personId: reporterId,
      ticketId,
      note,
      subject: ticket && isAbout(subject, ticket.title) ? null : subject,
      text,
      cut: cut && !!found,
      along,
      byHand: { id: adminId, unchecked: NOT_CHECKED.includes(row.reason!) || (personId !== undefined && personId !== senderId) },
    });
    return { ticketId: made, note };
  }

  /** Decides once more about a mail that waits, for example after somebody changed the settings. */
  async again(id: number) {
    const row = this.mails.onPage(id);
    if (isStranger(row.sender, this.mailbox.domains)) return;
    const mail = await this.fetch(row);
    if (!mail) throw new HttpError(404, "mail_gone");
    await this.take(this.mailbox.choice.mailbox!, row, mail, true);
  }

  start(server: FastifyInstance) {
    const { log } = this.platform.ctx;
    const tick = () => {
      try {
        if (Date.now() - this.cleanedAt >= HOUR) {
          this.cleanedAt = Date.now();
          this.mails.cleanUp();
        }
        if (this.mailbox.isDue) this.wake();
      } catch (err) {
        log.error({ err }, "reading the mailbox failed");
      }
    };
    tick();
    const timer = setInterval(tick, CHECK_EVERY_MS).unref();
    // Somebody repaired something. But Exchange remembers a refusal for as long as somebody keeps asking.
    this.platform.mail.onRepaired(() => {
      const { error } = this.mailbox.progress;
      if (error && error !== "mailbox_denied") this.wake();
    });
    // Stopping: no next mail. The one that is being worked on may finish.
    server.addHook("preClose", async () => {
      this.closed = true;
      clearInterval(timer);
    });
    server.addHook("onClose", async () => {
      await this.looking?.catch(() => undefined);
    });
  }
  /** Looks without waiting for it. */
  wake() {
    this.look().catch((err) => this.platform.ctx.log.error({ err }, "reading the mailbox failed"));
  }
}
