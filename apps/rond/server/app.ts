import type { AppIdentity, Platform, Role } from "@rond/platform";
import type { FastifyInstance } from "fastify";

export const APP: AppIdentity = { id: "rond", name: "Rond", defaultPort: 8080 };

/** Database migrations of the app itself. Append-only: they are numbered by position. */
export const MIGRATIONS: string[] = [];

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
export function registerApp(server: FastifyInstance, platform: Platform) {
  server.get("/api/home", async (req): Promise<Home> => {
    const user = req.user!;
    return { greetingName: greetingName(user), roles: user.roles, version: platform.ctx.config.version };
  });
}
