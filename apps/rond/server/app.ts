import type { AppIdentity, Platform, PlatformOptions, Role } from "@rond/platform";
import type { FastifyInstance } from "fastify";
import { AttachmentStore, attachmentsDir, registerAttachments } from "./attachments.js";
import { registerCategories } from "./categories.js";
import { Outbox } from "./mail/outbox.js";
import { MIGRATIONS } from "./schema.js";
import { registerTeam } from "./team.js";
import { registerTickets } from "./tickets.js";

export const APP: AppIdentity = { id: "rond", name: "Rond", defaultPort: 8080 };

/** Everything the platform needs to know of Rond. Only the folder of the web app is up to `main.ts`. */
export const PLATFORM_OPTIONS: PlatformOptions = {
  app: APP,
  migrations: MIGRATIONS,
  backupSources: (ctx) => ({ attachments: attachmentsDir(ctx.config.dataDir) }),
  register: registerApp,
};

export interface Home {
  greetingName: string;
  roles: Role[];
  version: string;
}

/** First name to greet someone with: "Jan Jansen" -> "Jan", "Jansen, Jan" -> "Jan", no name -> "jan" from jan@example.com. */
export function greetingName(user: { displayName: string | null; username: string }) {
  const name = user.displayName?.trim() ?? "";
  const first = (name.split(",")[1] || name).trim().split(/\s+/)[0];
  return first || user.username.split("@")[0]!;
}

/** Everything under /api needs a session (checked by the platform), so `req.user` is always there. */
async function registerApp(server: FastifyInstance, platform: Platform) {
  server.get("/api/home", async (req): Promise<Home> => {
    const user = req.user!;
    return { greetingName: greetingName(user), roles: user.roles, version: platform.ctx.config.version };
  });

  const attachments = new AttachmentStore(platform);
  const outbox = new Outbox(platform);
  registerCategories(server, platform);
  registerTeam(server, platform);
  await registerAttachments(server, platform, attachments);
  registerTickets(server, platform, attachments, outbox);
  attachments.start(server);
  outbox.start(server);
}
