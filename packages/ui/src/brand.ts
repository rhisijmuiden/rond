import tokens from "@brand/tokens.json";

export { default as brandFavicon } from "@brand/favicon.svg";
export { default as brandLogoOnDark } from "@brand/logo-on-dark.svg";
export { default as brandLogoOnLight } from "@brand/logo-on-light.svg";

/** Name of the organisation this build belongs to, as written in the brand's tokens.json. */
export const brandName = tokens.name;
