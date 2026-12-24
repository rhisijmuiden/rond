declare module "*.svg" {
  const src: string;
  export default src;
}
declare module "@brand/tokens.json" {
  const tokens: { name: string };
  export default tokens;
}
declare module "*.css";
interface ImportMeta {
  glob(pattern: string, options: { eager: true }): Record<string, unknown>;
}
