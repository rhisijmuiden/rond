# Rond

Simple tickets, projects and ideas for a team of volunteers. Not ITSM: no SLA, no escalation.
Monorepo (pnpm workspaces, TypeScript, Node 24, Fastify + node:sqlite, React 19, Tailwind 4, i18next).

- `branding/`: house styles, `branding/active-brand` picks one, imported as `@brand/...`. Colours and fonts only from `tokens.css` (`--brand-*`).
- `packages/platform` (`@rond/platform`): auth, Microsoft sign-in, roles, mail (SMTP or Microsoft 365), backup/restore, self-update.
- `packages/ui` (`@rond/ui`): React shell, left sidebar, Info dialog, system pages. Apps call `mountPlatformApp`.
- `apps/rond`: the app itself (server + web). Migrations are append-only.
- `packaging/`: Debian 13 package `rond` (own Node runtime, user `rond`) and `install.sh`.
- `docs/api-contract.md`: agreement between server and web. Change it in the same commit as the code.

Rules:
- Every user-facing string goes through i18n, with both `en` and `nl`.
- Admin pages keep the menu on the left and the Info button in the sidebar.
- This repository is public: no internal addresses, host names, personal names, e-mail addresses or secrets. Use example.com.
- Every feature adds `changelog/<version>/<feature>.json` (EN + NL).
- Branches: feature branch -> PR into `test` -> `main` (production). A push to either publishes a release.

Commands: `pnpm install`, `pnpm typecheck`, `pnpm test`, `pnpm dev` (API :8080, web :5173), `pnpm build`.
