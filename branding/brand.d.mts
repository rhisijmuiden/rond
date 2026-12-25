export function activeBrand(): string;
export function brandDir(): string;

/** A `--brand-*` colour from tokens.css, without the prefix. */
export type BrandColor = "primary" | "accent" | "ink" | "bg" | "surface" | "surface-2" | "border" | "text" | "text-muted" | "sidebar-text";
export interface BrandTokens {
  name: string;
  light: Record<BrandColor, string>;
  dark: Record<BrandColor, string>;
}
export function brandTokens(): BrandTokens;
