# API contract, phase 1

All routes are JSON under `/api`. Errors: `{ "error": "<code>", "message"?: string }`. Wrong input: 400 `{ "error": "validation_failed", "issues": [{ path, message }] }`.
Everything except the sign-in routes and `GET /api/system/health` needs a session (401 `unauthorized`). Unknown routes answer 404 `not_found`.

## Roles
A user has a set of roles, stored as a JSON array in `users.roles`.

| Role | Dutch label | Meaning |
|---|---|---|
| (none) | Klant | Everyone who signs in. Never stored. |
| `fixer` | Rondmaker | Works on tickets |
| `lead` | Projectleiding | Sets priorities, assigns work, approves ideas |
| `admin` | Beheerder | Everything, including the system pages |

`admin` passes every role check. `lead` and `fixer` do not imply each other.
Server: `requireRole(req, role)` (403 `forbidden`), `hasRole(user, role)`. Web: `hasRole(user, role?)`, `NavItem.role` / `NavGroup.role` hide what a user may not see. The server always checks too.

## Session
- `GET /api/auth/status` -> `{ setupRequired: boolean, user: SessionUser | null, sso: { provider: "entra", label: string | null } | null, initialPasswordInUse?: boolean }` (last one only for admins)
- `SessionUser = { id, username, displayName, email, roles: Role[], language: "en" | "nl", authProvider: "local" | "entra" }`
- `POST /api/auth/login`, `POST /api/auth/logout`, `PUT /api/auth/profile`, `PUT /api/auth/password`: as in the code today. Changing the language in the menu is stored with `PUT /api/auth/profile { language }`. Wrong current passwords count as wrong sign-ins: 429 `too_many_attempts`.
- `POST /api/auth/login { username, password }`: 401 `invalid_credentials`, 429 `too_many_attempts` after 10 wrong attempts in 15 minutes from one address for one user name, or 50 from anywhere. Every attempt counts from the moment it comes in; a successful one is taken back. A name over 128 or a password over 256 characters is a 400, a body over 16 KB a 413.
- Everything under `/api` that is not `GET` or `HEAD` answers 403 `forbidden` when the browser says that it comes from another site or subdomain (`Sec-Fetch-Site`).
- A session ends after 12 hours without use, always 7 days after signing in (administrators: 24 hours), and when a backup is restored. A new password or other roles end all sessions of that person, except the one that made the change.
- First start: one local admin `admin` with a random password, written to `<confDir>/initial-password` (0600). The file is removed when that password changes. `ROND_DEFAULT_ADMIN=user:password` is only for development and tests. There is no public setup page: `POST /api/auth/setup` does not exist and `setupRequired` is always false. Lost password: `rond-admin reset-password` on the server.

## Home
- `GET /api/home` (everybody who is signed in) -> `{ greetingName: string, roles: Role[], version: string }`. `greetingName` is the first name.

## People (admin only)
- `GET /api/users` -> `{ users: User[] }`, `User = { id, username, displayName, email, roles, language, authProvider, linked: boolean, createdAt, lastSeenAt: string | null }`
- `POST /api/users { username, authProvider: "entra" | "local", roles, displayName?, email?, language?, password? }`. For `entra`, `username` is the Microsoft sign-in address, must be in an allowed domain (400 `domain_not_allowed`, also when no domains are set up yet) and links at the first sign-in.
- `PUT /api/users/:id { roles, displayName?, email?, language?, password? }` (a field that is not sent stays as it is), `DELETE /api/users/:id`. `last_admin`: Microsoft accounts that never signed in do not count as administrator. Errors: `username_taken`, `last_admin`, `cannot_delete_self`, `sso_account`, `password_too_short`.

## Microsoft sign-in (admin only)
- `GET | PUT /api/settings/sso`, `POST /api/settings/sso/test`
- Config: `{ enabled, tenantId, clientId, clientSecret (masked), publicUrl, buttonLabel, allowedDomains: string[] }` plus read-only `redirectUri`, `callbackPath`. Turning it on needs at least one allowed domain and a `publicUrl` (400 `sso_incomplete`).
- `publicUrl` is https without a path (http only for localhost). Messages in `validation_failed`: `tenant_id_guid`, `public_url_invalid`, `domain_invalid`.
- New people are created as customer. The domain is checked on the sign-in name (`preferred_username`/`upn`), never on the `email` claim. Guests (`#EXT#`, or a token that says guest in `acct` or `idp`) are refused with `guest_not_allowed`. New accounts get the language of the browser.
- Failure returns to `/?sso_error=<code>`: `disabled, provider_unreachable, access_denied, provider_error, flow_expired, token_invalid, missing_claims, domain_not_allowed, guest_not_allowed, account_conflict`.

## Mail, backup, updates (admin only)
Routes as in the code: `/api/settings/mail*`, `/api/backup/*`, `/api/system/update*`. All of them are admin only, reading included.
- `GET /api/backup/schedule` -> `{ enabled, targetIds, fullCron, incrementalCron, retentionFull, notifyOnFailure, notifyOnSuccess, timeZone, nextRuns: (string | null)[] }`. `timeZone` (such as `Europe/Amsterdam`) is the zone of both cron lines. It comes from the server (`TZ`), so together with `nextRuns` it is read-only: `PUT` ignores them. `PUT` with a wrong cron line: 400 `cron_invalid`.
- The schedule skips locations with `enabled: false`; starting a backup by hand still works for those. When the incremental backup falls at the moment of the full one, only the full one runs.
- `POST /api/backup/run`: 404 `not_found` (location deleted), 409 `backup_running`.
- `GET /api/backup/remote/:targetId`: 404 `not_found`, 502 `target_unreachable` (`message` has what the location said, in English).
- `POST /api/backup/restore`: `not_found`, `backup_running` and `target_unreachable` as above, 409 `backup_incomplete` (the full backup it builds on is gone), 422 `backup_damaged` (cannot be read, has no database or secret key, holds anything but files and folders, or does not fit on the disk; `message` has the detail). After any error the current data is untouched.
- SCP: an empty `hostKeySha256` is filled in at the first successful test or the first real connection. After that only that server is accepted.
- `GET /api/system/info` is open to every signed-in user, but returns only `{ app, version, channel }` to non-admins.
- `GET /api/system/update` -> `{ settings, applying: boolean, lastCheck: UpdateCheck | null, state: { status: "installing" | "installed" | "failed", from?, to?, error?, at } | null }`. `POST .../check` -> `UpdateCheck = { current, channel, latest, available, isDowngrade, releaseName?, releaseNotes?, releaseUrl?, publishedAt?, canApply, reason?: "development_build", checkedAt }`.
- Update settings: `{ channel: "production" | "test", autoCheck: boolean, repository }`. `repository` is read-only and comes from `ROND_UPDATE_REPOSITORY` (default `rhisijmuiden/rond`). No GitHub token, no other release source: the repository is public. Until someone picks a channel, a test build follows `test`.
