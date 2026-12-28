import { migrate, type AppIdentity, type Platform, type PlatformOptions } from "@rond/platform";
import type { FastifyInstance } from "fastify";
import { AttachmentStore, attachmentsDir, registerAttachments } from "./attachments.js";
import { registerCategories } from "./categories.js";
import { guardHandbook } from "./handbook/access.js";
import { registerArticles } from "./handbook/articles.js";
import { registerMainCategories } from "./handbook/categories.js";
import { registerDrafts } from "./handbook/drafts.js";
import { registerLinks } from "./handbook/links.js";
import { Pictures } from "./handbook/pictures.js";
import { HANDBOOK_MIGRATIONS } from "./handbook/schema.js";
import { registerVersions } from "./handbook/versions.js";
import { logChanges } from "./log.js";
import { Outbox } from "./mail/outbox.js";
import { Mails } from "./mailbox/mails.js";
import { Reader } from "./mailbox/reader.js";
import { registerMailbox } from "./mailbox/routes.js";
import { Mailbox } from "./mailbox/state.js";
import { registerProjects } from "./projects/routes.js";
import { PROJECT_MIGRATIONS } from "./projects/schema.js";
import { ProjectWork } from "./projects/work.js";
import { MIGRATIONS } from "./schema.js";
import { registerProposals } from "./software/proposals.js";
import { SOFTWARE_MIGRATIONS } from "./software/schema.js";
import { registerSoftware } from "./software/software.js";
import { ProposalWork } from "./software/work.js";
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
  // SQLite leaves what is deleted in the file otherwise, and an administrator can destroy a password that stood in an article.
  // On from the start: every change of a text leaves something behind.
  platform.ctx.db.exec("PRAGMA secure_delete = ON");
  migrate(platform.ctx.db, HANDBOOK_MIGRATIONS, "handbook");
  migrate(platform.ctx.db, PROJECT_MIGRATIONS, "projects");
  migrate(platform.ctx.db, SOFTWARE_MIGRATIONS, "software");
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
  await server.register(async (scope) => {
    const pictures = new Pictures(platform.ctx.db, attachments);
    guardHandbook(scope, platform);
    registerArticles(scope, platform, pictures);
    registerDrafts(scope, platform, pictures);
    registerVersions(scope, platform, pictures);
    registerMainCategories(scope, platform);
    registerLinks(scope, platform);
  });
  const projects = new ProjectWork(platform.ctx.db, outbox);
  await server.register(async (scope) => registerProjects(scope, platform, projects));
  await server.register(async (scope) => {
    logChanges(scope, platform, "the software, the ideas or the plans");
    registerSoftware(scope, platform);
    registerProposals(scope, platform, new ProposalWork(platform.ctx.db, projects, attachments, outbox), attachments);
  });
  attachments.start(server);
  outbox.start(server);
  reader.start(server);
}
