// The mailbox itself: what an administrator chose, how reading goes, and what the page shows of that. The mails that came in are
// in mails.ts.
import { HttpError, type Platform } from "@rond/platform";
import en from "../mail/texts/en.json";
import nl from "../mail/texts/nl.json";
import { plainAddress } from "./place.js";

const MINUTE = 60_000;
/** How long it may go wrong before the page is worried, and before somebody gets a mail. */
const FAILING_AFTER = 15 * MINUTE;
const ALERT_AFTER = 60 * MINUTE;
const DAY = 24 * 60 * MINUTE;
/** Minutes to the next look, after 1, 2, 3 ... that went wrong in a row. */
const AGAIN = [1, 2, 5, 10, 15];
/** Exchange remembers a refusal for as long as somebody keeps asking, half an hour at most. */
const AGAIN_REFUSED = [1, 35];
const MOST_WAIT = 60;

type Off = "byHand" | "moved" | "tooWide";

/** What an administrator chose. A backup that is put back turns `on` off and writes down `restoredAt`: that happens in the platform. */
interface Choice {
  on: boolean;
  off?: Off;
  restoredAt?: string;
  /** The one that `startAt` and all mails are about. */
  mailbox: string | null;
  startAt: string | null;
  categoryId: number | null;
  own: string[];
  /** The address of who turned it on. That mailbox has to stay closed. */
  by: string | null;
}
const NO_CHOICE: Choice = { on: false, mailbox: null, startAt: null, categoryId: null, own: [], by: null };

/** How it goes since it was turned on. */
interface Progress {
  lastOkAt: string | null;
  failingSince: string | null;
  error: string | null;
  inARow: number;
  nextAt: string | null;
  inbox: number | null;
  /** What the token could open when Rond last tried another mailbox. Null: it still has to. */
  opens: string | null;
  othersClosed: boolean | null;
  /** Somebody got a mail that it does not work. Not when that mail could not go out either: Microsoft can be gone for both. */
  alerted: boolean;
  /** Something new waits, and nobody got a mail about that yet. */
  news: boolean;
  newsAt: string | null;
}
const NO_PROGRESS: Progress = { lastOkAt: null, failingSince: null, error: null, inARow: 0, nextAt: null, inbox: null, opens: null, othersClosed: null, alerted: false, news: false, newsAt: null };

/** Now, or so many minutes from now. */
export const at = (minutes = 0) => new Date(Date.now() + minutes * MINUTE).toISOString();

export class Mailbox {
  constructor(private platform: Platform) {}

  private get db() {
    return this.platform.ctx.db;
  }
  private get graph() {
    return this.platform.mail.graph;
  }

  get choice(): Choice {
    const choice: Choice = { ...NO_CHOICE, ...this.platform.ctx.settings.get("mailIn", {}) };
    if (!choice.on) return choice;
    const { via, mailbox } = this.platform.mail.getConfig();
    if (via === "microsoft" && plainAddress(mailbox) === choice.mailbox) return choice;
    this.turnOff("moved"); // or all that lies in the other mailbox would become a ticket
    return { ...choice, on: false, off: "moved" };
  }
  choose(change: Partial<Choice>) {
    this.platform.ctx.settings.set("mailIn", { ...NO_CHOICE, ...this.platform.ctx.settings.get("mailIn", {}), ...change });
  }
  get progress(): Progress {
    return { ...NO_PROGRESS, ...this.platform.ctx.settings.get("mailInState", {}) };
  }
  note(change: Partial<Progress>) {
    this.platform.ctx.settings.set("mailInState", { ...this.progress, ...change });
  }

  /** The one that Rond sends from, when that is in Microsoft 365. */
  get address() {
    const { enabled, via, mailbox } = this.platform.mail.getConfig();
    return enabled && via === "microsoft" ? plainAddress(mailbox) : null;
  }
  /** Who has an address in one of these is a colleague. */
  get domains() {
    return this.platform.sso.getConfig().allowedDomains;
  }
  /** What has to be right before anybody asks Microsoft something. */
  ready() {
    const { address } = this;
    if (!address) throw new HttpError(409, "mailbox_needs_microsoft");
    if (this.domains.length === 0) throw new HttpError(409, "mailbox_needs_domain");
    return address;
  }

  get state(): "off" | "waiting" | "ok" | "failing" {
    if (!this.choice.on) return "off";
    const { lastOkAt, failingSince } = this.progress;
    if (!lastOkAt) return "waiting";
    return failingSince && Date.now() - Date.parse(failingSince) >= FAILING_AFTER ? "failing" : "ok";
  }
  /** For every mail that goes out: whether an answer to it gets anywhere. Also when it fails for a while: nothing gets lost. */
  forMail() {
    const { on, mailbox } = this.choice;
    return { address: mailbox ?? "", reads: on && this.progress.lastOkAt !== null };
  }

  /** `by`: the address of who asks. */
  async turnOn(by: string | null, { categoryId = this.choice.categoryId, own }: { categoryId?: number | null; own?: string[] }) {
    const address = this.ready();
    this.mustBeOpenCategory(categoryId);
    let startAt = at();
    const other = by === address ? null : by;
    let found: Partial<Progress> = { error: "mailbox_denied", failingSince: startAt, inARow: 1, nextAt: at(AGAIN_REFUSED[0]) };
    try {
      const { total, now } = await this.graph.inbox(address);
      // The clock of Rond is ahead: then the first mail after this would come too early. The other one is in whole seconds.
      if (Date.parse(now) + 1000 < Date.now()) startAt = now;
      const { tooWide, ...others } = await this.others(other);
      if (tooWide) throw new HttpError(400, "mailbox_too_wide", tooWide);
      found = { inbox: total, ...others, lastOkAt: at(), nextAt: at() };
    } catch (err) {
      // Permission takes up to two hours to get through at Microsoft. Then the first look that works does the rest.
      if ((err as HttpError).code !== "mailbox_denied") throw err;
    }
    // Somebody can have changed something while Microsoft was thinking.
    if (this.ready() !== address) throw new HttpError(409, "mailbox_needs_microsoft");
    this.db.transaction(() => {
      this.mustBeOpenCategory(categoryId);
      const { on, off, restoredAt, ...before } = this.choice;
      // What came in after that backup was made is still in the mailbox, and Rond does not know it any more.
      const goesOn = before.mailbox === address && (on || restoredAt !== undefined);
      if (!goesOn) this.letGo();
      this.platform.ctx.settings.set("mailIn", { ...before, on: true, mailbox: address, startAt: goesOn ? before.startAt : startAt, categoryId, by: other });
      const { news, newsAt } = this.progress;
      this.platform.ctx.settings.set("mailInState", { ...NO_PROGRESS, news, newsAt, ...found });
      if (own) this.setOwn(own);
    });
  }

  turnOff(off: Off) {
    this.db.transaction(() => {
      this.choose({ on: false, off });
      this.letGo();
    });
  }
  /** What was not done yet stays in the mailbox: when somebody turns it on again, Rond begins with the mail from that moment on. */
  private letGo() {
    this.db.prepare("UPDATE mail_in SET state = 'waiting' WHERE state = 'new' AND reason IS NOT NULL").run();
    this.db.prepare("UPDATE mail_in SET state = 'quiet', sender = NULL, sender_name = NULL, subject = NULL WHERE state = 'new'").run();
  }

  setCategory(categoryId: number) {
    this.mustBeOpenCategory(categoryId);
    this.choose({ categoryId });
  }
  /** With another address, what waits because it was not for us can be for us after all. */
  setOwn(own: string[]) {
    const { on, mailbox } = this.choice;
    this.choose({ own: [...new Set(own)].filter((address) => address !== mailbox) });
    if (on) this.db.prepare("UPDATE mail_in SET state = 'new', tries = 0, next_try_at = NULL WHERE state = 'waiting' AND reason = 'notForUs'").run();
  }
  private mustBeOpenCategory(id: number | null) {
    if (!this.db.prepare("SELECT 1 FROM categories WHERE id = ? AND archived = 0").get(id)) throw new HttpError(400, "category_unknown");
  }

  /** Whether the app can open other mailboxes than ours. It stands in the token, or the mailbox of `by` shows it. */
  private async others(by: string | null) {
    const everybody = await this.graph.opensAll();
    const open = by ? await this.graph.opens(by) : null;
    const tooWide = open || (open === null && everybody.length > 0) ? (everybody.length > 0 ? "entra" : "exchange") : null;
    return { tooWide, opens: everybody.join(" "), othersClosed: open === null ? null : !open };
  }
  /**
   * Before Rond takes a mail: does it see what it may see, and nothing else? Gives false when that turned reading off. Without a
   * new token with something else in it, this asks Microsoft nothing.
   */
  async isOursAlone(address: string) {
    const { by } = this.choice;
    const { opens, inbox } = this.progress;
    // As long as our own mailbox is closed, another one that is closed says nothing.
    if (inbox === null) this.note({ inbox: (await this.graph.inbox(address)).total });
    if (opens === (await this.graph.opensAll()).join(" ")) return true;
    const { tooWide, ...others } = await this.others(by);
    if (!tooWide) this.note(others);
    else {
      this.turnOff("tooWide");
      await this.alert("tooWide");
    }
    return !tooWide;
  }

  /** After every look: when is the next one, and does somebody have to know? */
  async ended(failure?: { code: string; retryAfterS?: number }) {
    const { failingSince, error, inARow, alerted, lastOkAt, news, newsAt } = this.progress;
    // Not while Microsoft still has to let Rond in: whoever turned it on knows that.
    const isLong = (since: string | null) => lastOkAt !== null && since !== null && Date.now() - Date.parse(since) >= ALERT_AFTER;
    if (failure) {
      const refused = failure.code === "mailbox_denied";
      const nth = refused === (error === "mailbox_denied") ? inARow + 1 : 1;
      const waits = refused ? AGAIN_REFUSED : AGAIN;
      const wait = Math.min(Math.max(waits[Math.min(nth, waits.length) - 1]!, (failure.retryAfterS ?? 0) / 60), MOST_WAIT);
      const since = failingSince ?? at();
      this.note({ error: failure.code, failingSince: since, inARow: nth, nextAt: at(wait) });
      if (!alerted && isLong(since) && (await this.alert("down"))) this.note({ alerted: true });
      return;
    }
    const tellNews = news && !(newsAt && Date.now() - Date.parse(newsAt) < DAY);
    this.note({ lastOkAt: at(), failingSince: null, error: null, inARow: 0, nextAt: at(1), alerted: false, ...(tellNews ? { news: false, newsAt: at() } : {}) });
    if (isLong(failingSince)) await this.alert("up", Date.now() - Date.parse(failingSince!));
    if (tellNews) await this.alert("waits");
  }
  /** Whether it is time for the next look. Nothing is ever more than an hour away, unless somebody set the clock. */
  get isDue() {
    const next = Date.parse(this.progress.nextAt ?? "") - Date.now();
    return !(next > 0 && next <= MOST_WAIT * MINUTE);
  }

  /** In both languages, like those about backups. Without a word of who mailed: it is not certain who gets this. Gives whether it went. */
  private alert(kind: keyof typeof en.alerts, ms = 0) {
    const { mailbox } = this.choice;
    const [english, dutch] = [en, nl].map((texts) => texts.alerts[kind]) as [(typeof en.alerts)["down"], (typeof en.alerts)["down"]];
    const url = this.platform.publicUrl();
    const long = (language: "en" | "nl") => new Intl.NumberFormat(language, { style: "unit", unit: "hour", unitDisplay: "long" }).format(Math.round(ms / ALERT_AFTER));
    const text = [english.text.replace("{{long}}", long("en")), dutch.text.replace("{{long}}", long("nl"))].map((part) => part.replace("{{mailbox}}", mailbox ?? "")).join("\n\n");
    return this.platform.mail.alert(`${english.subject} / ${dutch.subject}`, url ? `${text}\n\n${url}/settings/mailbox` : text);
  }
}
