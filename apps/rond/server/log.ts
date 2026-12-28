import type { Platform } from "@rond/platform";
import type { FastifyInstance } from "fastify";

/**
 * For the route of a vote. Without it Fastify writes the address of the browser with every call, and the other lines tell
 * who that is.
 */
export const VOTE = { logLevel: "warn" } as const;

/**
 * One line in the log for every change in this scope. Ids only: the log is no place for the name of a hidden project. Nor
 * for who voted: nobody gets to see that. By the route that was matched, because an address can be written in more ways.
 */
export function logChanges(scope: FastifyInstance, { ctx: { log } }: Platform, what: string) {
  scope.addHook("onSend", async (req, reply) => {
    if (req.method === "GET" || req.method === "HEAD") return;
    const isVote = req.routeOptions.url?.endsWith("/vote");
    log.info({ ...(!isVote && { user: req.user?.id }), method: req.method, path: req.url.split("?")[0], status: reply.statusCode }, `a change in ${what}`);
  });
}
