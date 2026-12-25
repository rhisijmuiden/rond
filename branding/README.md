# House styles

Each folder in `branding/` is one complete house style (brand). The apps are built with exactly one of them.

| Folder | Brand |
|---|---|
| `ijmond360/` | IJmond 360, taken from ijmond360.nl (active) |

## Choosing the brand
- `branding/active-brand` holds the name of the brand the apps are built with.
- The `ROND_BRAND` environment variable overrides it for one build, e.g. `ROND_BRAND=otherbrand pnpm build`.
- Vite resolves `@brand/...` to the active brand folder (see `brand.mjs`).

## What a brand folder contains
Every brand must provide the same files, so switching is only a matter of changing `active-brand`:

- `BRAND.md`: the guidelines (colours, type, logo use). Shipped in the .deb under `/usr/share/doc`.
- `tokens.css` (+ `tokens.json`): the design tokens. Every brand defines the same `--brand-*` variables (`primary`, `primary-light`, `primary-dark`, `accent`, `on-air`, status colours, light and dark surfaces, sidebar, fonts (`sans`, `display` for page titles, `mono`), radii, shadow). Fonts must be self-hosted: add the `@fontsource` package to `packages/ui` and import it in `packages/ui/src/styles.css`.
- `logo.svg`, `logo-on-dark.svg`, `logo-on-light.svg`, `logo-mark.svg`, `favicon.svg`.

The mails that Rond sends use the same colours. Mail programs know no CSS variables, so the build copies the colours from `tokens.css` into the server (`brandTokens()` in `brand.mjs`). That is why they have to be written like `#713C80` there.

UI code never hard-codes brand colours: use the Tailwind classes from `packages/ui/src/styles.css` (`bg-brand`, `text-link`, `bg-ok-soft`, ...) or `var(--brand-*)`. That file also mixes the lighter and darker tones that text and tints need for enough contrast, so a brand only supplies its own colours.

The `name` in `tokens.json` is shown in the interface, for example on the sign-in page. The name and wordmark of the app itself are not part of a brand: they live in `packages/ui/src/components/Wordmark.tsx`.
