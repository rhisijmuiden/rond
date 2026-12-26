/** Screenshots are files next to the database, so a backup has to bring them along and put them back. */
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { SESSION_COOKIE, startSession } from "@rond/platform";
import { startGraphMock } from "../../../packages/platform/test/graph-mock.ts";
import { jpeg, ok, report, somebody, startRond, upload, uploadSmall } from "./helpers.ts";

test("a restore brings back tickets and screenshots, and nothing that came later", async () => {
  const graph = await startGraphMock();
  Object.assign(process.env, { ROND_SSO_AUTHORITY: `${graph.base}/login`, ROND_GRAPH_URL: `${graph.base}/graph/v1.0`, ROND_GRAPH_BACKOFF_MS: "1" });
  graph.validRefresh.add("seed");
  let t = await startRond();
  try {
    const jan = somebody(t, "jan");
    const picture = await upload(jan, jpeg(1200, 900));
    await ok(uploadSmall(jan, picture));
    const id = await report(jan, { attachmentIds: [picture] });
    const target = t.p.backup.saveTarget({ name: "cloud", protocol: "onedrive", enabled: true, config: { tenant: "contoso", clientId: "app-1", folder: "rond", account: "a", refreshToken: "seed" } });
    const full = await t.p.backup.run(target, "full");
    const second = await upload(jan);
    await ok(uploadSmall(jan, second));
    await ok(jan("POST", `/api/tickets/${id}/messages`, { body: "One more", attachmentIds: [second] }));
    const next = await t.p.backup.run(target, "incremental");
    assert.equal(next.kind, "incremental");
    await upload(jan);

    for (const [backup, pictures] of [[full, [picture]], [next, [picture, second]]] as const) {
      await t.p.backup.prepareRestore(target, backup.id);
      await t.p.server.close();
      t = await startRond(t.root);
      assert.deepEqual(readdirSync(join(t.p.ctx.config.dataDir, "attachments")).sort(), pictures.flatMap((name) => [name, `${name}.small`]).sort());
      const cookie = `${SESSION_COOKIE}=${startSession(t.p.ctx.db, jan.id)}`; // a restore signs everybody out
      for (const [address, data] of [[picture, jpeg(1200, 900)], [`${picture}/small`, jpeg(384, 288)]] as const) {
        const got = await t.p.server.inject({ method: "GET", url: `/api/attachments/${address}`, headers: { cookie } });
        assert.ok(got.rawPayload.equals(data));
      }
      const ticket = (await t.p.server.inject({ method: "GET", url: `/api/tickets/${id}`, headers: { cookie } })).json();
      assert.equal(ticket.messages.length, pictures.length - 1);
    }
  } finally {
    await t.stop();
    await graph.close();
  }
});
