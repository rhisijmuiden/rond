// Selects the house style the apps are built with.
// Order: ROND_BRAND env var, then branding/active-brand, then "ijmond360".
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

export function activeBrand() {
  const file = join(here, "active-brand");
  const name = (process.env.ROND_BRAND || (existsSync(file) ? readFileSync(file, "utf8") : "") || "ijmond360").trim();
  if (!/^[a-z0-9-]+$/.test(name) || !existsSync(join(here, name, "tokens.css"))) {
    throw new Error(`Unknown brand "${name}": expected branding/${name}/tokens.css`);
  }
  return name;
}

/** Absolute path of the active brand's folder; Vite apps alias it as "@brand". */
export function brandDir() {
  return join(here, activeBrand());
}

const COLORS = ["primary", "accent", "ink", "bg", "surface", "surface-2", "border", "text", "text-muted", "sidebar-text"];

/**
 * The name and colours of the active brand, for places that know no CSS variables, such as mail. They come from
 * tokens.css, so there is one place to change them.
 */
export function brandTokens() {
  const css = readFileSync(join(brandDir(), "tokens.css"), "utf8");
  /** What `selector { ... }` says about the colours. */
  const read = (selector) => {
    const [, block = ""] = css.split(`${selector} {`);
    return Object.fromEntries([...block.split("}")[0].matchAll(/--brand-([\w-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1], m[2]]));
  };
  const light = read(":root");
  const missing = COLORS.filter((name) => !light[name]);
  if (missing.length > 0) throw new Error(`branding/${activeBrand()}/tokens.css: give ${missing.map((name) => `--brand-${name}`).join(", ")} a colour like #713C80. Mail programs understand nothing else.`);
  const { name } = JSON.parse(readFileSync(join(brandDir(), "tokens.json"), "utf8"));
  return { name, light, dark: { ...light, ...read(':root[data-theme="dark"]') } };
}
