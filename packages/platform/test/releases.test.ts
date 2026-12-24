import assert from "node:assert/strict";
import { test } from "node:test";
import { checksumFor, githubSource, latestRelease, ReleaseError, validRepository, type ReleaseInfo } from "../src/releases.ts";

const rel = (tag: string, prerelease: boolean, assets: string[]): ReleaseInfo => ({
  tag,
  name: tag,
  body: "",
  draft: false,
  prerelease,
  publishedAt: "2026-11-11T00:00:00Z",
  url: "",
  assets: assets.map((name) => ({ name, size: 1 })),
});

test("latestRelease picks the newest release with the asset on the channel", () => {
  const list = [rel("v1.0.0", false, ["a_1.0.0.deb"]), rel("v1.1.0-test.2", true, ["a_1.1.0.test.2.deb"]), rel("v1.0.1", false, ["other.deb"])];
  const asset = (tag: string) => `a_${tag.replace(/^v/, "").replace(/-/g, ".")}.deb`;
  assert.equal(latestRelease(list, "production", asset)?.tag, "v1.0.0");
  assert.equal(latestRelease(list, "test", asset)?.tag, "v1.1.0-test.2");
  assert.equal(latestRelease([], "test", asset), null);
});

test("checksumFor matches the exact file name", () => {
  const h1 = "a".repeat(64);
  const h2 = "b".repeat(64);
  const sums = `${h1}  x-rond_1.0_amd64.deb\n${h2}  rond_1.0_amd64.deb\n`;
  assert.equal(checksumFor(sums, "rond_1.0_amd64.deb"), h2);
  assert.equal(checksumFor(`${h2} *rond.zip`, "rond.zip"), h2);
  assert.equal(checksumFor(sums, "missing.deb"), undefined);
});

test("githubSource lists, downloads and maps errors, without a token", async () => {
  const seen: { url: string; auth: string | null }[] = [];
  const fake = (async (url: string, init?: RequestInit) => {
    seen.push({ url, auth: new Headers(init?.headers).get("authorization") });
    if (url.endsWith("/releases?per_page=50"))
      return Response.json([{ tag_name: "v1.0.0", name: null, body: null, draft: false, prerelease: false, published_at: "", html_url: "", assets: [{ name: "SHA256SUMS", size: 3 }] }]);
    if (url.endsWith("/v1.0.0/SHA256SUMS")) return new Response("sums");
    return new Response("", { status: 404 });
  }) as typeof fetch;
  const src = githubSource("example/rond", { userAgent: "rond", fetchImpl: fake });
  assert.equal((await src.list())[0]!.name, "v1.0.0");
  assert.equal(await (await src.download("v1.0.0", "SHA256SUMS")).text(), "sums");
  assert.deepEqual(seen.map((s) => s.url), ["https://api.github.com/repos/example/rond/releases?per_page=50", "https://github.com/example/rond/releases/download/v1.0.0/SHA256SUMS"]);
  assert.ok(seen.every((s) => s.auth === null));
  await assert.rejects(src.download("v1.0.0", "missing.deb"), (e: unknown) => e instanceof ReleaseError && e.code === "not_found" && e.status === 404);

  const limited = githubSource("example/rond", { userAgent: "rond", fetchImpl: (async () => new Response("", { status: 403 })) as typeof fetch });
  await assert.rejects(limited.list(), (e: unknown) => e instanceof ReleaseError && e.code === "update_check_failed" && e.status === 502);
});

test("validRepository only accepts owner/name", () => {
  for (const ok of ["rhisijmuiden/rond", "a-b/c.d_e"]) assert.ok(validRepository(ok), ok);
  for (const bad of ["rond", "a/b/c", "a/..", "../b", "a/b?x", "a b/c", "", "https://github.com/a/b"]) assert.equal(validRepository(bad), false, bad);
});
