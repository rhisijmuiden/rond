# API contract

All routes are JSON under `/api`. Errors: `{ "error": "<code>", "message"?: string }`. Wrong input: 400 `{ "error": "validation_failed", "issues": [{ path, message }] }`.
Everything except the sign-in routes and `GET /api/system/health` needs a session (401 `unauthorized`). The session and the roles are looked at when a call begins, and again when all of it is in (except for a picture): a slow one can take minutes. Unknown routes answer 404 `not_found`, without reading what comes along. A body has at most 256 KB (413), except for a picture.

A page says who is on its screen with the header `X-Rond-User: <user id>`. When the session belongs to somebody else by now, every route that needs a session answers 401 `other_person` before it does anything. So what one person typed never goes in the name of another. Without the header this is not checked.

Every answer to somebody who is signed in has the header `X-Rond-Version: <version>`. A page knows with which version it came, so when it stays open it notices an update. A visitor does not get the header; `GET /api/system/health` -> `{ ok, version }` is for everybody.

## Roles
A user has a set of roles, stored as a JSON array in `users.roles`.

| Role | Dutch label | Meaning |
|---|---|---|
| (none) | Klant | Everyone who signs in. Never stored. |
| `fixer` | Rondmaker | Works on tickets |
| `lead` | Projectleiding | Sets priorities, assigns work |
| `admin` | Beheerder | Everything, including the system pages |

`admin` passes every role check. `lead` and `fixer` do not imply each other.
Server: `requireRole(req, role)` (403 `forbidden`), `hasRole(user, role)`. Web: `hasRole(user, role?)`, `NavItem.role` / `NavGroup.role` hide what a user may not see. The server always checks too.

## Session
- The session is in the cookie `rond_session`. With https it is `__Host-rond_session`: browsers only take a cookie with such a name from this very address, so another website under the same domain cannot sign somebody in as somebody else. With https the plain name does not count. The cookie of a Microsoft sign-in that is going on, `rond_sso_flow`, works the same way.
- `GET /api/auth/status` -> `{ setupRequired: boolean, user: SessionUser | null, sso: { provider: "entra", label: string | null } | null, initialPasswordInUse?: boolean }` (last one only for admins)
- `SessionUser = { id, username, displayName, email, roles: Role[], language: "en" | "nl", authProvider: "local" | "entra" }`. A `displayName` is one line, wherever it comes from: line breaks and other control characters become a space, and characters that turn the reading direction (such as U+202E) go out. An empty one is no name (`null`).
- `PUT /api/auth/profile { displayName?, email?, language? }` -> `{ ok: true }`. null clears a name or address, a field that is not sent stays as it is. The language menu uses it too. Microsoft accounts can only change `language`: the rest comes from Microsoft (400 `sso_account`).
- `PUT /api/auth/password { current, next }` -> `{ ok: true }`: 400 `invalid_current_password`, 400 `sso_account` (a Microsoft account has no password here), 429 `too_many_attempts` (wrong current passwords count as wrong sign-ins). `next` has at least 10 characters.
- `POST /api/auth/logout` -> `{ ok: true }`. Signing out has worked after a 200, or a 401: then that session had ended already, or somebody else is in by now. After anything else, such as no answer or a 502 of a proxy, the pages in this browser keep trying.
- `POST /api/auth/login { username, password }`: 401 `invalid_credentials`, 429 `too_many_attempts` after 10 wrong attempts in 15 minutes from one address for one user name, 50 from anywhere for that name, or 30 from that address for any name (of an IPv6 address only the first half counts). Every attempt counts from the moment it comes in; a successful one is taken back. Two passwords are checked at a time, the others wait for their turn. A name over 128 or a password over 256 characters is a 400, a body over 16 KB a 413.
- Everything under `/api` that is not `GET` or `HEAD` answers 403 `forbidden` when the browser says that it comes from another site or subdomain (`Sec-Fetch-Site`). Safari before 16.4 does not say so, and without https no browser does. Then the name in `Origin` has to be the one that was asked for, or the one in `publicUrl`.
- A session ends after 12 hours without use, always 7 days after signing in (administrators: 24 hours), and when a backup is restored. A new password or other roles end all sessions of that person, except the one that made the change.
- First start: one local admin `admin` with a random password, written to `<confDir>/initial-password` (0600). The file is removed when that password changes. `ROND_DEFAULT_ADMIN=user:password` is only for development and tests. There is no public setup page: `POST /api/auth/setup` does not exist and `setupRequired` is always false. Lost password: `rond-admin reset-password` on the server.

## People (admin only)
- `GET /api/users` -> `{ users: User[] }`, `User = { id, username, displayName, email, roles, language, authProvider, linked: boolean, createdAt, lastSeenAt: string | null, mailRefused: boolean }`. `mailRefused`: the mail server refused their address the last time, for example because of a typing error. It is `false` again once the address changes or a mail goes out
- `POST /api/users { username, authProvider: "entra" | "local", roles, displayName?, email?, language?, password? }`. For `entra`, `username` is the Microsoft sign-in address, must be in an allowed domain (400 `domain_not_allowed`, also when no domains are set up yet) and links at the first sign-in. For `local` it has only letters, digits and `_ . @ -`; if not, the message in `validation_failed` is `username_invalid`.
- `PUT /api/users/:id { roles?, displayName?, email?, language?, password? }`, `DELETE /api/users/:id`. A field that is not sent stays as it is. So send only what somebody changed: a page can be hours old. `last_admin`: Microsoft accounts do not count as administrator before they have signed in, nor while the Microsoft sign-in is off. Errors: `username_taken`, `last_admin`, `cannot_delete_self`, `sso_account` (a password for a Microsoft account), `password_too_short`.

## Microsoft sign-in (admin only)
- `GET | PATCH /api/settings/sso`, `POST /api/settings/sso/test { config? }` (what is on the screen, saved or not) -> 200 `{ ok: true, issuer } | { ok: false, error: string }`, and 400 `validation_failed` for a wrong field
- Config: `{ enabled, tenantId, clientId, clientSecret (masked), publicUrl, buttonLabel, allowedDomains: string[] }` plus read-only `redirectUri`, `callbackPath`. Turning it on needs at least one allowed domain and a `publicUrl` (400 `sso_incomplete`). Turning it off is a 400 `last_admin` when no administrator has a password.
- `publicUrl` is https without a path (http only for localhost). Messages in `validation_failed`: `tenant_id_guid`, `public_url_invalid`, `domain_invalid`.
- New people are created as customer. The domain is checked on the sign-in name (`preferred_username`/`upn`), never on the `email` claim. Guests (`#EXT#`, or a token that says guest in `acct` or `idp`) are refused with `guest_not_allowed`. New accounts get the language of the browser.
- Failure returns to the page that somebody wanted, with `sso_error=<code>` in its query: `disabled, provider_unreachable, access_denied, provider_error, flow_expired, token_invalid, missing_claims, domain_not_allowed, guest_not_allowed, account_conflict`. `provider_error` is also when Microsoft refuses the app itself, such as with a client secret that has expired.

## Mail, backup, updates (admin only)
Routes as in the code: `/api/settings/mail*`, `/api/backup/*`, `/api/system/update*`. All of them are admin only, reading included.
- `PATCH` saves settings: `/api/settings/mail`, `/api/settings/sso`, `/api/backup/schedule` and `/api/system/update/settings`. A field that is not sent stays as it is. So send only what somebody changed: a page can be hours old. `auth` and `dkim` go as a whole. `PUT` does the same, for a page of the first test version that is still open.
- `via` in the mail settings is how Rond sends: `smtp` (default) or `microsoft`, from the address in `mailbox` in Microsoft 365. With `microsoft` that address is required (the message in `validation_failed` is `mail_needs_mailbox`), and the settings for the server, its sign-in and certificate, `fromAddress` and DKIM do nothing. They stay as they are, for who goes back.
- Passwords and other secrets come as `********`. Send that back and the stored one stays, but it only goes to the server that it was saved for: with another `host`, `port` or `security`, or for OAuth 2.0 another `oauth2TokenUrl`, saving, `verify` and `test` answer 400 `secret_needed`. The password of a backup location is needed again after another `protocol`, `host` or `port`; `POST /api/backup/targets/test` then gives `secret_needed` as `error`. A secret that is not in use is dropped in that case. Private keys never leave, so they stay.
- `POST /api/settings/mail/verify { config? }` connects and signs in, `POST /api/settings/mail/test { to, config? }` sends a mail. `config` is what is on the screen, saved or not. Both answer 200 `{ ok: true } | { ok: false, error: string }`, and 400 `validation_failed` for a wrong field, as when saving. `error` is `mail_not_configured` (no server address), `mail_timeout` (the test mail was not away after 30 seconds), a code from the table below or else what the mail server or Microsoft said, in English.
- `mail_disabled` never comes from a route. It is what `mail.open()` and `mail.send()` on the server throw when outgoing mail is off.
- With OAuth 2.0, Microsoft gives a new refresh token every time that Rond asks for access, and each ends after 90 days. Rond stores the newest one itself, so the sign-in only ends when there is no mail at all for 90 days. It never replaces a token that somebody saved meanwhile.
- With `via: "microsoft"`, Rond signs in as the app of the Microsoft sign-in: `tenantId`, `clientId` and `clientSecret` as they are saved there at that moment. Signing in that way can be off. The app needs permission to send: in Exchange for one mailbox, or `Mail.Send` in Entra for all of them.
- `GET /api/settings/mail/microsoft` -> `{ clientId, objectId: string | null, everyMailbox: boolean }`: what the commands for that permission need. `objectId` is the one of the enterprise application, not of the app registration; null when Rond cannot read it. `everyMailbox`: the app has `Mail.Send` in Entra, so it may send as everyone, whatever Exchange says. When Microsoft does not let the app in: a code from the table, 400 `mail_needs_app`, the others 502.

  | Code | What |
  |---|---|
  | `mail_needs_app` | An ID or the secret is missing in the Microsoft sign-in |
  | `mail_app_secret` | The client secret is wrong or has expired |
  | `mail_app_unknown` | Microsoft does not know this app or this tenant |
  | `mail_app_failed` | Anything else; `message` has what Microsoft said, in English. A test mail has that in `error` itself |
  | `mail_app_denied` | Only for a test mail: the app may not send from this mailbox, or not yet |
  | `mail_app_mailbox` | Only for a test mail: there is no such mailbox, or the account has none |
- `GET /api/backup/schedule` -> `{ enabled, targetIds, fullCron, incrementalCron, retentionFull, notifyOnFailure, notifyOnSuccess, timeZone, nextRuns: (string | null)[], failedAt: string | null }`. `timeZone` (such as `Europe/Amsterdam`) is the zone of both cron lines. It comes from the server (`TZ`), so together with `nextRuns` and `failedAt` it is read-only: `PATCH` ignores them. `PATCH` with a wrong cron line: 400 `cron_invalid`. `targetIds` has no locations that were deleted, and `nextRuns` is empty when no chosen location is in use: then there is no backup. `failedAt` is when the last backup to one of those locations failed, also one by hand, until the next one works. It is for the warning on the start page.
- The schedule skips locations with `enabled: false`; starting a backup by hand still works for those. When the incremental backup falls at the moment of the full one, only the full one runs.
- `POST /api/backup/targets` with a new location that is already there (same `name`, `protocol` and `config`) gives that one.
- `POST /api/backup/targets` with a new OneDrive sign-in (`refreshToken: "flow:<flowId>"`): 400 `onedrive_signin_expired` when Rond does not have that sign-in any more. It is kept for at least an hour, but not over a restart. `POST /api/backup/targets/test` gives the same code as `error` in `{ ok: false, error: string }`.
- `POST /api/backup/run { targetId, kind: "full" | "incremental" }`: 404 `not_found` (location deleted), 409 `backup_running`. An incremental backup becomes a full one when there is nothing to build on: the first one of a location, the first one after a change to that location or after a restore, and when a file that it builds on is no longer at the location. That also goes for the schedule. So the `kind` of a run that has just started can still change.
- `GET /api/backup/remote/:targetId`: 404 `not_found`, 502 `target_unreachable` (`message` has what the location said, in English). A backup whose description (`.json`) is over 64 MB is left out.
- `GET /api/backup/runs` -> `{ running: boolean, runs, restoreError: { error: string, message?: string } | null }`. `restoreError` is why the last restore failed; the Backup page shows it. It is null after a start and as soon as a new restore begins. After a restore that worked, `running` stays true until Rond restarts.
- `POST /api/backup/restore`: `not_found`, `backup_running` and `target_unreachable` as above, 409 `backup_newer` (made by a newer version than this one; `message` is that version: install that one or a newer one first), 409 `backup_incomplete` (the full backup it builds on is gone), 422 `backup_damaged` (cannot be read, has no database or secret key, holds anything but files and folders, or does not fit on the disk; `message` has the detail). Rond looks at the size before it fetches an archive, and again when it unpacks it. After any error the current data is untouched.
- The answer to a restore comes when everything is unpacked, and Rond restarts right after it. A proxy can give up earlier. So when an answer is not from Rond (no `error` in it, or no answer at all), the web app asks for `/api/backup/runs` every few seconds. A 401 means that Rond is back with the backup, because a restore signs everybody out. A `restoreError`, or nothing running any more, means that nothing has changed.
- Numbers that were given out after the backup was made do not come back after a restore: the next ticket gets the number that it would have had. Otherwise a link in a mail, or an answer that still waits in a browser, ends up at another ticket.
- SCP: an empty `hostKeySha256` is filled in at the first successful test or the first real connection. After that only that server is accepted.
- `GET /api/system/info` is open to every signed-in user, but returns only `{ app, version, channel }` to non-admins.
- `GET /api/system/update` -> `{ settings, applying: boolean, lastCheck: UpdateCheck | null, state: { status: "installing" | "installed" | "failed", from?, to?, error?, at } | null }`. `applying` is true from the moment that somebody starts an update. Until the package is there, `state` is still the one of the update before. `error` is `update_damaged` (not the package that was announced), `update_unfinished` (no restart after 8 minutes, or a restart with the same version) or else what the system said, in English. `POST .../check` -> `UpdateCheck = { current, channel, latest, available, isDowngrade, releaseName?, releaseNotes?, releaseUrl?, publishedAt?, canApply, reason?: "development_build", checkedAt }`, or 502 `update_check_failed` (`message` says why, in English).
- `POST /api/system/update/apply` -> `{ started: true, from, to }`; how it goes is in `state`. 400 `development_build`, 409 `update_in_progress`, 400 `no_update_available` (there was one at the last check, but not any more), 502 `update_check_failed`, 502 `update_damaged`.
- Update settings: `{ channel: "production" | "test", autoCheck: boolean, repository }`. `repository` is read-only and comes from `ROND_UPDATE_REPOSITORY` (default `rhisijmuiden/rond`). No GitHub token, no other release source: the repository is public. Until someone picks a channel, a test build follows `test`.

# Tickets

Everything in this part lives in `apps/rond`. "Staff" is everyone with at least one role (`fixer`, `lead` or `admin`). Server: `isStaff(user)`, `requireStaff(req)`. Web: `hasRole(user, "staff")`, also in `NavItem.role`, `NavGroup.role` and `AppRoute.role`. A list of ids that you send has at most 200.

## Who may do what

| | Customer, own ticket | Fixer | Lead | Admin |
|---|---|---|---|---|
| Report, reply, close own ticket, say it is not solved | yes | yes | yes | yes |
| See all tickets, write notes, take a free ticket, ask a colleague for help, change status and category, close | | yes | yes | yes |
| Assign to someone, urgent | | | yes | yes |
| Categories, delete a ticket | | | | yes |

- A fixer can give back a ticket of their own. Somebody else's ticket changes hands through a lead.
- Someone who asked for help stays the owner. A helper can do everything a fixer can.
- A lead works on tickets like a fixer: both may take one. Only staff can be assignee or helper.
- A ticket you may not see answers 404 `not_found`, the same as one that does not exist. A thing you may see but not do: 403 `forbidden`. A thing you may do, but not now: 409.

## Types
```ts
type Name = { en: string; nl: string };            // both always filled; the server copies the other one when one is missing
type Person = { id: number; name: string };         // displayName, or else username
type Status = "new" | "busy" | "waiting" | "done"; // Nieuw, Mee bezig, Wacht op melder, Rond
type Attachment = { id: string; name: string; type: "image/png" | "image/jpeg" | "image/webp"; size: number; width: number; height: number };

type TicketSummary = {
  id: number; title: string; category: { id: number; name: Name };
  status: Status; urgent: boolean;
  reporter: Person | null;      // null: account was deleted
  assignee: Person | null; helpers: Person[];
  createdAt: string; updatedAt: string; closedAt: string | null;
  unread: boolean;              // you reported it or are on it, and someone else added something since you last opened it
};
type Message = {
  id: number; kind: "reply" | "note" | "event";
  author: Person | null;        // null: account was deleted, or Rond did it itself (someone lost their role)
  body: string; createdAt: string; attachments: Attachment[];
  event?: { type: "taken" | "assigned" | "released" | "help" | "helpEnded" | "status" | "category" | "urgent" | "closed" | "reopened";
            person?: Person | null; status?: Status; category?: Name; urgent?: boolean };
};
type Ticket = TicketSummary & {
  body: string; attachments: Attachment[]; messages: Message[];   // oldest first
  reporterReachable?: boolean;                                    // only for staff
  can: { reply: boolean; note: boolean; take: boolean; release: boolean; assign: boolean; help: boolean;
         status: boolean; category: boolean; urgent: boolean; close: boolean; reopen: boolean; delete: boolean };
};
```
`can` is the only thing the web app looks at to show a button. A customer never gets notes, nor the events `help`, `helpEnded` and `urgent`, nor `urgent: true` and `helpers`: those are about how staff divide the work. They do not count for `unread` and `updatedAt` of a customer either.

`reporterReachable` is whether there is an address to mail to (see [Mail](#mail)) and the mail server did not refuse it the last time. Otherwise the reporter only sees a question on the next visit, so say that to whoever asks something.

What is in an event, next to `author` (who did it):

| `type` | With |
|---|---|
| `taken`, `closed`, `reopened` | nothing: the author did it |
| `assigned`, `help` | `person`: who it went to |
| `released`, `helpEnded` | `person`: who had it. Can be somebody else than the author |
| `status`, `category`, `urgent` | `status`, `category` or `urgent`: how it is now |

`person` is null only when that account was deleted. Giving a ticket back is always `released`, also when a lead does it with `PUT .../assignee`. Only `PATCH` gives a `status` event. Taking, asking, answering, closing and so on change the status as well, but there the message or event itself tells it.

## Categories
- `GET /api/categories` (everybody) -> `{ categories: { id, name: Name, goesTo: Person[] }[] }` without archived ones, in order. `goesTo` is who gets your report: the fixers of that category; nobody there: all fixers; no fixers at all: the administrators. It is chosen as if you are not there, because your report has to reach somebody else. Only when there is nobody else, it is you. Somebody without a mail address (`reachable: false`, see [Team](#team)) would not hear about it, so they only count when nobody with a role has an address. Until then it rather is you, or a project lead.
- `GET /api/settings/categories` (admin) -> `{ categories: { id, name: Name, fixerIds: number[], archived: boolean, tickets: number }[], staff: { id, name, reachable: boolean }[] }`. `staff` is everybody with a role.
- `POST /api/settings/categories { name: { en?, nl? }, fixerIds }`, `PUT /api/settings/categories/:id { name?, fixerIds?, archived? }`, `DELETE /api/settings/categories/:id` (409 `category_in_use` when it has tickets: archive it), `PUT /api/settings/categories/order { ids: number[] }` (all ids, once each). All answer the same as the GET.
- `PUT` leaves what is not sent as it is. So send only what somebody changed: with the whole list of when the page was loaded, you undo who joined or left the category since then.
- 400 `category_name_required`, 409 `category_name_taken`, 409 `last_category` (one must stay open for reports), 400 `not_staff` (someone in `fixerIds` has no role), 404 `not_found`. A name has at most 60 characters. It is taken when another category has it in the same language, archived ones included.
- `category_in_use` also comes when a ticket was moved to this category once: its history shows the name. So it can happen with `tickets: 0`.
- A new installation starts with: Studio and broadcast, Workplace and account, Website and app, Studio and building, Software bug, New idea, Not sure.

## Screenshots
- `POST /api/attachments?name=<file name>` with the image as the raw body and its own `Content-Type` -> 201 `Attachment`. At most 10 MB (413 `attachment_too_large`), PNG, JPEG or WebP by content, not by name (415 `attachment_type`), at most 50 megapixels (400 `attachment_dimensions`). Someone can have 20 uploads that are not in a ticket yet (429 `too_many_uploads`); what is not used within 24 hours is deleted. 400 `attachment_incomplete` when the connection broke halfway.
- 507 `disk_full` when the server has less than 500 MB free. Only uploads stop then, so there is room for everything else, and an administrator can still clear up.
- The browser makes the picture smaller first by drawing it again: the longest side is at most 2560 px for a screenshot (the file was a PNG) and 1920 px for a photo (any other file). A capture of a whole page may be longer, up to 16,000 px, so that it stays 960 px wide. Drawing it again also removes the location that phones put in a photo.
- `name` in the answer is the file name without folders and with the extension that fits the content. Without a name it is `screenshot`.
- `GET /api/attachments/:id` -> the image; `HEAD` gives only the headers. Only for who uploaded it as long as it is not in a ticket; after that for who may read the message it belongs to. Otherwise 404.
- `DELETE /api/attachments/:id` -> `{ ok: true }`: your own, not yet used, with its small version. 403 when it is in a ticket, 404 when you may not see it.
- `PUT /api/attachments/:id/small` with a small version for the tiles as the raw body -> `{ ok: true }`. For the same pictures as `DELETE`, with the same 403 and 404. JPEG by content (415), at most 100 kB (413) and 1000 px a side (400 `attachment_dimensions`). 400 `attachment_incomplete` and 507 are as above. A second one changes nothing. The browser sends it right after the picture: what a tile shows, so cut from the top to a shape between 1:2 and 2:1, 288 px on the short side. A picture of less than 40 kB gets none.
- `GET /api/attachments/:id/small` -> the small version, or the image itself when there is none. For who may see the image.
- A report or message has at most 6 (`attachmentIds`), shown in that order. An unknown, used or someone else's id: 400 `attachment_unknown`.

## Tickets
- `POST /api/tickets { categoryId, title, body, attachmentIds? }` -> 201 `{ id, goesTo: Person[] }`, with the same people as in `GET /api/categories`. `title` 3 to 120 characters on one line, `body` 1 to 5000. Before the server counts, it cleans every title and text: characters that turn the reading direction go out, and so do control characters (a space comes in their place in a title; line breaks and tabs stay in a text). 400 `category_unknown` (also archived). At most 20 reports an hour for one person: 429 `too_many_tickets`. The same report again within 10 minutes (same person, category, title, text and pictures) answers with the number that is there: an answer can get lost on its way back, and then people try again. That gives no second mail and does not count for the hour. Without pictures the earlier report has to be open still: after it was closed the same words are a new report. When somebody moved it to another category meanwhile, it is still the same report.
- `GET /api/tickets/mine` -> `{ tickets: TicketSummary[], older: number }`: what you reported, open ones first (last changed on top), then the 20 last closed. `older` is how many closed ones are not in it. With `?all=1` you get those too, and `older` is 0.
- `GET /api/tickets` (staff) -> `{ tickets: TicketSummary[] }`: all open ones, urgent first, then oldest first.
- `GET /api/tickets/done?q=&before=&beforeId=` (staff) -> `{ tickets: TicketSummary[], more: boolean }`: 50 at a time, last closed first. For the next ones, `before` and `beforeId` are `closedAt` and `id` of the last one you have: both or neither (400). They are a place in the list, so it does not matter when that ticket is reopened or deleted. `q` looks in number (`12` or `#12`), title and report: all words have to be there. Capitals make no difference, accents do: `café` finds `CAFÉ`, but not `cafe`. Only the first 100 characters count.
- `GET /api/tickets/counts` -> `{ mineUnread: number, open?: number, free?: number, assigned?: number, assignedUnread?: number }`; the last four for staff only, about open tickets (`assigned`: yours or asked for help). `mineUnread` counts what is in `mine` without `all`, so also what was just closed.
- `GET /api/tickets/:id` -> `Ticket`, and marks it as read for you.

Every call below answers with the changed `Ticket`, and marks it as read for you. Every `body` has at most 5000 characters. Where it is optional, an empty one counts as none. Someone without a role can add 60 lines an hour to the history of tickets, all together: replies, closing and reopening. After that: 429 `too_many_messages`.
- `POST /api/tickets/:id/messages { body, note?: boolean, waiting?: boolean, attachmentIds? }`. `note`: only staff sees it. `waiting`: staff asks the reporter something, status becomes `waiting`. A reply of the reporter on a waiting ticket sets it back to `busy` (or `new` without an assignee). A reply on a closed ticket leaves it closed: people say thank you. `waiting` also works on a ticket that nobody has. `note` and `waiting` together: 400. The same message again within 10 minutes (same person, kind, text and pictures) changes nothing. "The same pictures" are the same `attachmentIds`, so the same text with a new picture is a new message. Without pictures it has to be the last thing that was said, and the status has to stay as it is. Closing by somebody else counts as something that was said, your own closing does not. A note in between does not count for a reply either, or the reporter could tell that there is one.
- `POST /api/tickets/:id/take`: 409 `already_taken` when someone else has it; when you have it already, nothing changes. `POST .../release`: the assignee gives it back, status `new`.
- `PUT /api/tickets/:id/assignee { userId: number | null }` (lead): 400 `not_staff`. null gives it back, yourself is the same as `take`. Who gets a ticket is no longer a helper.
- `POST /api/tickets/:id/helpers { userId, body? }` (`body` becomes a note), `DELETE /api/tickets/:id/helpers/:userId`. 400 `not_staff`, 409 `already_on_it`. The same question again within 10 minutes (same person, colleague and text) changes nothing and is no 409. Everybody with `can.help` may also take someone off, themselves included.
- `PATCH /api/tickets/:id { status?: "busy" | "waiting", categoryId?, urgent? }`. `status` needs an assignee (409 `no_assignee`).
- `POST /api/tickets/:id/close { body?, attachmentIds? }` (`body` becomes a reply, before the event). `POST .../reopen { body, attachmentIds? }` (`body` becomes a reply, after the event): back to `busy`, or `new` without an assignee. 409 `ticket_open` when it is not closed. Who has no role any more is then off the ticket. The pictures belong to that reply, so without a `body` they are a 400. When that reply is in already (the same message again, see above) no second one is made. The same again within 10 minutes (same person, text and pictures) changes nothing and is no 409. When somebody opened (or closed) the ticket since, it closes (or opens) once more.
- A closed ticket has to be reopened first for anything but a reply or a note, so also for a question (`waiting`): 409 `ticket_closed`.
- `DELETE /api/tickets/:id` (admin) -> `{ ok: true }`: with all messages and screenshots, for good.

## Team
- `GET /api/team` (staff) -> `{ people: { id, name, roles: Role[], reachable: boolean, categoryIds: number[], assigned: number, helping: number }[], me: { mailNew: boolean }, mailEnabled: boolean }`. Counts are open tickets.
- `reachable` is whether there is an address to mail to (see [Mail](#mail)), also when outgoing mail is off. Do not offer anybody without one when somebody else assigns a ticket, asks for help or picks who knows about a category: nobody would tell them. The `admin` of the installation starts like that. They can take a ticket themselves, also one that a colleague has, and the server does not refuse them. In `people` they are only there for themselves, or when they have something: a category, a ticket or one they help with.
- `categoryIds` has no archived categories. `mailNew` is on until someone turns it off. `mailEnabled` is whether outgoing mail is on at all: the page must not promise mail while nobody sends it.
- `PUT /api/team/me { categoryIds?, mailNew? }` (staff) -> the same as the GET: what you are good at, and whether you get mail about new reports. 400 `category_unknown` (also archived).
- When someone loses all roles or is deleted, their open tickets become free again and they leave all categories.

## Mail
Only when outgoing mail is turned on. In the language of the reader, with a link when the public address is set up (Microsoft sign-in). Nobody gets mail about what they did themselves.

| When | To |
|---|---|
| New report | Its `goesTo`, those with `mailNew` on |
| Given back or made free, also when Rond does it because someone lost their role | As with a new report, but chosen as if who had it and who gives it back are not there: the others in the category, else all other fixers, else the other administrators. And its helpers, who have to know that nobody has it any more |
| Somebody else gave your ticket to a colleague, took it over or made it free | Who had it |
| Moved to another category while nobody works on it (no assignee, no helpers) | Who gets the new category, those with `mailNew` on, except who already hears about it through the old one. As with a new report, it is chosen as if the person who reported it is not there. Unless they move it themselves: who moves it to a category of their own wants to do it, and then nobody else hears about it |
| Assigned to you by someone else, asked for help | That person |
| Taken or assigned for the first time, reply, question, closed | The reporter |
| Reply of the reporter, reopened | Assignee and helpers. No assignee: also who can take it, as with a new report, chosen as if whoever replies or reopens is not there, and then the mail says that it is free, unless it is done. A reply also goes to who can have asked for it |
| Closed by the reporter or by a colleague | Assignee and helpers: there is nothing left to do, with the last reply when there is one. Who reported it gets the mail for the reporter instead |
| Note | Assignee and helpers, and who can have asked for it |

"Who can have asked for it" is every colleague who wrote something there since the writer last answered, also when they do not work on it:
- What the writer says in a row, until a colleague writes something, is one answer. What staff says to the reporter is no answer to a colleague, who does not hear that. Nor are the words that come with asking for help.
- Whoever had the ticket or helped, and is done with it, can only be asked something back. They hear one more message of whoever has the ticket now, or of everybody while nobody has it. This ends when they write something again.
- When a ticket is opened again, this starts from the beginning.
- Only what the writer can read counts: a reporter without a role does not answer a note. What the reporter said in a reply does not count for a note.
- The words that come with closing, opening again or asking for help do not go to them.

Assignees and helpers without a role do not count: a closed ticket can still have them. One change gives nobody more than one mail. When staff reopens a ticket, the reporter gets the text as a reply, unless that reply was in already. Mail goes to the address of the account, or else to the user name when that is an address.

Every mail has a plain text and an HTML version (`apps/rond/server/mail/layout.ts`), and the headers `Auto-Submitted: auto-generated` and `X-Auto-Response-Suppress: OOF, AutoReply` against holiday replies. Microsoft 365 takes out the first one when Rond sends through it. The second one is not `All`, because then Exchange does not report either that a mail did not arrive. A mail has no pictures: when they belong to what it shows, it says how many there are in Rond. It also says that answers belong in Rond, because nobody reads replies yet. The link is `<public address>/tickets/<id>`, with the public address from the settings and never from the request. The subject is `[#12] Title`.

Mail waits in the database until the mail server takes it: tried again after 1, 5, 15 and 60 minutes and 6, 12, 24 and 24 hours, then dropped with a warning in the log. That is almost three days. When somebody saves the settings for mail or for the Microsoft sign-in, or when a test mail arrives, everything that waits is tried again at once and starts from the beginning. An address that the mail server refuses for good is dropped at once, also with a warning. A refusal about the sender or about Rond itself is not about the address, so then it is tried again. Through Microsoft 365, only `ErrorInvalidRecipients` counts as such a refusal. A secret that has expired, a permission that is not there yet and an answer that Rond does not know count as no contact. After two mails in a row without contact with the mail server, all others wait a minute; that does not count as an attempt. The first mail that goes out after such an outage takes along everything that waits, although the next attempt can be hours away. When Rond has just started it does not know any more why mail waits, so then the same happens once.

- A mail that is no longer so by the time it can go is not sent: that something is new, moved or free when somebody has it or it is done, that you have it when it went on to a colleague, that you are asked for help when you are not a helper any more, and that somebody is working on it when it is done.
- About one ticket, a person gets the oldest mail first.
- An attempt is written down before it is made. When that is not possible, on a full disk, nothing is sent. So the same mail never goes out again and again.
- One mail gets at most 5 minutes, because some mail servers check a mail before they say that they have it. The test button and alerts get 30 seconds.
- All attempts have the same `Message-ID` and the same `Date` (the moment it happened). Exchange and other mail systems recognise a second copy by those.
- Saved settings count from the next mail on. When outgoing mail is turned off, everything that waits is dropped, with a warning in the log. The page says so before somebody saves that.
- Mail whose turn was more than 3 days ago is dropped: it comes from an old backup, or Rond was off for days.
- `GET /api/settings/mail/waiting` (admin) -> `{ waiting: number, error: string | null }`, for the warning on the start page. `waiting` is 0 until one mail was tried twice, so a hiccup does not show. From then on it is everything that waits. `error` is why it went wrong the last time, with the same codes as a [test mail](#mail-backup-updates-admin-only), only `mail_timeout` comes after 5 minutes here. It is null when `waiting` is 0, and after a restart until the next attempt. Except when the mail server was away for so long that mails were given up: then it stays until a mail goes out, or until a repair as above. An address that is refused for good is not in it: that mail does not wait.
