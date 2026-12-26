import type { AppIdentity, Platform, PlatformOptions } from "@rond/platform";
import type { FastifyInstance } from "fastify";
import { AttachmentStore, attachmentsDir, registerAttachments } from "./attachments.js";
import { registerCategories } from "./categories.js";
import { Outbox } from "./mail/outbox.js";
import { Mails } from "./mailbox/mails.js";
import { Reader } from "./mailbox/reader.js";
import { registerMailbox } from "./mailbox/routes.js";
import { Mailbox } from "./mailbox/state.js";
import { MIGRATIONS } from "./schema.js";
import { registerTeam } from "./team.js";
import { TicketWork } from "./ticket-work.js";
import { registerTickets } from "./tickets.js";

export const APP: AppIdentity = { id: "rond", name: "Rond", defaultPort: 8080 };

/** Everything the platform needs to know of Rond. Only the folder of the web app is up to `main.ts`. */
export const PLATFORM_OPTIONS: PlatformOptions = {
  app: APP,
  migrations: MIGRATIONS,
  backupSources: (ctx) => ({ attachments: attachmentsDir(ctx.config.dataDir) }),
  register: registerApp,
};

/** Everything under /api needs a session (checked by the platform), so `req.user` is always there. */
async function registerApp(server: FastifyInstance, platform: Platform) {
  const attachments = new AttachmentStore(platform);
  const outbox = new Outbox(platform);
  const work = new TicketWork(platform.ctx.db, attachments, outbox);
  const mailbox = new Mailbox(platform);
  const mails = new Mails(platform, mailbox);
  const reader = new Reader(platform, mailbox, mails, work, attachments);
  registerCategories(server, platform, mailbox);
  registerTeam(server, platform);
  await registerAttachments(server, platform, attachments);
  registerTickets(server, platform, work, attachments, mailbox, mails);
  registerMailbox(server, platform, mailbox, mails, reader);
  attachments.start(server);
  outbox.start(server);
  reader.start(server);
}
