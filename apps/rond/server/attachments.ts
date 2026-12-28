import { HttpError, isStaff, type Platform } from "@rond/platform";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, statfsSync, writeFileSync } from "node:fs";
import { open, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import * as z from "zod";
import { mayReadPicture } from "./handbook/pictures.js";
import { readImage, readImageFile, type ImageInfo } from "./images.js";
import type { FileOfMail } from "./mailbox/files.js";
import { maySee, type TicketState } from "./ticket-rules.js";

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_PIXELS = 50_000_000;
/** The small version of a picture, for the tiles. It lies next to the large one. */
const SMALL = ".small";
const MAX_SMALL_BYTES = 100 * 1000;
const MAX_SMALL_SIDE = 1000;
const MAX_PER_MESSAGE = 6;
/** In an idea or a plan. */
export const IN_PROPOSAL = "EXISTS (SELECT 1 FROM proposal_pictures p WHERE p.attachment_id = attachments.id)";
/** In nothing yet: not in a ticket, not in an article of the handbook or a draft of one, and not in an idea or a plan. */
const FREE = `ticket_id IS NULL AND NOT EXISTS (SELECT 1 FROM article_pictures p WHERE p.attachment_id = attachments.id) AND NOT ${IN_PROPOSAL}`;
/** Uploads somebody can have that are in nothing yet. */
const MAX_UNUSED = 20;
const UNUSED_HOURS = 24;
/** Pictures leave this much of the disk free. On a full disk nothing works any more, not even deleting something to make room. */
const DISK_RESERVE = 500 * 1024 * 1024;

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
function contentDisposition(how: "inline" | "attachment", name: string) {
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${how}; filename="${name.replace(/[^\w.-]/g, "_")}"; filename*=UTF-8''${encoded}`;
}

/** What someone sends, as long as it fits. The rest is read as well, or the sender never gets to the answer. */
async function* upTo(max: number, data: AsyncIterable<Buffer>) {
  let size = 0;
  try {
    for await (const piece of data) {
      size += piece.length;
      if (size <= max) yield piece;
    }
  } catch (err) {
    // The sender went away halfway. Nobody gets this answer, and it is no reason for an error in the log.
    throw (err as NodeJS.ErrnoException).code === "ECONNRESET" ? new HttpError(400, "attachment_incomplete") : err;
  }
  if (size > max) throw new HttpError(413, "attachment_too_large");
}

/** A small version. That one fits in the memory. */
async function readSmall(data: AsyncIterable<Buffer>) {
  const picture = await buffer(upTo(MAX_SMALL_BYTES, data));
  const image = readImage((at, length) => picture.subarray(at, at + length));
  if (image?.type !== "image/jpeg") throw new HttpError(415, "attachment_type");
  if (!image.width || !image.height || Math.max(image.width, image.height) > MAX_SMALL_SIDE) throw new HttpError(400, "attachment_dimensions");
  return picture;
}

/** Screenshots, and what came along with a mail: one row in the database and one file, named after the random id. A screenshot often has a small version next to it. */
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

  /** Pictures are written outside the folder, so a backup never meets half a file. */
  private temporary(id: string) {
    return join(this.platform.ctx.config.dataDir, `.attachment-${id}`);
  }

  hasRoom() {
    const { bavail, bsize } = statfsSync(this.dir);
    return bavail * bsize >= DISK_RESERVE;
  }

  unusedOf(userId: number) {
    return (this.db.prepare(`SELECT COUNT(*) AS n FROM attachments WHERE uploader_id = ? AND ${FREE}`).get(userId) as { n: number }).n;
  }

  /** Takes in a picture. It goes straight to the disk, so the memory does not fill up when many come in at the same time. */
  async add(userId: number, givenName: string, data: AsyncIterable<Buffer>): Promise<Attachment> {
    const id = randomBytes(16).toString("hex");
    const temporary = this.temporary(id);
    try {
      await writeFile(temporary, upTo(MAX_BYTES, data), { mode: 0o640, flag: "wx" });
      const image = readImageFile(temporary);
      if (!image) throw new HttpError(415, "attachment_type");
      if (!image.width || !image.height || image.width * image.height > MAX_PIXELS) throw new HttpError(400, "attachment_dimensions");
      const { size } = statSync(temporary);
      const attachment: Attachment = { id, name: fileName(givenName, image.type), size, ...image };
      // No await from here on: nothing can come between the count, the file and the row.
      if (this.unusedOf(userId) >= MAX_UNUSED) throw new HttpError(429, "too_many_uploads");
      renameSync(temporary, this.path(id));
      this.db
        .prepare("INSERT INTO attachments (id, name, type, size, width, height, uploader_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(id, attachment.name, attachment.type, size, attachment.width, attachment.height, userId, new Date().toISOString());
      return attachment;
    } catch (err) {
      for (const file of [temporary, this.path(id)]) rmSync(file, { force: true });
      throw err;
    }
  }

  /** Takes in a file of a mail that will be a report or a message of `userId`. */
  async keep(userId: number, { name, type, width, height, data }: FileOfMail) {
    const id = randomBytes(16).toString("hex");
    const temporary = this.temporary(id);
    try {
      await writeFile(temporary, data, { mode: 0o640, flag: "wx" });
      renameSync(temporary, this.path(id));
      this.db
        .prepare("INSERT INTO attachments (id, name, type, size, width, height, uploader_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(id, type === "file" ? name : fileName(name, type), type, data.length, width, height, userId, new Date().toISOString());
      return id;
    } catch (err) {
      for (const file of [temporary, this.path(id)]) rmSync(file, { force: true });
      throw err;
    }
  }

  /** Deletes files of a mail that did not get into a ticket. */
  drop(ids: string[]) {
    for (const id of ids) this.db.prepare("DELETE FROM attachments WHERE id = ?").run(id);
    this.removeFiles(ids);
  }

  /** Puts a small version next to a picture. The first one stays: a backup can be reading it. */
  addSmall(id: string, picture: Buffer) {
    if (existsSync(this.path(id + SMALL))) return;
    const temporary = this.temporary(id);
    try {
      writeFileSync(temporary, picture, { mode: 0o640 });
      renameSync(temporary, this.path(id + SMALL));
    } finally {
      rmSync(temporary, { force: true });
    }
  }

  /** The file and what it is: of a picture the small version when that is wanted and there is one, or else the large one. */
  async find(row: Row, small: boolean) {
    const file = small && (await open(this.path(row.id + SMALL)).catch(() => null));
    if (file) return { file, type: "image/jpeg", size: (await file.stat()).size, name: fileName(row.name, "image/jpeg") };
    return { ...row, file: await open(this.path(row.id)).catch(() => null) };
  }

  /** Puts uploads of `userId` in a report (`messageId` null) or a message. Call it in the transaction that makes that. */
  claim(ids: string[], userId: number, ticketId: number, messageId: number | null) {
    ids.forEach((id, position) => {
      const { changes } = this.db
        .prepare(`UPDATE attachments SET ticket_id = ?, message_id = ?, position = ? WHERE id = ? AND uploader_id = ? AND ${FREE}`)
        .run(ticketId, messageId, position, id, userId);
      if (Number(changes) !== 1) throw new HttpError(400, "attachment_unknown");
    });
  }

  /** Whether it is a picture that `userId` uploaded and that is in nothing yet. */
  isFreePicture(id: string, userId: number) {
    return !!this.db.prepare(`SELECT 1 FROM attachments WHERE id = ? AND uploader_id = ? AND type LIKE 'image/%' AND ${FREE}`).get(id, userId);
  }

  /** Call it after the rows are gone for good. While a backup runs the files stay: it counts on what it saw at the start. */
  removeFiles(ids: string[]) {
    if (this.platform.backup.isRunning) return; // cleanUp takes them later
    for (const name of ids.flatMap((id) => [id, id + SMALL])) rmSync(this.path(name), { force: true });
  }

  /** Deletes uploads that were never used, and files that no row knows about (deleted during a backup, or a stop halfway). */
  cleanUp() {
    this.db.prepare(`DELETE FROM attachments WHERE ${FREE} AND created_at < ?`).run(new Date(Date.now() - UNUSED_HOURS * 60 * 60_000).toISOString());
    const known = new Set((this.db.prepare("SELECT id FROM attachments").all() as { id: string }[]).map((r) => r.id));
    this.removeFiles(readdirSync(this.dir).map((name) => name.replace(SMALL, "")).filter((id) => !known.has(id)));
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

type Row = { id: string; name: string; type: string; size: number; uploader_id: number | null; ticket_id: number | null; in_handbook: number; in_proposal: number };

/** In a scope of its own: here a body is a file, which the route reads itself. */
export async function registerAttachments(server: FastifyInstance, platform: Platform, store: AttachmentStore) {
  const { db } = platform.ctx;

  const mayRead = (id: string, { user }: FastifyRequest) => {
    const row = db
      .prepare(
        `SELECT a.*, EXISTS (SELECT 1 FROM article_pictures WHERE attachment_id = a.id) AS in_handbook, EXISTS (SELECT 1 FROM proposal_pictures WHERE attachment_id = a.id) AS in_proposal,
           m.internal, t.status, t.reporter_id AS reporterId, t.assignee_id AS assigneeId
           FROM attachments a LEFT JOIN tickets t ON t.id = a.ticket_id LEFT JOIN ticket_messages m ON m.id = a.message_id WHERE a.id = ?`,
      )
      .get(id) as (Row & TicketState & { internal: number | null }) | undefined;
    if (!row) return undefined;
    const allowed = () => {
      if (row.ticket_id !== null) return maySee(row, user!) && (!row.internal || isStaff(user));
      if (row.in_handbook) return mayReadPicture(db, id, user!);
      // An idea or a plan is for everybody who signs in, and so are its pictures.
      return row.in_proposal === 1 || row.uploader_id === user!.id;
    };
    return allowed() ? row : undefined;
  };
  /** Your own upload, for as long as it is in nothing. */
  const unused = (id: string, req: FastifyRequest) => {
    const row = mayRead(id, req);
    if (!row) throw new HttpError(404, "not_found");
    if (row.ticket_id !== null || row.in_handbook || row.in_proposal) throw new HttpError(403, "forbidden");
    return row;
  };

  await server.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", (_req, _body, done) => done(null));

    /** Uploads that are coming in. They count too, or many at the same time would all pass the check. */
    const incoming = new Map<FastifyRequest, number>();
    scope.post<{ Querystring: { name?: string } }>(
      "/api/attachments",
      {
        // Before the body is read.
        onRequest: async (req, reply) => {
          if (!store.hasRoom()) throw new HttpError(507, "disk_full");
          const userId = req.user!.id;
          const busy = [...incoming.values()].filter((id) => id === userId).length;
          if (store.unusedOf(userId) + busy >= MAX_UNUSED) throw new HttpError(429, "too_many_uploads");
          if (Number(req.headers["content-length"]) > MAX_BYTES) throw new HttpError(413, "attachment_too_large");
          incoming.set(req, userId);
          reply.raw.once("close", () => incoming.delete(req));
        },
      },
      async (req, reply) => {
        const { name } = z.object({ name: z.string().max(1000).default("") }).parse(req.query);
        const attachment = await store.add(req.user!.id, name, req.raw);
        reply.status(201);
        return attachment;
      },
    );

    scope.put<{ Params: { id: string } }>("/api/attachments/:id/small", async (req) => {
      const picture = await readSmall(req.raw);
      if (!store.hasRoom()) throw new HttpError(507, "disk_full");
      const { id } = unused(req.params.id, req); // not before it is all in: the report can be sent meanwhile
      store.addSmall(id, picture);
      return { ok: true };
    });

    for (const small of [false, true])
      // HEAD here as well: the one that Fastify makes by itself reads the whole picture to count it.
      scope.route<{ Params: { id: string } }>({
        method: ["GET", "HEAD"],
        url: `/api/attachments/:id${small ? "/small" : ""}`,
        // On top of the policy that is on everything: if a browser ever sees a page in this file, nothing in it works.
        onSend: async (_req, reply) => void reply.header("Content-Security-Policy", `${String(reply.getHeader("content-security-policy"))}, sandbox; default-src 'none'`),
        handler: async (req, reply) => {
          const row = mayRead(req.params.id, req);
          const found = row && (await store.find(row, small));
          if (!found?.file) throw new HttpError(404, "not_found");
          // What came along with a mail can be anything, also a web page. No browser may open that by itself.
          const [type, how] = found.type === "file" ? (["application/octet-stream", "attachment"] as const) : ([found.type, "inline"] as const);
          reply.type(type).header("Content-Length", found.size).header("Content-Disposition", contentDisposition(how, found.name));
          if (req.method === "HEAD") return void (await found.file.close());
          return reply.send(found.file.createReadStream());
        },
      });

    scope.delete<{ Params: { id: string } }>("/api/attachments/:id", async (req) => {
      store.drop([unused(req.params.id, req).id]);
      return { ok: true };
    });
  });
}
