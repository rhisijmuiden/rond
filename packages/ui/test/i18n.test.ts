import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

type Tree = { [key: string]: string | Tree };

const UI = join(import.meta.dirname, "../src");
const APP = join(import.meta.dirname, "../../../apps/rond/web");
const read = (file: string): Tree => JSON.parse(readFileSync(file, "utf8"));
const flatten = (tree: Tree, prefix = ""): [string, string][] => Object.entries(tree).flatMap(([k, v]) => (typeof v === "string" ? [[prefix + k, v] as [string, string]] : flatten(v, `${prefix}${k}.`)));

const dirs = [join(UI, "i18n"), join(APP, "i18n")];
const texts = (lang: string) => dirs.flatMap((dir) => flatten(read(join(dir, `${lang}.json`))));
const en = new Map(texts("en"));
const nl = new Map(texts("nl"));

const code = (...dirs: string[]) =>
  dirs
    .flatMap((dir) => readdirSync(dir, { recursive: true, withFileTypes: true }))
    .filter((f) => f.isFile() && /\.tsx?$/.test(f.name))
    .map((f) => readFileSync(join(f.parentPath, f.name), "utf8"))
    .join("\n");
const source = code(UI, APP);

test("English and Dutch have the same keys, and no text is empty", () => {
  assert.deepEqual([...en.keys()].sort(), [...nl.keys()].sort());
  for (const [key, text] of [...en, ...nl]) assert.ok(text.trim(), `${key} is empty`);
});

test("the app does not overwrite the texts of the platform", () => {
  const [ui, app] = dirs.map((dir) => read(join(dir, "en.json")));
  // Only `errors` is shared: there both put their own codes in one group (see initI18n).
  assert.deepEqual(Object.keys(ui!).filter((group) => group in app!), ["errors"]);
  assert.deepEqual(Object.keys(ui!.errors!).filter((code) => code in (app!.errors as Tree)), []);
});

test("both languages fill in the same values", () => {
  const values = (text: string) => [...new Set(text.match(/\{\{\w+\}\}/g))].filter((v) => v !== "{{app}}" && v !== "{{org}}").sort();
  for (const [key, text] of en) assert.deepEqual(values(nl.get(key) ?? ""), values(text), key);
});

test("every text is used, and every text that is used exists", () => {
  const literal = new Set([...source.matchAll(/["'`]([a-z][A-Za-z]*(?:\.\w+)+)["'`]/g)].map((m) => m[1]!));
  // t(`people.filters.${f}`) uses everything that fits, so only the fixed parts are compared.
  const patterns = [...source.matchAll(/`([a-z][A-Za-z]*\.[^`]*\$\{[^`]*)`/g)].map((m) => new RegExp(`^${m[1]!.replace(/\$\{[^}]*\}/g, "\u0000").replace(/\./g, "\\.").replace(/\0/g, "\\w+")}$`));
  // "open_one" and "open_other" are both t("open", { count }).
  const keys = new Set([...en.keys()].map((key) => key.replace(/_(one|other)$/, "")));
  const unused = [...keys].filter((key) => !literal.has(key) && !patterns.some((p) => p.test(key)));
  assert.deepEqual(unused, [], "remove these texts or use them");
  const missing = [...source.matchAll(/\bt\(\s*"([^"]+)"/g)].map((m) => m[1]!).filter((key) => !keys.has(key));
  assert.deepEqual(missing, [], "add these texts to en.json and nl.json");
});

test("everything that the server refuses has a text", () => {
  const server = code(join(UI, "../../platform/src"), join(APP, "../server"));
  const refusals = new Set([...server.matchAll(/HttpError\(\d+, "([a-z_]+)"/g)].map((m) => m[1]!));
  refusals.delete("mail_disabled"); // only the server itself gets that one
  assert.ok(refusals.size > 40);
  assert.deepEqual([...refusals].filter((refusal) => !en.has(`errors.${refusal}`)), []);
});
