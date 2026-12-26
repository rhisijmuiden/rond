import type { FastifyInstance } from "fastify";
import { isUnder } from "./context.js";

/** Everything comes from this server and nothing is inline. `data:` is for small images and fonts that Vite puts in the CSS. */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const HEADERS = {
  "Content-Security-Policy": CSP,
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy": "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

export function registerHeaders(app: FastifyInstance, version: string) {
  app.addHook("onSend", async (req, reply) => {
    reply.headers(HEADERS);
    // Only this host: other names under the same domain are not ours to decide about.
    if (req.protocol === "https") reply.header("Strict-Transport-Security", "max-age=31536000");
    // Answers of the API hold personal data.
    if (isUnder(req, "/api/")) reply.header("Cache-Control", "no-store");
    // A page that stays open notices an update by this.
    if (req.user) reply.header("X-Rond-Version", version);
  });
}
