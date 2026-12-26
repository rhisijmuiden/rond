import type { Platform } from "@rond/platform";
import type { FastifyInstance } from "fastify";
import * as z from "zod";
import { rowId, rowIds } from "../input.js";
import { mailAddress } from "../people.js";
import type { Mails } from "./mails.js";
import { plainAddress } from "./place.js";
import type { Reader } from "./reader.js";
import type { Mailbox } from "./state.js";

/** A first look can have a hundred mails to work through. Nobody waits that long for a button; it goes on without them. */
const MOST_PATIENCE_MS = 20_000;

type IdParam = { Params: { id: string } };

const choice = z.object({
  categoryId: rowId.optional(),
  own: z
    .array(z.string().trim().pipe(z.email()).transform((address) => plainAddress(address)!))
    .max(20)
    .optional(),
});

/** All of it is for administrators only: the platform guards everything under /api/settings. */
export function registerMailbox(server: FastifyInstance, platform: Platform, mailbox: Mailbox, mails: Mails, reader: Reader) {
  const { db } = platform.ctx;

  const view = () => {
    const { on, off, restoredAt, startAt, categoryId, own } = mailbox.choice;
    const { address } = mailbox;
    const moved = !address ? "movedAway" : address === mailbox.choice.mailbox ? "movedBack" : "moved";
    const { error, nextAt, lastOkAt, failingSince, inbox, othersClosed } = mailbox.progress;
    const { enabled, alertRecipients } = platform.mail.getConfig();
    return {
      address,
      state: mailbox.state,
      off: on ? null : off === "moved" ? moved : (off ?? (restoredAt ? "restored" : "never")),
      // How it went before it was turned off says nothing any more.
      ...(on ? { error, nextAt, failingSince } : { error: null, nextAt: null, failingSince: null }),
      lastOkAt,
      startAt,
      inbox,
      othersClosed,
      categoryId,
      own,
      domains: mailbox.domains,
      ...mails.overview(),
      alerts: enabled && alertRecipients.length > 0,
    };
  };

  server.get("/api/settings/mailbox", async () => view());

  server.patch("/api/settings/mailbox", async (req) => {
    const { categoryId, own } = choice.parse(req.body);
    db.transaction(() => {
      if (categoryId !== undefined) mailbox.setCategory(categoryId);
      if (own) mailbox.setOwn(own);
    });
    if (own && mailbox.choice.on) reader.wake();
    return view();
  });

  server.post("/api/settings/mailbox/on", async (req) => {
    const wanted = choice.parse(req.body ?? {});
    const { email, username } = req.user!;
    await mailbox.turnOn(plainAddress(mailAddress({ email, username })), wanted);
    if (mailbox.isDue) reader.wake();
    return view();
  });

  server.post("/api/settings/mailbox/off", async () => {
    // Off already: then the reason stays, and with that where Rond goes on after a restore.
    if (mailbox.choice.on) mailbox.turnOff("byHand");
    return view();
  });

  server.post("/api/settings/mailbox/look", async () => {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([reader.look(), new Promise((resolve) => (timer = setTimeout(resolve, MOST_PATIENCE_MS)))]).finally(() => clearTimeout(timer));
    return view();
  });

  server.get("/api/settings/mailbox/mails", async () => mails.piles());

  server.post<IdParam>("/api/settings/mailbox/mails/:id/ticket", async (req) => {
    const { personId } = z.object({ personId: rowId.optional() }).parse(req.body ?? {});
    const { ticketId } = await reader.takeIn(Number(req.params.id), req.user!.id, { personId });
    return { ticketId };
  });

  server.post<IdParam>("/api/settings/mailbox/mails/:id/add", async (req) => {
    const { ticketId, personId } = z.object({ ticketId: rowId, personId: rowId.optional() }).parse(req.body);
    return reader.takeIn(Number(req.params.id), req.user!.id, { personId, ticketId });
  });

  server.post<IdParam>("/api/settings/mailbox/mails/:id/again", async (req) => {
    await reader.again(Number(req.params.id));
    return mails.piles();
  });

  server.post("/api/settings/mailbox/mails/done", async (req) => {
    const { ids } = z.object({ ids: rowIds }).parse(req.body);
    db.transaction(() => mails.notNeeded(ids));
    return mails.piles();
  });
}
