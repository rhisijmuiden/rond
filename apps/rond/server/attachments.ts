import { HttpError, isStaff, type Platform } from "@rond/platform";
import type { FastifyError, FastifyInstance, FastifyRequest } from "fastify";
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { open, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as z from "zod";
import { readImage, type ImageInfo } from "./images.js";
import { maySee, type TicketState } from "./ticket-rules.js";

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_PIXELS = 50_000_000;
const MAX_PER_MESSAGE = 6;
/** Uploads somebody can have that are not in a ticket yet. */
const MAX_UNUSED = 20;
const UNUSED_HOURS = 24;

export interface Attachment extends ImageInfo {
  id: string;
  name: string;
  size: number;
}

/** What a report or message says it has. */
export const attachmentIds = z.array(z.string().max(64)).max(MAX_PER_MESSAGE).default([]);

export const attachmentsDir = (dataDir: string) => join(dataDir, "attachments");

const EXTENSION = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp" };

/** A name to show and to save under. The extension follows the content, so a picture is never saved as a web page. */
function fileName(given: string, type: ImageInfo["type"]) {
  const base = given
    .split(/[\\/]/)
    .at(-1)!
    .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, "")
    .replace(/\.(png|jpe?g|webp|gif|bmp|tiff?|hei[cf]|avif)$/i, "")
    .trim();
  return ([...base].slice(0, 100).join("") || "screenshot") + EXTENSION[type];
}

/** RFC 6266: a plain version of the name, and the real one for browsers of this century. */
function contentDisposition(name: string) {
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `inline; filename="${name.replace(/[^\w.-]/g, "_")}"; filename*=UTF-8''${encoded}`;
}

/** Screenshots: one row in the database and one file, named after the random id. */
export class AttachmentStore {
  private dir: string;
  constructor(private platform: Platform) {
    this.dir = attachmentsDir(platform.ctx.config.dataDir);
    mkdirSync(this.dir, { recursive: true, mode: 0o750 });
  }

  private get db() {
    return this.platform.ctx.db;
  }

  path(id: string) {
    return join(this.dir, id);
  }

  unusedOf(userId: number) {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM attachments WHERE uploader_id = ? AND ticket_id IS NULL").get(userId) as { n: number }).n;
  }

  async add(userId: number, givenName: string, data: Buffer): Promise<Attachment> {
    const image = readImage(data);
    if (!image) throw new HttpError(415, "attachment_type");
    if (!image.width || !image.height || image.width * image.height > MAX_PIXELS) throw new HttpError(400, "attachment_dimensions");
    const attachment: Attachment = { id: randomBytes(16).toString("hex"), name: fileName(givenName, image.type), size: data.length, ...image };
    // Written outside the folder, so a backup never meets half a file.
    const temporary = join(this.platform.ctx.config.dataDir, `.attachment-${attachment.id}`);
    try {
      await writeFile(temporary, data, { mode: 0o640, flag: "wx" });
      // No await from here on: nothing can come between the count, the file and the row.
      if (this.unusedOf(userId) >= MAX_UNUSED) throw new HttpError(429, "too_many_uploads");
      renameSync(temporary, this.path(attachment.id));
      this.db
        .prepare("INSERT INTO attachments (id, name, type, size, width, height, uploader_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(attachment.id, attachment.name, attachment.type, attachment.size, attachment.width, attachment.height, userId, new Date().toISOString());
      return attachment;
    } catch (err) {
      for (const file of [temporary, this.path(attachment.id)]) rmSync(file, { force: true });
      throw err;
    }
  }

  /** Puts uploads of `userId` in a report (`messageId` null) or a message. Call it in the transaction that makes that. */
  claim(ids: string[], userId: number, ticketId: number, messageId: number | null) {
    ids.forEach((id, position) => {
      const { changes } = this.db
        .prepare("UPDATE attachments SET ticket_id = ?, message_id = ?, position = ? WHERE id = ? AND uploader_id = ? AND ticket_id IS NULL")
        .run(ticketId, messageId, position, id, userId);
      if (Number(changes) !== 1) throw new HttpError(400, "attachment_unknown");
    });
  }

  /** Call it after the rows are gone for good. While a backup runs the files stay: it counts on what it saw at the start. */
  removeFiles(ids: string[]) {
    if (this.platform.backup.isRunning) return; // cleanUp takes them later
    for (const id of ids) rmSync(this.path(id), { force: true });
  }

  /** Deletes uploads that were never used, and files that no row knows about (deleted during a backup, or a stop halfway). */
  cleanUp() {
    this.db.prepare("DELETE FROM attachments WHERE ticket_id IS NULL AND created_at < ?").run(new Date(Date.now() - UNUSED_HOURS * 60 * 60_000).toISOString());
    const known = new Set((this.db.prepare("SELECT id FROM attachments").all() as { id: string }[]).map((r) => r.id));
    this.removeFiles(readdirSync(this.dir).filter((name) => !known.has(name)));
  }

  /** At the start and then every hour. */
  start(server: FastifyInstance) {
    const { config, log } = this.platform.ctx;
    for (const name of readdirSync(config.dataDir)) if (name.startsWith(".attachment-")) rmSync(join(config.dataDir, name), { force: true });
    const run = () => {
      try {
        this.cleanUp();
      } catch (err) {
        log.error({ err }, "cleaning up screenshots failed");
      }
    };
    run();
    const timer = setInterval(run, 60 * 60_000).unref();
    server.addHook("onClose", async () => clearInterval(timer));
  }
}

type Row = { id: string; name: string; type: string; size: number; uploader_id: number | null; ticket_id: number | null };

/** In a scope of its own: here every body is a file and not JSON. */
export async function registerAttachments(server: FastifyInstance, platform: Platform, store: AttachmentStore) {
  const { db } = platform.ctx;

  const mayRead = (id: string, { user }: FastifyRequest) => {
    const row = db
      .prepare(
        `SELECT a.*, m.internal, t.status, t.reporter_id AS reporterId, t.assignee_id AS assigneeId
           FROM attachments a LEFT JOIN tickets t ON t.id = a.ticket_id LEFT JOIN ticket_messages m ON m.id = a.message_id WHERE a.id = ?`,
      )
      .get(id) as (Row & TicketState & { internal: number | null }) | undefined;
    if (!row) return undefined;
    const allowed = row.ticket_id === null ? row.uploader_id === user!.id : maySee(row, user!) && (!row.internal || isStaff(user));
    return allowed ? row : undefined;
  };

  await server.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
    scope.setErrorHandler((err: FastifyError) => {
      if (err.code === "FST_ERR_CTP_BODY_TOO_LARGE") throw new HttpError(413, "attachment_too_large");
      throw err; // on to the error handler of the platform
    });

    /** Uploads that are coming in. They count too, or many at the same time would all pass the check. */
    const incoming = new Map<FastifyRequest, number>();
    scope.post<{ Querystring: { name?: string } }>(
      "/api/attachments",
      {
        bodyLimit: MAX_BYTES,
        // Before the body is read.
        onRequest: async (req, reply) => {
          const userId = req.user!.id;
          const busy = [...incoming.values()].filter((id) => id === userId).length;
          if (store.unusedOf(userId) + busy >= MAX_UNUSED) throw new HttpError(429, "too_many_uploads");
          incoming.set(req, userId);
          reply.raw.once("close", () => incoming.delete(req));
        },
      },
      async (req, reply) => {
        const { name } = z.object({ name: z.string().max(1000).default("") }).parse(req.query);
        if (!Buffer.isBuffer(req.body)) throw new HttpError(415, "attachment_type"); // no body at all
        reply.status(201);
        return store.add(req.user!.id, name, req.body);
      },
    );

    scope.get<{ Params: { id: string } }>(
      "/api/attachments/:id",
      {
        // On top of the policy that is on everything: if a browser ever sees a page in this file, nothing in it works.
        onSend: async (_req, reply) => void reply.header("Content-Security-Policy", `${String(reply.getHeader("content-security-policy"))}, sandbox; default-src 'none'`),
      },
      async (req, reply) => {
        const row = mayRead(req.params.id, req);
        const file = row && (await open(store.path(row.id)).catch(() => null));
        if (!row || !file) throw new HttpError(404, "not_found");
        reply.type(row.type).header("Content-Length", row.size).header("Content-Disposition", contentDisposition(row.name));
        return reply.send(file.createReadStream());
      },
    );

    scope.delete<{ Params: { id: string } }>("/api/attachments/:id", async (req) => {
      const row = mayRead(req.params.id, req);
      if (!row) throw new HttpError(404, "not_found");
      if (row.ticket_id !== null) throw new HttpError(403, "forbidden");
      db.prepare("DELETE FROM attachments WHERE id = ?").run(row.id);
      store.removeFiles([row.id]);
      return { ok: true };
    });
  });
}
