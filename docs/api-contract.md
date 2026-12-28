# API contract

All routes are JSON under `/api`. Errors: `{ "error": "<code>", "message"?: string }`. Wrong input: 400 `{ "error": "validation_failed", "issues": [{ path, message }] }`.
Everything except the sign-in routes and `GET /api/system/health` needs a session (401 `unauthorized`). The session and the roles are looked at when a call begins, and again when all of it is in (except for a picture): a slow one can take minutes. Unknown routes answer 404 `not_found`, without reading what comes along. A body has at most 256 KB (413), except for a picture, and for a draft of the [handbook](#writing) (1 MB).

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
- `GET /api/users` -> `{ users: User[] }`, `User = { id, username, displayName, email, roles, language, authProvider, linked: boolean, createdAt, lastSeenAt: string | null, mailRefused: boolean }`. `mailRefused`: the mail server refused their address the last time, for example because of a typing error, or a mail to them came back (see [Mailbox](#mailbox)). After a refusal it is `false` again once the address changes or a mail goes out. After a mail that came back that says nothing, so then it takes another address, a mail from them, or an administrator
- `POST /api/users { username, authProvider: "entra" | "local", roles, displayName?, email?, language?, password? }`. For `entra`, `username` is the Microsoft sign-in address, must be in an allowed domain (400 `domain_not_allowed`, also when no domains are set up yet) and links at the first sign-in. For `local` it has only letters, digits and `_ . @ -`; if not, the message in `validation_failed` is `username_invalid`.
- `PUT /api/users/:id { roles?, displayName?, email?, language?, password?, mailRefused?: false }`, `DELETE /api/users/:id`. A field that is not sent stays as it is. So send only what somebody changed: a page can be hours old. `last_admin`: Microsoft accounts do not count as administrator before they have signed in, nor while the Microsoft sign-in is off. Errors: `username_taken`, `last_admin`, `cannot_delete_self`, `sso_account` (a password for a Microsoft account), `password_too_short`.

## Microsoft sign-in (admin only)
- `GET | PATCH /api/settings/sso`, `POST /api/settings/sso/test { config? }` (what is on the screen, saved or not) -> 200 `{ ok: true, issuer } | { ok: false, error: string }`, and 400 `validation_failed` for a wrong field
- Config: `{ enabled, tenantId, clientId, clientSecret (masked), publicUrl, buttonLabel, allowedDomains: string[] }` plus read-only `redirectUri`, `callbackPath`. Turning it on needs at least one allowed domain and a `publicUrl` (400 `sso_incomplete`). Turning it off is a 400 `last_admin` when no administrator has a password.
- `publicUrl` is https without a path (http only for localhost). Messages in `validation_failed`: `tenant_id_guid`, `public_url_invalid`, `domain_invalid`.
- New people are created as customer. The domain is checked on the sign-in name (`preferred_username`/`upn`), never on the `email` claim. Guests (`#EXT#`, or a token that says guest in `acct` or `idp`) are refused with `guest_not_allowed`. New accounts get the language of the browser.
- Failure returns to the page that somebody wanted, with `sso_error=<code>` in its query: `disabled, provider_unreachable, access_denied, provider_error, flow_expired, token_invalid, missing_claims, domain_not_allowed, guest_not_allowed, account_conflict`. `provider_error` is also when Microsoft refuses the app itself, such as with a client secret that has expired.

## Mail, backup, updates (admin only)
Routes as in the code: `/api/settings/mail*`, `/api/backup/*`, `/api/system/update*`. All of them are admin only, reading included.
- `PATCH` saves settings: `/api/settings/mail`, `/api/settings/sso`, `/api/backup/schedule` and `/api/system/update/settings`. A field that is not sent stays as it is. So send only what somebody changed: a page can be hours old. `auth` and `dkim` go as a whole. `PUT` does the same, for a page of the first test version that is still open.
- `via` in the mail settings is how Rond sends: `smtp` (default) or `microsoft`, from the address in `mailbox` in Microsoft 365. With `microsoft` that address is required (the message in `validation_failed` is `mail_needs_mailbox`), and the settings for the server, its sign-in and certificate, `fromAddress` and DKIM do nothing. They stay as they are, for who goes back. While Rond reads that mailbox (see [Mailbox](#mailbox)), answers go there and `replyTo` does nothing either.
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
- Numbers that were given out after the backup was made do not come back after a restore: the next ticket gets the number that it would have had. Otherwise a link in a mail, or an answer that still waits in a browser, ends up at another ticket. The same goes for articles, their versions, drafts and links.
- The handbook is in every backup, with all versions and drafts. Versions that an administrator destroyed are still in the backups from before, and come back when somebody restores one of those: destroy them again then.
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
type MailFile = { id: string; name: string; size: number };   // came along with a mail, only to download
type ByMail = {                 // it came by mail (see Mailbox)
  at: string;                   // when Exchange got it. Not when the sender sent it: the clock of a phone can be wrong
  // Files that did not come along. kind: Rond does not take these, or it is another mail. size: too large, or a picture with too many
  // pixels. count: there were too many. link: something in OneDrive or SharePoint that was shared and not sent along. failed: Microsoft
  // did not give it, or the disk is full. An empty name: Rond could not find out which files there were.
  leftOut?: { name: string; why: "kind" | "size" | "count" | "link" | "failed" }[];
  small?: number;               // how many small pictures were left out
  cut?: true;                   // not all of the text is here: it was too long, or a mail of somebody else stood in it. The rest is in the mailbox
  takenInBy?: Person | null;    // only for staff: an administrator took it in by hand, so Rond did not check the sender
};

type TicketSummary = {
  id: number; title: string; category: { id: number; name: Name };
  software: SoftwareName | null; // what it is about (see Software). For everybody who may see the ticket
  status: Status; urgent: boolean;
  reporter: Person | null;      // null: account was deleted
  assignee: Person | null; helpers: Person[];
  createdAt: string; updatedAt: string; closedAt: string | null;
  unread: boolean;              // you reported it or are on it, and someone else added something since you last opened it
};
type Message = {
  id: number; kind: "reply" | "note" | "event";
  author: Person | null;        // null: account was deleted, or Rond did it itself (someone lost their role)
  body: string; createdAt: string; attachments: Attachment[]; files: MailFile[]; mail?: ByMail;
  event?: { type: "taken" | "assigned" | "released" | "help" | "helpEnded" | "status" | "category" | "urgent" | "closed" | "reopened";
            person?: Person | null; status?: Status; category?: Name; urgent?: boolean };
};
type Ticket = TicketSummary & {
  body: string; attachments: Attachment[]; files: MailFile[]; mail?: ByMail;
  messages: Message[];                                            // oldest first
  reporterReachable?: boolean;                                    // only for staff
  can: { reply: boolean; note: boolean; take: boolean; release: boolean; assign: boolean; help: boolean;
         status: boolean; category: boolean; urgent: boolean; close: boolean; reopen: boolean; delete: boolean };
};
```
`can` is the only thing the web app looks at to show a button. A customer never gets notes, nor the events `help`, `helpEnded` and `urgent`, nor `urgent: true` and `helpers`: those are about how staff divide the work. They do not count for `unread` and `updatedAt` of a customer either.

`reporterReachable` is whether there is an address to mail to (see [Mail](#mail)) and it is not `mailRefused` (see [People](#people-admin-only)). Otherwise the reporter only sees a question on the next visit, so say that to whoever asks something.

What is in an event, next to `author` (who did it):

| `type` | With |
|---|---|
| `taken`, `closed`, `reopened` | nothing: the author did it |
| `assigned`, `help` | `person`: who it went to |
| `released`, `helpEnded` | `person`: who had it. Can be somebody else than the author |
| `status`, `category`, `urgent` | `status`, `category` or `urgent`: how it is now |

`person` is null only when that account was deleted. Giving a ticket back is always `released`, also when a lead does it with `PUT .../assignee`. Only `PATCH` gives a `status` event. Taking, asking, answering, closing and so on change the status as well, but there the message or event itself tells it.

## Categories
These are the categories of tickets. The [main categories](#main-categories) of the handbook are something else.
- `GET /api/categories` (everybody) -> `{ categories: { id, name: Name, goesTo: Person[] }[], mailbox: string | null }` without archived ones, in order. `mailbox` is where people can mail instead, while that works (see [Mailbox](#mailbox)). `goesTo` is who gets your report: the fixers of that category; nobody there: all fixers; no fixers at all: the administrators. It is chosen as if you are not there, because your report has to reach somebody else. Only when there is nobody else, it is you. Somebody without a mail address (`reachable: false`, see [Team](#team)) would not hear about it, so they only count when nobody with a role has an address. Until then it rather is you, or a project lead.
- `GET /api/settings/categories` (admin) -> `{ categories: { id, name: Name, fixerIds: number[], archived: boolean, tickets: number }[], staff: { id, name, reachable: boolean }[] }`. `staff` is everybody with a role.
- `POST /api/settings/categories { name: { en?, nl? }, fixerIds }`, `PUT /api/settings/categories/:id { name?, fixerIds?, archived? }`, `DELETE /api/settings/categories/:id` (409 `category_in_use` when it has tickets: archive it), `PUT /api/settings/categories/order { ids: number[] }` (all ids, once each). All answer the same as the GET.
- `PUT` leaves what is not sent as it is. So send only what somebody changed: with the whole list of when the page was loaded, you undo who joined or left the category since then.
- 400 `category_name_required`, 409 `category_name_taken`, 409 `last_category` (one must stay open for reports), 409 `category_for_mail` (archiving or deleting the one that is picked for [mail](#mailbox)), 400 `not_staff` (someone in `fixerIds` has no role), 404 `not_found`. A name has at most 60 characters. It is taken when another category has it in the same language, archived ones included.
- `category_in_use` also comes when a ticket was moved to this category once: its history shows the name. So it can happen with `tickets: 0`.
- A new installation starts with: Studio and broadcast, Workplace and account, Website and app, Studio and building, Software bug, New idea, Not sure.

## Screenshots
- `POST /api/attachments?name=<file name>` with the image as the raw body and its own `Content-Type` -> 201 `Attachment`. At most 10 MB (413 `attachment_too_large`), PNG, JPEG or WebP by content, not by name (415 `attachment_type`), at most 50 megapixels (400 `attachment_dimensions`). Someone can have 20 uploads that are not in a ticket, in the [handbook](#the-text-of-an-article) or in an [idea or a plan](#pictures-of-an-idea-or-a-plan) yet (429 `too_many_uploads`); what is not used within 24 hours is deleted. One in a draft of an article is used. 400 `attachment_incomplete` when the connection broke halfway.
- 507 `disk_full` when the server has less than 500 MB free. Only uploads stop then, so there is room for everything else, and an administrator can still clear up.
- The browser makes the picture smaller first by drawing it again: the longest side is at most 2560 px for a screenshot (the file was a PNG) and 1920 px for a photo (any other file). A capture of a whole page may be longer, up to 16,000 px, so that it stays 960 px wide. Drawing it again also removes the location that phones put in a photo.
- `name` in the answer is the file name without folders and with the extension that fits the content. Without a name it is `screenshot`.
- `GET /api/attachments/:id` -> the image; `HEAD` gives only the headers. A `MailFile` comes as `application/octet-stream` and always as a download, so no browser opens it by itself. Only for who uploaded it as long as it is in nothing; after that for who may read the message it belongs to. One in the handbook is only for staff: for who may read an article that has it in one of its versions, and for who has it in a draft. One in an idea or a plan is for everybody who signs in. Otherwise 404.
- `DELETE /api/attachments/:id` -> `{ ok: true }`: your own, not yet used, with its small version. 403 when it is in a ticket, in the handbook, or in an idea or a plan, 404 when you may not see it.
- `PUT /api/attachments/:id/small` with a small version for the tiles as the raw body -> `{ ok: true }`. For the same pictures as `DELETE`, with the same 403 and 404. JPEG by content (415), at most 100 kB (413) and 1000 px a side (400 `attachment_dimensions`). 400 `attachment_incomplete` and 507 are as above. A second one changes nothing. The browser sends it right after the picture: what a tile shows, so cut from the top to a shape between 1:2 and 2:1, 288 px on the short side. A picture of less than 40 kB gets none.
- `GET /api/attachments/:id/small` -> the small version, or the image itself when there is none. For who may see the image.
- A report or message has at most 6 (`attachmentIds`), shown in that order. One that came by mail can have more. An unknown, used or someone else's id: 400 `attachment_unknown`. One that is in the handbook, or in an idea or a plan, is used.

## Tickets
- `POST /api/tickets { categoryId, softwareId?, title, body, attachmentIds? }` -> 201 `{ id, goesTo: Person[] }`, with the same people as in `GET /api/categories`. `title` 3 to 120 characters on one line, `body` 1 to 5000 (by [mail](#mailbox) 20,000). Before the server counts, it cleans every title and text: characters that turn the reading direction go out, and so do control characters (a space comes in their place in a title; line breaks and tabs stay in a text). 400 `category_unknown` (also archived), 400 `software_unknown` (also archived). `softwareId` can be null. At most 20 reports an hour for one person: 429 `too_many_tickets`. The same report again within 10 minutes (same person, category, software, title, text and pictures) answers with the number that is there: an answer can get lost on its way back, and then people try again. That gives no second mail and does not count for the hour. Without pictures the earlier report has to be open still: after it was closed the same words are a new report. When somebody moved it to another category meanwhile, it is still the same report. Without pictures, the same words about other software are another report. With the same pictures it is the same one: each is sent only once, so then a colleague changed the software.
- `GET /api/tickets/mine` -> `{ tickets: TicketSummary[], older: number }`: what you reported, open ones first (last changed on top), then the 20 last closed. `older` is how many closed ones are not in it. With `?all=1` you get those too, and `older` is 0.
- `GET /api/tickets` (staff) -> `{ tickets: TicketSummary[] }`: all open ones, urgent first, then oldest first.
- `GET /api/tickets/done?q=&before=&beforeId=` (staff) -> `{ tickets: TicketSummary[], more: boolean }`: 50 at a time, last closed first. For the next ones, `before` and `beforeId` are `closedAt` and `id` of the last one you have: both or neither (400). They are a place in the list, so it does not matter when that ticket is reopened or deleted. `q` looks in number (`12` or `#12`), title and report: all words have to be there. Capitals make no difference, accents do: `café` finds `CAFÉ`, but not `cafe`. Only the first 100 characters count.
- `GET /api/tickets/counts` -> `{ mineUnread: number, open?: number, free?: number, assigned?: number, assignedUnread?: number, mailCheck?: number }`; the last five for staff only, about open tickets (`assigned`: yours or asked for help). `mailCheck` is only for administrators, once reading the [mailbox](#mailbox) was turned on: how many mails wait for them. `mineUnread` counts what is in `mine` without `all`, so also what was just closed.
- `GET /api/tickets/:id` -> `Ticket`, and marks it as read for you.

Every call below answers with the changed `Ticket`, and marks it as read for you. Every `body` has at most 5000 characters. Where it is optional, an empty one counts as none. Someone without a role can add 60 lines an hour to the history of tickets, all together: replies, closing and reopening. After that: 429 `too_many_messages`.
- `POST /api/tickets/:id/messages { body, note?: boolean, waiting?: boolean, attachmentIds? }`. `note`: only staff sees it. `waiting`: staff asks the reporter something, status becomes `waiting`. A reply of the reporter on a waiting ticket sets it back to `busy` (or `new` without an assignee). A reply on a closed ticket leaves it closed: people say thank you. `waiting` also works on a ticket that nobody has. `note` and `waiting` together: 400. The same message again within 10 minutes (same person, kind, text and pictures) changes nothing. "The same pictures" are the same `attachmentIds`, so the same text with a new picture is a new message. Without pictures it has to be the last thing that was said, and the status has to stay as it is. Closing by somebody else counts as something that was said, your own closing does not. A note in between does not count for a reply either, or the reporter could tell that there is one.
- `POST /api/tickets/:id/take`: 409 `already_taken` when someone else has it; when you have it already, nothing changes. `POST .../release`: the assignee gives it back, status `new`.
- `PUT /api/tickets/:id/assignee { userId: number | null }` (lead): 400 `not_staff`. null gives it back, yourself is the same as `take`. Who gets a ticket is no longer a helper.
- `POST /api/tickets/:id/helpers { userId, body? }` (`body` becomes a note), `DELETE /api/tickets/:id/helpers/:userId`. 400 `not_staff`, 409 `already_on_it`. The same question again within 10 minutes (same person, colleague and text) changes nothing and is no 409. Everybody with `can.help` may also take someone off, themselves included.
- `PATCH /api/tickets/:id { status?: "busy" | "waiting", categoryId?, softwareId?: number | null, urgent? }`. `status` needs an assignee (409 `no_assignee`). `softwareId` is for who has `can.category`. It writes no event and sends no mail, and 400 `software_unknown` is as with a new report, unless the ticket is about that already.
- `POST /api/tickets/:id/close { body?, attachmentIds? }` (`body` becomes a reply, before the event). `POST .../reopen { body, attachmentIds? }` (`body` becomes a reply, after the event): back to `busy`, or `new` without an assignee. 409 `ticket_open` when it is not closed. Who has no role any more is then off the ticket. The pictures belong to that reply, so without a `body` they are a 400. When that reply is in already (the same message again, see above) no second one is made. The same again within 10 minutes (same person, text and pictures) changes nothing and is no 409. When somebody opened (or closed) the ticket since, it closes (or opens) once more.
- A closed ticket has to be reopened first for anything but a reply or a note, so also for a question (`waiting`): 409 `ticket_closed`.
- `DELETE /api/tickets/:id` (admin) -> `{ ok: true }`: with all messages and screenshots, for good.

## Team
- `GET /api/team` (staff) -> `{ people: { id, name, roles: Role[], reachable: boolean, categoryIds: number[], assigned: number, helping: number }[], me: { mailNew: boolean }, mailEnabled: boolean }`. Counts are open tickets.
- `reachable` is whether there is an address to mail to (see [Mail](#mail)), also when outgoing mail is off. Do not offer anybody without one when somebody else assigns a ticket, asks for help or picks who knows about a category: nobody would tell them. The `admin` of the installation starts like that. They can take a ticket themselves, also one that a colleague has, and the server does not refuse them. In `people` they are only there for themselves, or when they have something: a category, a ticket or one they help with.
- `categoryIds` has no archived categories. `mailNew` is on until someone turns it off. `mailEnabled` is whether outgoing mail is on at all: the page must not promise mail while nobody sends it.
- `PUT /api/team/me { categoryIds?, mailNew? }` (staff) -> the same as the GET: what you are good at, and whether you get mail about new reports. 400 `category_unknown` (also archived).
- When someone loses all roles or is deleted, their open tickets become free again and they leave all categories. What they published in the [handbook](#handbook) stays. Drafts wait until they have a role again; when the account is deleted, the drafts go too.

## Mail
Only when outgoing mail is turned on. In the language of the reader, with a link when the public address is set up (Microsoft sign-in). Nobody gets mail about what they did themselves.

| When | To |
|---|---|
| New report | Its `goesTo`, those with `mailNew` on |
| A mail became a report | The reporter: the number, and what did not come along. It answers that mail |
| Given back or made free, also when Rond does it because someone lost their role | As with a new report, but chosen as if who had it and who gives it back are not there: the others in the category, else all other fixers, else the other administrators. And its helpers, who have to know that nobody has it any more |
| Somebody else gave your ticket to a colleague, took it over or made it free | Who had it |
| Moved to another category while nobody works on it (no assignee, no helpers) | Who gets the new category, those with `mailNew` on, except who already hears about it through the old one. As with a new report, it is chosen as if the person who reported it is not there. Unless they move it themselves: who moves it to a category of their own wants to do it, and then nobody else hears about it |
| Assigned to you by someone else, asked for help | That person |
| Taken or assigned for the first time, reply, question, closed | The reporter |
| Reply of the reporter, reopened | Assignee and helpers. No assignee: also who can take it, as with a new report, chosen as if whoever replies or reopens is not there, and then the mail says that it is free, unless it is done. A reply also goes to who can have asked for it |
| Closed by the reporter or by a colleague | Assignee and helpers: there is nothing left to do, with the last reply when there is one. Who reported it gets the mail for the reporter instead |
| Note | Assignee and helpers, and who can have asked for it |
| Put on a project, or given a subtask, by somebody else | That person, five minutes later: see [Mail about a project](#mail-about-a-project) |
| An idea or a plan is approved or declined by somebody else | Who sent it in, five minutes later: see [Mail about an idea or a plan](#mail-about-an-idea-or-a-plan) |

"Who can have asked for it" is every colleague who wrote something there since the writer last answered, also when they do not work on it:
- What the writer says in a row, until a colleague writes something, is one answer. What staff says to the reporter is no answer to a colleague, who does not hear that. Nor are the words that come with asking for help.
- Whoever had the ticket or helped, and is done with it, can only be asked something back. They hear one more message of whoever has the ticket now, or of everybody while nobody has it. This ends when they write something again.
- When a ticket is opened again, this starts from the beginning.
- Only what the writer can read counts: a reporter without a role does not answer a note. What the reporter said in a reply does not count for a note.
- The words that come with closing, opening again or asking for help do not go to them.

Assignees and helpers without a role do not count: a closed ticket can still have them. One change gives nobody more than one mail. When staff reopens a ticket, the reporter gets the text as a reply, unless that reply was in already. Mail goes to the address of the account, or else to the user name when that is an address.

Every mail has a plain text and an HTML version (`apps/rond/server/mail/layout.ts`), and the headers `Auto-Submitted: auto-generated` (`auto-replied` when it answers a mail) and `X-Auto-Response-Suppress: OOF, AutoReply` against holiday replies. Microsoft 365 takes out the first one when Rond sends through it. The second one is not `All`, because then Exchange does not report either that a mail did not arrive. A mail has no pictures or files: when they belong to what it shows, it says how many there are in Rond. Of a text it shows at most 5000 characters. When the ticket is about software, the mail to who can take it, gets it or is asked for help begins with `Software: <name>`. The link is `<public address>/tickets/<id>`, with the public address from the settings and never from the request. The subject is `[#12] Title`.

While Rond reads the [mailbox](#mailbox), a mail begins with a line that says "type your answer above this line" and who will read it. At the end it says from which address this person can answer: from another one, Rond does not know who it is. The mail that a report is done does not ask for an answer. Otherwise it says that answers belong in Rond, because nobody reads them. Which of the two is decided when it goes out.

| To | About | Who reads the answer |
|---|---|---|
| The reporter | everything | It is a reply: whoever works on it |
| A colleague | what the reporter says: a new report, a reply, opened again or closed by the reporter | It is a reply: the reporter. The mail also says that with somebody else in To or Cc it is a note |
| A colleague | everything else | It is a note: colleagues only |

Nobody takes a ticket by answering. So a mail that asks who can take one says that this is done in Rond.

Mail waits in the database until the mail server takes it: tried again after 1, 5, 15 and 60 minutes and 6, 12, 24 and 24 hours, then dropped with a warning in the log. That is almost three days. When somebody saves the settings for mail or for the Microsoft sign-in, or when a test mail arrives, everything that waits is tried again at once and starts from the beginning. An address that the mail server refuses for good is dropped at once, also with a warning. A refusal about the sender or about Rond itself is not about the address, so then it is tried again. Through Microsoft 365, only `ErrorInvalidRecipients` counts as such a refusal. A secret that has expired, a permission that is not there yet and an answer that Rond does not know count as no contact. After two mails in a row without contact with the mail server, all others wait a minute; that does not count as an attempt. The first mail that goes out after such an outage takes along everything that waits, although the next attempt can be hours away. When Rond has just started it does not know any more why mail waits, so then the same happens once.

- A mail that is no longer so by the time it can go is not sent: that something is new, moved or free when somebody has it or it is done, that you have it when it went on to a colleague, that you are asked for help when you are not a helper any more, and that somebody is working on it when it is done.
- About one ticket, a person gets the oldest mail first.
- An attempt is written down before it is made. When that is not possible, on a full disk, nothing is sent. So the same mail never goes out again and again.
- One mail gets at most 5 minutes, because some mail servers check a mail before they say that they have it. The test button and alerts get 30 seconds.
- All attempts have the same `Message-ID` and the same `Date` (the moment it happened). Exchange and other mail systems recognise a second copy by those.
- Saved settings count from the next mail on. When outgoing mail is turned off, everything that waits is dropped, with a warning in the log. The page says so before somebody saves that.
- Mail whose turn was more than 3 days ago is dropped: it comes from an old backup, or Rond was off for days.
- `GET /api/settings/mail/waiting` (admin) -> `{ waiting: number, error: string | null }`, for the warning on the start page. `waiting` is 0 until one mail was tried twice, so a hiccup does not show. From then on it is everything that waits. `error` is why it went wrong the last time, with the same codes as a [test mail](#mail-backup-updates-admin-only), only `mail_timeout` comes after 5 minutes here. It is null when `waiting` is 0, and after a restart until the next attempt. Except when the mail server was away for so long that mails were given up: then it stays until a mail goes out, or until a repair as above. An address that is refused for good is not in it: that mail does not wait.

## Mailbox
People can also mail. Rond reads the mailbox that it sends from, so only with `via: "microsoft"`, and only after an administrator turned it on. It only reads: nothing changes in the mailbox, and a mail stays unread. It looks in the Inbox, so not at junk mail, and it does not see what Microsoft holds back.

What becomes of a mail? The first line that fits. The "own domains" are the `allowedDomains` of the Microsoft sign-in. Without one everybody is a stranger, so then Rond does not look, and says why (`mailbox_needs_domain`).

| | The mail | What Rond does |
|---|---|---|
| 1 | Its sender has an address outside the own domains, and is not Exchange itself | Pile `other`, `outside`. The mail itself is not even fetched |
| 2 | Rond sent it | Nothing |
| 3 | It says that a mail of Rond did not arrive | Who that was for gets `mailRefused`. Nobody knows who that is: pile `check`, `bounce` |
| 4 | The same one again, and the first became a ticket or an answer | Nothing |
| 5 | A program made it: an out-of-office message, a newsletter, a meeting, a mail that a rule passed on | Pile `other`, `automatic` |
| 6 | Exchange says that it came from outside | Pile `other`, `outside` |
| 7 | Exchange does not say for sure that this colleague sent it | Pile `check`, `unsure` |
| 8 | It is not addressed to the mailbox (To or Cc) | Pile `check`, `notForUs` |
| 9 | Rond does not know the sender and cannot make the account | Pile `check`, `unknown` |
| 10 | It answers a mail of Rond, or one that became a ticket | A reply or a note in that ticket, or pile `check` (below) |
| 11 | All others | A new ticket |

- "The first" in 4 is the first mail with that `Message-ID`, also for an answer to it: a sender can use the ID of somebody else's mail again.
- What Exchange says is in the lines that Exchange Online itself puts on a mail, `X-MS-Exchange-Organization-AuthAs` above all. It takes such lines off mail from outside. Results of SPF, DKIM and DMARC say nothing here: mail between colleagues has none.
- Nobody outside the organisation ever gets a mail, whatever they send. Nobody is added from To or Cc, and a mail holds no commands.
- **The sender** is the one Microsoft account that has the address as user name or as `email`. Local accounts do not count: anybody can put any address in there. Nobody has it: then Rond makes the account for a new ticket, without a role and in the language that most people have. It only does that when everybody who has signed in with Microsoft has the same user name and address. If not, this person would get a second account at the first sign-in.
- **A new ticket** goes in the category that was picked for mail. The title is the subject without `RE:`, `FW:` and the like. Shorter than 3 characters: the first line of the text, or else "Mail from ...". Longer than 120: cut, with all of the subject on top of the text.
- **Which ticket an answer is for** follows from the mails that it answers (`In-Reply-To`, `References`), or else from `[#12]` in the subject together with the title of ticket 12. When these say different things, or the ticket is gone: `whichReport`. An old mail that is answered with another subject becomes a new ticket. The sender must be allowed to see the ticket: if not, `notInReport`. Somebody without an account never is, also not when the account of the reporter was deleted. Rond keeps which mail it sent to whom, also while reading is off. So an answer to a mail from before that moment finds its ticket too.
- **Who reads an answer:** what the reporter mails is a reply. For a colleague it is what the mail right above their words said (see [Mail](#mail)). When that is not a mail of Rond, because colleagues were writing to each other, or when somebody else is in To or Cc: a note. Is that somebody else the reporter, then it is a reply, and the reporter gets no mail about it, because that would be the second one. Somebody without a role who answers a mail that was for colleagues only: `forwardedNote`.
- An answer does the same as `POST /api/tickets/:id/messages`, so a closed ticket stays closed.
- **The text** is plain text, at most 20,000 characters. Of an answer only the own words of the sender are in it: those on top, those right above the line of Rond, and those below it or between the quoted lines when these begin with a `>`. When they answer somebody else, with a mail of Rond further down, the mails in between stay out and `cut` says so. A mail that they put in themselves comes along as long as the line of Rond is below it. Without that line it stays out in the same way. Rond cannot always see what is new. When the answer has nothing on top, or only a greeting, a signature or "see below", it waits: `empty`. Without words the text is "(only a picture)", "(only a file)" or, of a new ticket, "(only a subject)", in the language of the sender. A new mail with nothing in it at all, or an encrypted one: `empty` as well. An administrator who takes that in gets "(an empty mail)". An address that Microsoft Defender rewrote becomes the real one again.
- **Files**: at most 20 and 35 MB for one mail. Pictures are those of [Screenshots](#screenshots), with the same limits. Small ones (a side under 32 pixels, or less than 20,000 pixels in all) are taken for a part of a signature, and stay out, unless there is nothing else in the mail. A JPEG loses its location, and which phone or camera took it. A PNG, WebP, HEIC or video stays as it came, so whoever may see the ticket can find in it where it was made. Of other files, these come along as a `MailFile`: `pdf docx xlsx pptx odt ods odp doc xls txt csv log rtf zip mp3 wav m4a flac ogg mp4 mov heic`. What stays out is in `leftOut`, and in the mail to the reporter. It is still in the mailbox. Of a mail with more than 300 files Rond does not look at the rest.
- The limits of the web count: 20 reports an hour, and 60 messages for somebody without a role. The rest waits: `tooMany`.
- When a mail cannot be read, Rond tries again after 1, 5 and 15 minutes. After that it is `unreadable`, or the ticket comes without the file that did not work. The other mails do not wait for it.
- Rond remembers every mail that it saw for good, so a deleted ticket does not come back. Of a mail in one of the piles, the sender, subject and text go 30 days after Rond first saw it, and then it is off the list. Of a mail that became a ticket or an answer it keeps the address of the sender, until the account with that address is gone.

**When reading turns itself off.** After every restore of a backup: a second copy of Rond that reads along would give everybody two tickets. When Rond sends from another mailbox, or no longer through Microsoft 365. And when it turns out that the app can read other mailboxes too: then the recipients of alerts get a mail, because nobody did something. An administrator turns it on again. After a restore it goes on where the backup was, so tickets that came by mail since then come in once more, under new numbers. In all other cases it begins with mail from the moment that it is turned on. What came in before that, also while reading failed, never becomes a ticket. The page and the mail to the recipients of alerts say so. When the clock of Rond is ahead, that moment is by the clock of Microsoft, which also puts the time on a mail.

**When it does not work.** Rond tries again after 1, 2, 5, 10 and then every 15 minutes, or later when Microsoft asks for that (at most an hour). When Microsoft refuses (`mailbox_denied`), it tries once more after a minute and from then on every 35 minutes: Exchange remembers a refusal for as long as somebody keeps asking. So when somebody has Rond look in between, those 35 minutes begin again. After 15 minutes the state is `failing`. After an hour the recipients of alerts get a mail. When that cannot go out either, because Microsoft is gone for both, Rond tries it again at every look. When it works again after an hour or more, they get a mail that says how long it took. They also get a mail when something new waits in the pile `check`, at most once a day.

- `GET /api/settings/mailbox` -> `Mailbox`. `PATCH { categoryId?, own? }` -> the same. A field that is not sent stays as it is. `own` are whole addresses. When they change, Rond looks again at what waits as `notForUs`.
- `POST /api/settings/mailbox/on { categoryId?, own? }` -> `Mailbox`. Without a category, sent or saved: 400 `category_unknown`. Asks Microsoft whether it works, and whether other mailboxes stay closed. For that, Rond tries the one of the administrator who asks. Reading is on after this when all is right, or when Microsoft says "not yet" (`waiting`). In that case Rond asks about the other mailboxes as soon as it gets in, before it takes the first mail. Otherwise there is an error, and nothing has changed.
- `POST /api/settings/mailbox/off` -> `Mailbox`. When it is off already, `off` stays what it was. `POST /api/settings/mailbox/look` -> `Mailbox`: looks now, and answers when Microsoft has answered.
- `GET /api/settings/mailbox/mails` -> `{ check: MailInPile[], other: MailInPile[] }`, newest first: the last 100 of `check` and the last 50 of `other`. The numbers in `Mailbox` count them all.
- `POST /api/settings/mailbox/mails/:id/ticket { personId? }` -> `{ ticketId }`: makes a ticket of it, reported by this person. Without `personId` by the sender, with a new account when there is none yet: 400 `person_needed` when the sender is not in an own domain, when Rond cannot tell whose address it is, or when it is the program of Microsoft that says that a mail did not arrive. The reporter gets a mail about it. Was the sender not checked (`unsure`, `bounce`, `unreadable` and the pile `other`), or is the reporter somebody else, then that mail says that an administrator made the report, and it is not an answer to the mail.
- `POST /api/settings/mailbox/mails/:id/add { ticketId, personId? }` -> `{ ticketId, note }`: adds it to a ticket, as a reply when that person reported it, else as a note (`note: true`). Without `personId` it is the sender, as above. When the title of that ticket is not in the subject, the subject stands above the text. When Rond finds no new words in it, all of the mail goes in, as a note: there can be words in it that were only for colleagues. 404 `ticket_unknown`.
- `POST /api/settings/mailbox/mails/:id/again` -> `{ check, other }`: Rond looks at the mail once more.
- `POST /api/settings/mailbox/mails/done { ids }` -> `{ check, other }`: nothing needs to happen with these. What somebody else did with one meanwhile stays.
- For `ticket`, `add` and `again`: 409 `mail_done` when somebody else was first, 404 `not_found`. `ticket` and `add` do not count for the limits. They fetch what Rond does not have yet: 502 `mailbox_unreachable` when that fails. When the mail is not in the mailbox any more, the text that Rond has is used, without files. There is no text: 404 `mail_gone`.

```ts
type Mailbox = {
  address: string | null;       // the one that Rond sends from. null: not through Microsoft 365, or sending is off
  state: "off" | "waiting" | "ok" | "failing";   // waiting: Microsoft has not let Rond in since it was turned on
  // Why it is off. moved: Rond sends from another mailbox now. movedAway: not through Microsoft 365 any more, or not at all.
  // movedBack: from the same mailbox again, after something else in between.
  off: "never" | "byHand" | "restored" | "moved" | "movedAway" | "movedBack" | "tooWide" | null;
  error: string | null;         // a code from the table below. With "ok" as well: the last time went wrong, but not for long yet
  nextAt: string | null;        // when Rond looks again
  lastOkAt: string | null; failingSince: string | null;
  startAt: string | null;       // mail from before this moment stays where it is. More than 2 hours ago and still "waiting": that is too long
  inbox: number | null;         // how many mails were in the Inbox when it was turned on: is it the right mailbox?
  lastMail: { at: string; ticketId: number | null } | null;   // the last one of a colleague
  othersClosed: boolean | null; // the app cannot open the mailbox of who turned it on. null: Rond could not find out
  categoryId: number | null;    // for new tickets
  own: string[];                // other addresses of this mailbox, at most 20
  domains: string[];            // the own domains
  check: number; other: number; // how many mails are in the piles
  allUnsure: boolean;           // the last four mails, of different colleagues, all ended as `unsure`: that is not about them
  alerts: boolean;              // there is somebody who gets a mail when something is wrong
};
type MailInPile = {
  id: number;
  reason: "unsure" | "unknown" | "notForUs" | "whichReport" | "notInReport" | "forwardedNote" | "tooMany" | "empty" | "unreadable" | "bounce"
        | "outside" | "automatic";              // these two are in `other`
  sender: { address: string | null; name: string | null; person: Person | null };   // words of a stranger. person: who has this address
  subject: string; receivedAt: string;
  text: string | null;                          // the first 2000 characters. null in `other`, and when it could not be read
  ticket: { id: number; title: string } | null; // where it seems to belong
  detail: string | null;                        // with `unsure`: the header lines that made Rond doubt
};
```

| Code | What |
|---|---|
| `mailbox_needs_microsoft` | 409: Rond does not send through Microsoft 365, or sending is off |
| `mailbox_needs_domain` | 409: the Microsoft sign-in has no allowed domain, so Rond cannot tell who is a colleague |
| `mailbox_denied` | The app may not read this mailbox, or not yet. Never as an answer to `on`: that is `waiting` |
| `mailbox_missing` | 400: there is no mailbox with this address. It is a group or a list, or the account has none |
| `mailbox_too_wide` | 400: the app can read other mailboxes too. `message` is where that comes from: `entra` or `exchange` |
| `mailbox_unreachable` | 502: Microsoft does not answer, is too busy or has an error |
| `category_unknown` | 400: also archived |
| `mail_needs_app`, `mail_app_secret`, `mail_app_unknown`, `mail_app_failed` | As with sending |

Rond reads with the client secret of the Microsoft sign-in. So whoever has that secret, or a backup of Rond, can read this mailbox.

# Handbook

What the team knows, written by the team: articles under main categories. An article is an explanation or a how-to. It lives in `apps/rond`, just like the tickets.

Everything in this part and in [Links](#links) is for staff. Anybody else gets 403 `forbidden` and does not see it in the menu. Who may read an article is decided in one function on the server, `mayReadArticle(user, article)`. Today that is `isStaff(user)`. Every answer with something of an article in it asks that function: the lists, the search, an article, its versions and its pictures.

## Who may do what in the handbook

| | Staff | Admin |
|---|---|---|
| Read, search, write and change every article, put an earlier version back | yes | yes |
| Say that it worked, that it did not, or that it is right again | yes | yes |
| Put an article aside and take it back; add a title to "Still to be written" or remove it | yes | yes |
| Add and change a link | yes | yes |
| Delete an article or a link, destroy earlier versions, take back the answer of somebody else | | yes |
| Main categories | | yes |

- Nobody approves anything: an [earlier version](#earlier-versions) of an article can be put back. A link has no versions. It says who changed it last.
- A draft is only for who writes it. To everybody else it does not exist (404), also to an administrator.

## Types of the handbook
`Name` and `Person` are those of [Tickets](#types). `Person | null` is null when that account was deleted. `Doc` is the text of an article: see [The text of an article](#the-text-of-an-article).

```ts
type HandbookCategory = { id: number; name: Name };     // a main category. Not the same as a category of tickets
type Kind = "explanation" | "howto";                    // Uitleg, How-to

/** An article in a list. */
type ArticleRow = {
  id: number; title: string; kind: Kind; categoryId: number;
  steps: number;                // how many steps a how-to has. 0 for an explanation
  lookedAt: string;             // when somebody last said whether it is right, or repaired it. Nobody yet: when it was first published
  problem: { by: Person | null } | null;   // who said that something is wrong, until somebody says that it is right again. More of them: the first
  archived: boolean;            // put aside
};
/** A title that somebody missed. It has the number that the article will have. */
type ToWrite = { id: number; title: string; by: Person | null; at: string };

type Version = { id: number; by: Person | null; at: string };
/** What somebody writes. */
type Written = { kind: Kind; title: string; alsoCalled: string; doc: Doc };   // alsoCalled: other words that people look for, with commas. Can be ""

type Article = ArticleRow & Written & {
  version: Version;             // the newest one: what everybody sees
  checked: { id: number; by: Person | null; at: string } | null;              // the last "It worked" or "Still right"
  problems: { id: number; by: Person | null; at: string; text: string }[];    // what stands on top, oldest first
  links: Link[];                // the links that say this article belongs to them, or whose address stands in the text
  related: ArticleRow[];        // articles that this one has a link to, or that have a link to this one
  writing: Person[];            // others who are changing it: their draft was saved in the last hour
  draftId: number | null;       // your own draft of it
};

type Draft = Written & {
  id: number;
  articleId: number | null;     // of an article, or of a title that is still to write. null: a new article
  categoryId: number | null;    // null: nothing picked. An article that is there already stays where it is
  baseVersionId: number | null; // the version you started from. null: there was none, or it was destroyed
  savedAt: string;
};
```

## Reading
- `GET /api/handbook` -> `{ categories: HandbookCategory[], articles: ArticleRow[], toWrite: ToWrite[], drafts: { id, articleId: number | null, title: string }[] }`. All articles, also those that were put aside. Categories in their order, `toWrite` and your own drafts newest first. The page puts the articles in order: explanations first, then how-tos, both by the alphabet. It also decides what is in "Have a look": not put aside, and `lookedAt` is more than twelve months ago.
- `GET /api/handbook/search?q=` -> `{ articles: (ArticleRow & { found?: { in: "alsoCalled" | "text", line: string } })[], links: Link[], loose: boolean }`. The best ones first, at most 100 together. What was put aside comes last. `found` says where the word stands when it is not in the title, with that line. `q` has at most 200 characters; an empty one finds nothing.
  - Every word has to be somewhere: in the title, the other names, the text or an address that the text has a link to. Of a link in the name, the other names, what it is for or the address. A part of a word counts. Capitals, accents, hyphens and apostrophes do not.
  - The title goes before the other names, those before the text. A whole word goes before a part of one.
  - Nothing found: then come the articles and links whose name looks like it, with `loose: true`. The page says "Did you mean". Otherwise people think that this is about what they typed.
- `GET /api/handbook/articles/:id` -> `Article`. When it is still to write: `ToWrite & { writing: Person[], draftId: number | null }`, so without `version`. A link to such an article works before it is there. 404 `not_found` when it was deleted.

## Writing
Somebody writes in a draft on the server. Nobody else sees it until it is published, and it waits as long as needed: after signing in again, or on another device.

- `POST /api/handbook/drafts { articleId, baseVersionId, categoryId, kind, title, alsoCalled, doc }` -> 201 `Draft`. The page sends it at the first change, not when somebody opens the page: that would leave empty drafts. You have one draft for an article. When there is one already, the answer is 200 with that one, and nothing is changed in it. Also 200: exactly the same new article again within 10 minutes, because an answer can get lost on its way back. 404 when the article is gone.
- `GET /api/handbook/drafts/:id` -> `Draft`.
- `PUT /api/handbook/drafts/:id { savedAt, baseVersionId?, categoryId?, kind?, title?, alsoCalled?, doc? }` -> `{ savedAt }`. What is not sent stays as it is. The `savedAt` that you send is the one you got last. When it is not the newest any more, you went on writing somewhere else: 409 `draft_changed`, and nothing is saved.
- `DELETE /api/handbook/drafts/:id` -> `{ ok: true }`.
- `POST /api/handbook/drafts/:id/publish { savedAt }` -> `Article`. What everybody sees after this is the draft as the server has it, so save first. An old `savedAt`: 409 `draft_changed`, as with saving. The draft is gone after it.
  - Somebody else published meanwhile: 409 `article_changed`. Your draft stays. The page shows what the other one changed and asks what to do. To put yours on top of theirs, save the newest version as `baseVersionId` and publish again. Theirs stays among the earlier versions.
  - The same call again gives the same answer and no second version. Only when nothing was changed it is 404.
  - The same as the version that is there: no new version. Only another category: that is changed, without a new version.
  - A new article whose title is on the list "Still to be written" gets that place, so the links to it work.
  - The server takes out what somebody left empty: lines, items, boxes, and a heading with only empty lines under it.
  - Publishing does not say that it is right: `checked` and `problems` stay as they were.
- A draft may have an empty title, no category and an empty text. Publishing needs a title and a text: 400 `article_title_required`, `article_empty`. A new article needs a category too: 400 `category_unknown`.
- A category or a version that is gone meanwhile counts as null in a draft. It is no reason to refuse what somebody typed. When the article itself is deleted, the draft becomes one for a new article.
- `POST /api/handbook/to-write { title }` -> `{ id }`: 201, or 200 when there is an article or a title with this name already. Then it is the number of that one. An empty title: 400 `article_title_required`.
- `PATCH /api/handbook/articles/:id { archived: boolean }` -> `Article`. Put aside is not gone: it can still be read and found, and changed.
- `DELETE /api/handbook/articles/:id` -> `{ ok: true }` (admin). With all versions and answers.
- `DELETE /api/handbook/to-write/:id` -> `{ ok: true }`: takes a title off the list. 409 `article_linked` when an article has a link to it. 404 when it is off the list already, also because a colleague wrote it. So nobody deletes an article by accident with a list from before.
- A title that is still to write can be read and written with the number of its article. Everything else of an article answers 404 for it.

## Is it right?
- `POST /api/handbook/articles/:id/checks { problem?: string }` -> `Article`. Without `problem`: "It worked" of a how-to, "Still right" of an explanation. With one (1 to 300 characters, one line): what goes wrong. It stands on top of the article for everybody. The same answer of the same person again within 10 minutes changes nothing.
- `PATCH /api/handbook/checks/:id { repaired: boolean }` -> `Article`. For a `problem`: "It is right again", or undo that. Only this takes it off the article. "It worked" does not: somebody can get through a how-to thanks to the line that stands on top of it. For one without a `problem`: 404.
- `DELETE /api/handbook/checks/:id` -> `Article`: take back your own answer. An administrator can take back every answer, for when there is a password in it. Others get 403.
- Nobody gets a mail about this.

## Earlier versions
Every version stays, whole.

- `GET /api/handbook/articles/:id/versions` -> `Version[]`, newest first.
- `GET /api/handbook/versions/:id` -> `Version & Written`.
- `POST /api/handbook/versions/:id/putback { baseVersionId }` -> `Article`. It makes a new version with what stood in this one, in your name. `baseVersionId` is the newest that you saw: 409 `article_changed` when there is a newer one.
- `DELETE /api/handbook/versions/:id/earlier` -> `{ ok: true }` (admin): destroys all versions of the article from before this one, with the pictures that nothing else uses. For when a password stands in them. First publish a version without it, then destroy what came before that one. A password that somebody typed last month is in every version since, so there is no way to destroy only one. It is still in the backups from before, and it can be in a draft of a colleague. So the page says: change that password too.

## The text of an article
An article is kept as JSON in a shape of our own. The server only takes what is in this list, and refuses the rest. There is no HTML in it, and none is made of it on the server.

```ts
type Doc = { type: "doc"; v: 1; content: Block[] };
type Block =
  | { type: "paragraph"; content?: Inline[] }
  | { type: "heading"; content?: Inline[] }                                    // one kind of heading
  | { type: "bulletList"; content: { type: "listItem"; content: Block[] }[] }
  | { type: "orderedList"; content: { type: "listItem"; content: Block[] }[] } // the steps of a how-to
  | { type: "taskList"; content: { type: "taskItem"; content: Block[] }[] }    // to tick off while reading. That is not kept
  | { type: "codeBlock"; content?: { type: "text"; text: string }[] }          // a command, to copy
  | { type: "image"; attrs: { id: string; alt: string; width: number; height: number } }   // id of an Attachment
  | { type: "callout"; attrs: { kind: "careful" | "need" }; content: Block[] } // "Mind this", "What you need"
  | { type: "table"; content: { type: "tableRow"; content: { type: "tableCell" | "tableHeader"; content: Block[] }[] }[] };
type Inline = { type: "text"; text: string; marks?: Mark[] } | { type: "hardBreak" };
type Mark = { type: "bold" | "code" } | { type: "link"; attrs: { href: string } };
```

- Headings, boxes and tables stand at the top level only. An item of a list begins with a paragraph.
- A link goes to `http:`, `https:`, `mailto:` or `tel:`, or to a page of Rond itself: `/handbook/12`. An address with a password in it (`https://name:password@...`) is refused.
- Passwords do not belong in the handbook: all of staff can read it, and they stay in the earlier versions. The page warns when something in the text looks like one. The server does not look for them.
- Something that is not allowed: 400 `validation_failed`. `path` is the place, like `["doc", "content", "3"]`, so the page can go there. `message` is `too_long`, `too_deep`, `table_too_large`, `link_not_allowed` or `attachment_unknown`. Another word there means that somebody sent what the editor never makes.

**Pictures** are those of [Screenshots](#screenshots). In an article may be: your own upload that is not in a ticket, a picture that is in an article you may read, and one that is in your own draft already. Anything else is `attachment_unknown`. So a picture of a ticket never gets in by copying: the reporter did not send it for that.

- A picture belongs to every version and every draft that has it. When the last one of those is gone, the picture goes too.
- A draft holds on to every picture that was in it, until it is published or thrown away. So "undo" brings a picture back.

## Main categories
- `POST /api/settings/handbook/categories { names: { en?, nl? }[] }` (1 to 20: all of them, or none when one is wrong), `PUT /api/settings/handbook/categories/:id { name }`, `DELETE /api/settings/handbook/categories/:id`, `PUT /api/settings/handbook/categories/order { ids: number[] }` (all ids, once each). All for administrators, and all answer `{ categories: HandbookCategory[] }`. To read them there is `GET /api/handbook`.
- 400 `category_name_required`, 409 `main_category_name_taken`, 404 `not_found`. 409 `main_category_in_use`: there is an article or a link in it, maybe one that was put aside. Move those first. There is no putting aside for a category: an empty one can simply go.
- A new installation has none: another team has other categories. Until there is one, the pages of the handbook and the links only say that. An administrator can make them there. The page suggests six, and one click takes them over: Broadcast and streaming, Studio, Network and servers, Website and app, Accounts and office, Building.

## Limits of the handbook

| What | At most |
|---|---|
| Title of an article, or one that is still to write | 120 characters, one line |
| Other names | 200 characters, one line |
| Name of a main category | 60 characters |
| Text of an article | 200,000 characters, 20,000 parts, 24 deep |
| Table | 20 columns, 200 rows |
| Description of a picture | 300 characters |
| Address in a link | 2,000 characters |
| Body of a draft | 1 MB (413) |

# Links

Everything that people open in the browser, by main category. Also what only works in the studio.

```ts
type Link = {
  id: number; categoryId: number;
  name: string; url: string;
  purpose: string;                              // what it is for, in one line. Can be ""
  alsoCalled: string;                           // other words that people look for. Can be ""
  onlyHere: boolean;                            // only works on the network of the studio
  articleId: number | null;                     // the article that belongs to it
  changed: { by: Person | null; at: string } | null;   // who changed it last. null: nobody since it was added
};
```

- `GET /api/links` -> `{ categories: HandbookCategory[], links: Link[] }`. The page puts the links in the order of the alphabet. It also searches in them by itself, in the same way as the server.
- `POST /api/links { categoryId, name, url, purpose?, alsoCalled?, onlyHere?, articleId? }`, `PUT /api/links/:id` with the same fields (what is not sent stays as it is), `DELETE /api/links/:id` (admin). All answer the same as the GET. `POST` answers 201; when there is a link with this name and address already it is 200 and there is no second one.
- `url` begins with `http://` or `https://` and has no password in it: 400 `address_invalid`. Inside a studio many things have no https. The page puts `https://` in front when somebody leaves it out.
- 400 `category_unknown`, 400 `article_unknown` (also one that is still to write), 404 `not_found`.
- For two weeks the page shows who changed a link: another address sends all colleagues somewhere else.
- `name` has 1 to 80 characters, `purpose` and `alsoCalled` at most 200, all on one line. An address has at most 2,000.
- When an article is deleted, its links stay with `articleId: null`.
- Rond does not look whether a link works.

# Projects

What the team works on, in the order in which it goes. Everybody can follow, vote and say something. The types are in `apps/rond/shared/projects/contract.ts`, and next to it the rules that the server and the browser share: a place on the board (`places.ts`), days (`days.ts`) and moving a plan (`plan.ts`).

## Who may do what with a project
Who may not see a project gets the answer of a number that does not exist: 404 `not_found`, whatever is sent along. Who may see it and not do this: 403 `forbidden`. The server looks at that first, and reads what was sent only then.

| | No role | Staff | Staff who is on it, or did a subtask | Lead | Administrator |
|---|---|---|---|---|---|
| Read a visible project, vote, comment | x | x | x | x | x |
| Read a hidden project | | x | x | x | x |
| Tick a subtask off, take one that nobody has | | x | x | x | x |
| Step out | | | x | x | x |
| Add, change, order and delete subtasks, put a ticket in | | | x | x | x |
| Give a subtask to somebody else | | | | x | x |
| Make, change, order, plan, hide, finish and bring back a project, put people on it | | | | x | x |
| Delete your own comment | x | x | x | x | x |
| Delete the comment of somebody else, delete a project | | | | | x |

"On it" is whom a lead put there, and who still has a subtask to do, also through a ticket. `can` in every project says what this person can do now. `can.lead` stays true for a finished project, because a lead can bring it back.

Somebody without a role never gets, in any answer: a hidden project, a comment that was made while the project was hidden, a number that counts one of those, the fields `ticket` and `staffOnly`. No answer has a number for a place on the board: a gap would tell that something is there. A gap in the ids tells that as well, and is accepted: no name or content gets out by it.

## Types of the projects

```ts
type Column = "now" | "next" | "later";
type Days = { start: string | null; end: string | null };   // the first and the last day, "2026-12-28". Both or neither
type Subtask = Days & {
  id: number; name: string; kind: "task" | "bug" | "feature";
  done: boolean; person: Person | null;
  ticket?: { id: number; status: Status };       // only for staff. `person` and `done` come from this ticket
};
type Comment = {
  id: number; author: Person | null; at: string; body: string;
  staffOnly?: true;                              // only for staff: nobody else ever gets this comment
};
type ProjectRow = Days & {
  id: number; name: string; about: string;       // about can be ""
  column: Column; hidden: boolean;
  doneAt: string | null;                         // null: it is on the board
  people: Person[];                              // whom a lead put on it. The page adds who still has a subtask to do
  votes: number; voted: boolean;                 // nobody gets to see who voted, and the log does not tell
  news: boolean;
  comments: number;                              // how many you may read
  subtasks: Subtask[];                           // in their order
  can: { vote, tick, change, lead, leave, erase: boolean };
  from: { id: number; kind: "idea" | "plan"; author: Person | null } | null;   // what it was before it was approved
};
type Project = Omit<ProjectRow, "comments"> & { comments: Comment[] };   // oldest first
```

## Reading projects
- `GET /api/projects` -> `{ projects: ProjectRow[] }`: what is open, in the order of the board.
- `GET /api/projects/done` -> `{ projects: ProjectRow[] }`: what is finished, the last one first. Without a role the last five that you may see.
- `GET /api/projects/counts` -> `{ news: number }`: how many projects in these two lists have `news`.
- `GET /api/projects/:id` -> `Project`, and it counts as seen. Nothing else does that: whoever ticks something off on the board did not read the comments.

`news` is a comment of somebody else since you last opened the project, when you are on it or wrote in it. For staff also: somebody else put you on it since then. For a lead also a comment in a project that nobody is on.

## Changing a project
Every change answers with the `Project`, unless something else stands there. Fields that are not in this list are refused (400 `validation_failed`). What is sent is how it has to be, so the same call twice is the same as once.

- `POST /api/projects { name, column, hidden }` -> 201, at the bottom of the column. The same three again by the same person within 10 minutes, while it is open: 200 with the one that is there. One that an idea or a plan became does not count for that. 409 `too_many_projects`.
- `PATCH /api/projects/:id { name?, about?, hidden?, join?: number[], leave?: number[] }`. Send only what was changed, also of the people: who came and who went. `join` takes staff only (400 `not_staff`). Who goes off it loses the open subtasks in it, except those with a ticket.
- `PUT /api/projects/:id/place { column, after: number | null }` -> `{ projects }` as the first list. Right after the project `after`, or on top with null. When `after` is not in that column any more, it comes at the end. The server does this with the order that it has, so what another lead has just moved stays. The project itself is gone or finished: no error, just the list.
- `PUT /api/projects/:id/days { start, end, along? }`, both null: without a date. With `along: true` the subtasks that are not done move by as many days as the start of the project does, seen from what the server has. 400 `days_invalid`: a day that does not exist or is not in 2000 to 2099, only one of both, or the last before the first. Also when a subtask would get such a day. Then nothing changes.
- `PUT /api/projects/:id/done { done, body?, staffOnly? }`. `body` becomes a comment, also when it was finished already. `done: false` brings it back, at the bottom of its column.
- `DELETE /api/projects/:id` -> `{ ok: true }`. For good. Its tickets stay.
- `PUT /api/projects/:id/vote { on: boolean }`.
- `POST /api/projects/:id/leave`: off it, and your open subtasks are free, except those with a ticket. What you did keeps your name. For staff who are not on it nothing happens.

A finished project refuses everything with 409 `project_done`, except comments, `done` and deleting.

## Comments on a project
- `POST /api/projects/:id/comments { body, staffOnly?: boolean }`. While the project is hidden, the server makes it a comment for staff only, and it stays that for good, also when the project is shown later. The page sends `staffOnly: true` when it said that only staff would read it: the project can have been shown while somebody was typing.
- The same words by the same person in the same project within 10 minutes are one comment, as long as nobody said something in between. Words for staff only do not count for words that everybody reads.
- `DELETE /api/projects/:id/comments/:cid`. One that is gone already, or that you may not know of, changes nothing and is no error.
- 429 `too_many_messages` after 60 in an hour, for who has no role. Those on [ideas and plans](#ideas-and-plans) count too.

## Subtasks
- `POST /api/projects/:id/subtasks { name, kind?, ticketId? }`, at the bottom. The same name and kind again by the same person within 10 minutes, while it is open: there is no second one. 409 `too_many_subtasks`.
- With `ticketId`, `kind` is `bug`; that can be changed later. The title of the ticket never goes along: everybody can read the name of a subtask, and the reporter did not write it for that. 404 `ticket_unknown`, 409 `ticket_closed`. 409 `ticket_in_project` when it stands in a project already, with the name of that project as `message`. In this project under this name: then it came in before, and nothing changes.
- `PATCH /api/projects/:id/subtasks/:sid { name?, kind?, personId?, start?, end? }`. `personId`: a lead can give it to anybody of the staff (400 `not_staff`), others only to themselves or to nobody (403). Who has it already is fine for everybody. Of the days you can send one, the other one stays: together they have to be right (400 `days_invalid`).
- `PUT /api/projects/:id/subtasks/:sid/done { done }`.
- `POST /api/projects/:id/subtasks/:sid/take`. 409 `subtask_taken` when somebody else has it, or when it is done without a name.
- `PUT /api/projects/:id/subtasks/:sid/place { after: number | null }`, as with a project.
- `DELETE /api/projects/:id/subtasks/:sid`. Gone already is no error. Its ticket stays.
- With a ticket behind it, `personId`, `done` and `take` answer 409 `subtask_has_ticket`: that is done in the ticket, because the reporter hears about it. When the ticket is deleted, the subtask keeps who had it and whether it was done.
- 404 `not_found` when the subtask is not in this project any more.

Whoever loses the last role goes off all projects, and their open subtasks are free. What they did keeps the name.

## Mail about a project
One kind, to who was put on a project or got a subtask from somebody else. It goes five minutes after the first of it, and tells everything since then: ten subtasks are one mail. The text is made when it goes. When nothing is left to tell, there is no mail: it was taken back or done, the person is off it or lost their role, or the project is finished or deleted. Never about a subtask with a ticket, a comment or a vote.

- When the project is hidden at the moment that it goes, no name of the project or a subtask is in it, also not in the subject. Every mail stays in the sent items of the shared mailbox.
- The link is `<public address>/projects?open=<id>`. There is no number in the subject.
- It always says that answers belong in Rond. While Rond reads the mailbox, an answer waits for an administrator (`whichReport`). It never becomes a comment or a ticket by itself.
- For the rest it goes as all [mail](#mail).

## Limits of the projects

| What | At most |
|---|---|
| Name of a project or a subtask | 90 characters, one line |
| What a project is about | 500 characters |
| Comment | 5,000 characters |
| Open projects | 200 |
| Subtasks in a project | 200 |

# Software

What the team looks after. Everybody sees the list, can report a bug and can send in an idea about it. The types of this part and the next are in `apps/rond/shared/software/contract.ts`.

```ts
type Software = {
  id: number; name: string; about: string;      // about: one line, can be ""
  icon: Icon;                                   // one of ICONS in contract.ts
  url: string;                                  // or ""
  archived: boolean;                            // not in use any more. Only staff gets those
  categoryId: number | null;                    // where a bug goes. null: whoever reports it picks one
  goesTo: Person[];                             // who gets a bug, from that category
  bugs: number;                                 // open tickets about it
  ideas: number;                                // open ideas about it, without plans
};
type SoftwareName = Pick<Software, "id" | "name" | "icon">;
```

- A bug is an ordinary [ticket](#tickets) with a `softwareId`, as private as every ticket. Everybody sees only how many are open.
- `goesTo` is as in `GET /api/categories`: chosen as if you are not there. A category that is archived counts as none: `categoryId` is null and `goesTo` is empty, until it is open again.
- What is archived keeps its name in the tickets, ideas and plans about it, for everybody who sees those. Nothing new can be about it.

All calls answer `{ software: Software[] }`: by name, the archived ones after the others.
- `GET /api/software` (everybody).
- `POST /api/software { name, about, icon, url, categoryId: number | null }` (staff) -> 201. All fields have to be there.
- `PATCH /api/software/:id` (staff) with any of those and `archived`. What is not sent stays as it is.
- `DELETE /api/software/:id` (admin). Its tickets, ideas and plans stay, without it.
- 409 `software_name_taken`: archived ones count too, capitals make no difference. 400 `address_invalid`: `url` is not empty and not an `http://` or `https://` address, or has a password in it, as with [Links](#links). 400 `category_unknown` (also archived). 404 `not_found`.
- `name` has 2 to 60 characters, `about` at most 140, both on one line. An address has at most 500.

# Ideas and plans

One thing with two kinds, a "proposal". An idea is from anybody, and people say whether it is useful. A plan is from staff, mostly with a sketch, and people vote for what they want first. Votes are advice: a project lead decides. What is approved becomes a [project](#projects).

Everybody who signs in sees all of them, with the name of who sent them in. There are no hidden ones: what is not ready for everybody is a hidden project. Nobody ever sees who voted, also not an administrator: no answer has it, and the log has no name and no address with a vote.

## Who may do what with an idea or a plan
A number that does not exist answers 404 `not_found`. After that the server looks whether you may (403 `forbidden`), then whether it is still open (409 `proposal_decided`), and then at what was sent. Fields that are not in the list are refused (400 `validation_failed`).

| | Everybody | Its author | Lead | Administrator |
|---|---|---|---|---|
| Read, vote while it is open, comment | x | x | x | x |
| Send in an idea | x | | x | x |
| Send in a plan | staff | | x | x |
| Change an idea while it is open | | x | | |
| Change a plan while it is open | | with a role | x | x |
| Approve, decline, open again | | | x | x |
| Delete it | | while it is open | | x |
| Delete a comment | your own | | | x |

`can` in every proposal says what this person can do now. `can.decide` stays true after the decision, because a lead can open again what was declined.

## Types of the ideas and plans
```ts
type Picture = { id: string; name: string; width: number; height: number };   // id of an Attachment
type ProposalRow = {
  id: number; kind: "idea" | "plan";
  title: string; why: string;                   // of a plan: what it is good for
  software: SoftwareName | null;
  author: Person | null; createdAt: string;
  picture: Picture | null;                      // the first one
  up: number; down: number;                     // down is always 0 for a plan
  mine: "up" | "down" | null;                   // what you voted
  comments: number;
  news: boolean;
  state: "open" | "approved" | "declined"; decidedAt: string | null;
  answer: string;                               // what was said with the decision, or ""
  project: { id: number; name: string } | null; // what it became
  can: { vote, change, decide, remove, erase: boolean };
};
type Proposal = Omit<ProposalRow, "comments"> & {
  what: string;                                 // what the plan is. "" for an idea
  version: string;                              // other words, pictures or software: another version. For a decision
  pictures: Picture[];
  comments: Comment[];                          // oldest first, never with staffOnly
};
```

`project` is null for who may not see that project, because it was hidden later, and also when it was deleted. Nothing tells which of the two it is.

`news`, since you last opened it:
- You sent it in: somebody else said something, or somebody else decided.
- You wrote in it: somebody else said something.
- You are a lead: an open idea of somebody else that you never opened.

## Reading ideas and plans
- `GET /api/proposals` -> `{ proposals: ProposalRow[] }`: what is open, newest first.
- `GET /api/proposals/decided` -> `{ proposals: ProposalRow[] }`: the last 20 that were decided, the last one first.
- `GET /api/proposals/counts` -> `{ news: number }`: how many in these two lists have `news`.
- `GET /api/proposals/:id` -> `Proposal`, and it counts as seen. Nothing else does that.

## Changing an idea or a plan
Every change answers with the `Proposal`, unless something else stands there.

- `POST /api/proposals { kind, title, why, what, softwareId?: number | null, attachmentIds? }` -> 201. `what` is only for a plan, and has to be there then. The same kind, title and `why` again by the same person within 10 minutes, while it is open: 200 with the one that is there. 400 `software_unknown` (also archived). 429 `too_many_ideas` for who has no role: after 10 in an hour, and with 50 that are open.
- `PATCH /api/proposals/:id { title?, why?, what?, softwareId?, attachmentIds? }`. What is not sent stays as it is.
- `PUT /api/proposals/:id/vote { vote: "up" | "down" | null }`. null takes it back. "down" for a plan is a 400.
- `POST /api/proposals/:id/comments { body }`, `DELETE /api/proposals/:id/comments/:cid`: as with a [project](#comments-on-a-project), with the same limit, and never for staff only. Also after the decision.
- `POST /api/proposals/:id/approve { name, about, column, version, answer? }`: makes a visible project at the bottom of that column. Who voted "up" has voted for that project. Approved already, also by another lead at the same moment: the answer as it is now, and no second project. Declined already: 409 `proposal_decided`. No room on the board: 409 `too_many_projects`, and nothing is decided.
- `POST /api/proposals/:id/decline { answer, version }`. Declined already: the answer as it is now. Approved already: 409 `proposal_decided`.
- `version` in both is that of what the lead had on the screen. Did the words, the pictures or the software change since: 409 `proposal_changed`, and nothing is decided.
- `POST /api/proposals/:id/reopen`: only what was declined, and the answer goes. Open already is no error. Approved: 409 `proposal_decided`.
- `DELETE /api/proposals/:id` -> `{ ok: true }`. For good, with its pictures. A project that it became stays, with `from: null`.

When a project is deleted, what it came from stays approved. When an account is deleted, its votes go and what it sent in stays.

## Pictures of an idea or a plan
Those of [Screenshots](#screenshots). `attachmentIds` is the whole list, in the order in which they are shown. With `PATCH`, the ones that are not in it any more are deleted for good. Only your own uploads that are in nothing yet, and what is in this proposal already: 400 `attachment_unknown`. A file that is no picture is refused as well. From then on everybody who signs in can see them, and nobody can use or delete them somewhere else.

## Mail about an idea or a plan
One kind, to who sent it in, when somebody else approved or declined it. It goes five minutes later and is made at that moment: approved, with the name of the project, or declined, both with the answer. It does not say who decided. When it is open again or deleted by then, there is no mail. Is it decided once more after that mail went out, then there is another one.

- When the project is hidden at the moment that it goes, or deleted, the mail does not name it, whoever it is for.
- The link is `<public address>/say?idea=<id>`, also for a plan.
- For the rest it is as a [mail about a project](#mail-about-a-project): an answer waits for an administrator.

## Limits of the ideas and plans

| What | At most |
|---|---|
| Title | 3 to 90 characters, one line |
| `why` | 2,000 characters |
| `what` | 5,000 characters |
| Answer with a decision | 1,000 characters |
| Comment | 5,000 characters |
| Pictures | 6 |
