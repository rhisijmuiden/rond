/** Rond with a mailbox in Microsoft 365, and the people around it. For the tests of what comes in by mail. */
import assert from "node:assert/strict";
import { SESSION_COOKIE, startSession, type Role } from "@rond/platform";
import { startGraphMock, type GraphMock } from "../../../packages/platform/test/graph-mock.ts";
import { browser } from "../../../packages/platform/test/helpers.ts";
import type { Delivery, Item, MailboxMock } from "../../../packages/platform/test/mailbox-mock.ts";
import type { Message, Ticket } from "../server/ticket-view.ts";
import { ok, somebody, startRond, type Somebody, type TestPlatform } from "./helpers.ts";

export const BOX = "support@example.com";
const APP = { tenantId: "11111111-2222-3333-4444-555555555555", clientId: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", clientSecret: "the secret of the app" };

/** The page of the administrator. */
export interface Page {
  [key: string]: unknown;
  state: string;
  off: string | null;
  error: string | null;
  check: number;
  other: number;
}
export interface Piled {
  id: number;
  reason: string;
  sender: { address: string | null; name: string | null; person: { id: number; name: string } | null };
  subject: string;
  text: string | null;
  ticket: { id: number; title: string } | null;
  detail: string | null;
}
export type Piles = { check: Piled[]; other: Piled[] };

export class MailWorld {
  readonly admin: Somebody;
  private constructor(public t: TestPlatform, readonly graph: GraphMock) {
    this.db.prepare("UPDATE users SET roles = '[]'").run(); // the first administrator would only be in the way
    this.admin = this.person("alex", ["admin"]);
  }

  /** Reading is off, everything else is there: a sign-in with Microsoft, and Rond sends from the mailbox. */
  static async start() {
    const graph = await startGraphMock();
    Object.assign(process.env, { ROND_SSO_AUTHORITY: `${graph.base}/login`, ROND_GRAPH_URL: `${graph.base}/graph/v1.0`, ROND_GRAPH_BACKOFF_MS: "1" });
    const t = await startRond();
    t.p.sso.saveConfig({ ...APP, enabled: true, publicUrl: "https://rond.example.com", allowedDomains: ["example.com"] });
    t.p.mail.saveConfig({ enabled: true, via: "microsoft", mailbox: BOX, alertRecipients: ["alerts@example.com"] });
    return new MailWorld(t, graph);
  }
  /** Rond stops and starts again, with the same data. */
  async restart() {
    await this.t.p.server.close();
    this.t = await startRond(this.t.root);
  }
  /** Ends every test: whatever happened, Rond only read. */
  async stop() {
    await this.t.stop();
    await this.graph.close();
    assert.deepEqual(this.box.mistakes, []);
  }

  get box(): MailboxMock {
    return this.graph.mailbox;
  }
  get db() {
    return this.t.p.ctx.db;
  }
  person(name: string, roles: Role[] = [], language: "en" | "nl" = "en"): Somebody {
    const { id, person, cookies } = somebody(this.t, name, roles, { language });
    this.db.prepare("UPDATE users SET username = email, auth_provider = 'entra' WHERE id = ?").run(id); // as with everybody who signs in with Microsoft
    // Signs in again for every question: Rond can stop and start in between, and the clock can jump days.
    const call: ReturnType<typeof browser> = Object.assign(
      (...question: Parameters<typeof call>) => {
        const fresh = browser(this.t.p);
        fresh.cookies.set(SESSION_COOKIE, startSession(this.db, id));
        return fresh(...question);
      },
      { cookies },
    );
    return Object.assign(call, { id, person });
  }

  on(body: object = { categoryId: 1 }) {
    return ok<Page>(this.admin("POST", "/api/settings/mailbox/on", body));
  }
  page() {
    return ok<Page>(this.admin("GET", "/api/settings/mailbox"));
  }
  piles() {
    return ok<Piles>(this.admin("GET", "/api/settings/mailbox/mails"));
  }
  /** Rond looks in the mailbox, and is done with all that is there. */
  async look() {
    const page = await ok<Page>(this.admin("POST", "/api/settings/mailbox/look"));
    await this.sent();
    return page;
  }
  /** A mail comes in and Rond looks. */
  async mail(mail: Delivery = {}): Promise<Item> {
    const item = this.box.deliver(mail);
    await this.look();
    return item;
  }

  /** Rond does things by itself too. */
  async until(done: () => boolean) {
    while (!done()) await new Promise((resolve) => setTimeout(resolve, 1));
  }
  /** Everything that has to go out is gone. */
  sent() {
    return this.until(() => this.count("mail_outbox") === 0);
  }
  count(from: string) {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM ${from}`).get() as { n: number }).n;
  }
  /** What became of every mail, the oldest first. */
  became() {
    const rows = this.db.prepare("SELECT state, reason, ticket_id AS ticket FROM mail_in ORDER BY received_at, id").all() as { state: string; reason: string | null; ticket: number | null }[];
    return rows.map((row) => [row.state, row.reason, row.ticket && `#${row.ticket}`].filter(Boolean).join(" "));
  }
  ticket(id = 1, who = this.admin): Promise<Ticket> {
    return ok<Ticket>(who("GET", `/api/tickets/${id}`));
  }
  /** Of every message: what kind, who wrote it and the words. */
  async said(id = 1) {
    return (await this.ticket(id)).messages.filter((m) => m.kind !== "event").map((m: Message) => [m.kind, m.author?.name, m.body]);
  }
}
