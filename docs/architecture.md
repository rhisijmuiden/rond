# How Rond fits together

One Node process serves the API and the built web app on port 8080, with one SQLite file. A reverse proxy in front does https.

| Part | What it does |
|---|---|
| `packages/platform` | Accounts, Microsoft sign-in, roles, mail, backup, updates. Knows nothing about tickets. |
| `packages/ui` | The shell of the web app and the system pages. |
| `apps/rond` | The app: `server/app.ts` adds routes and database migrations, `web/` adds pages. |
| `packaging` | The Debian package, the installer, the update helper. |

## Access

- `packages/platform/src/auth.ts` checks the session for everything under `/api`. `users.ts` keeps the system routes for administrators. App routes call `requireRole(req, role)` or `requireStaff(req)` themselves; for tickets see below.
- Both checks look at the route that was matched, not at the text of the address, so `/%61pi/users` is no way around them.
- The session is looked at twice: before anything is read, so a stranger cannot send much, and again when all of the call is in. A slow one can take minutes, and meanwhile somebody can lose a role. Only a picture is read after that second look: until it is in a ticket, which takes another call, nobody but its sender can see it.
- Sessions (`sessions.ts`): the browser has a random token, the database only its SHA-256. A session ends after 12 hours without use and always 7 days after signing in (administrators: 24 hours). A restore ends all sessions.
- `test/access.test.ts` walks through all routes with every role. A new platform route is refused by default there: put it on a list on purpose.

## Files on the server

| Path | Owner | What |
|---|---|---|
| `/etc/rond/env` | root, readable for `rond` | Settings: port, proxy, update repository |
| `/var/lib/rond/app.db` | `rond` | Database |
| `/var/lib/rond/attachments` | `rond` | Screenshots, one file each. The name is a random id without extension; the rest is in the table `attachments` |
| `/var/lib/rond/conf/secret.key` | `rond` | Key that encrypts stored passwords and client secrets |
| `/var/lib/rond/conf/initial-password` | `rond` | First password of `admin`, gone after it is changed, never in a backup |
| `/var/lib/rond/updates` | `rond` | Downloaded package, emptied at every start |

A backup holds the database, the screenshots and the secret key, because one is useless without the other. Whoever can read the backup can read everything. An app adds folders of its own with `backupSources` (`server/app.ts`).

## Tickets

All in `apps/rond/server`. The routes, the rules and the steps are apart, so something else than a browser can use them as well.

| File | What |
|---|---|
| `ticket-rules.ts` | Who may do what, and when: the table in [api-contract.md](api-contract.md) as code. The only place that decides this. Routes ask `refusal()`; the web app gets the same answers as `can` in every ticket |
| `ticket-work.ts` | What a change does: the ticket, the line in its history and the mail, in one transaction |
| `ticket-view.ts` | What somebody gets to see. Internal messages are left out here, also from times and counts |
| `tickets.ts` | The routes: read the input, ask the rules, do the step |

Every open browser asks for `/api/tickets/counts` twice a minute, and for the lists on the screen. So those queries never go through everything that was ever closed: the indexes in `schema.ts` are made for them, and a test looks at the query plans.

### Screenshots

An upload goes straight to disk, as `.attachment-<id>` in the data folder. It moves to `attachments` when it is complete and turns out to be a picture, so that folder never has half a file. A row without a ticket is an upload that nobody used yet. Every hour the uploads that were not used for a day go, and the files that no row knows. While a backup runs no file is deleted.

Uploads stop when less than 500 MB is free. On a full disk SQLite cannot write, and then nothing works any more, not even deleting something to make room.

### Outbox

A change never waits for the mail server. It adds rows to `mail_outbox` in its own transaction, so there is no mail about something that did not happen. `mail/outbox.ts` sends them in the background: one at a time, over one connection. A row has only ids. The text is made at the moment of sending, with the rights and the language that the reader has by then.

An attempt is written down before the mail goes out, and the row goes when the mail server has it. So when Rond stops or the disk is full in between, a mail counts as tried and cannot go out without end. When it tries again and when it gives up: see [api-contract.md](api-contract.md#mail).

## Command line

`rond-admin` (root only, `packaging/debian/rond-admin`) runs the same `server.mjs` with `admin` in front, as user `rond`, next to the running service. The commands are in `packages/platform/src/admin-cli.ts`.

## Database

One connection for the whole process, and SQLite calls are synchronous, so keep queries small. `db.prepare(sql)` keeps statements: write it where you need it, with values as parameters. `db.transaction` can be used inside another one: a part that fails is undone without the rest. WAL mode with `synchronous = NORMAL`: a crash of Rond loses nothing, a power cut at most the last seconds.

Nothing runs `ANALYZE`, so SQLite does not know how large a table is and picks a plan from the query and the indexes alone. Look at `EXPLAIN QUERY PLAN` for everything that is asked often, in a database without a table `sqlite_stat1`.

## Backup

The database is copied with `VACUUM INTO`, everything else is read where it is. The archive is packed and compressed as a stream, so memory does not grow with the data. While it runs, `/var/lib/rond` needs free space for one archive and one copy of the database. An incremental backup builds on the last backup of the same location. After a change to the settings of a location the next one is full, and also after a restore: the database that came back can name a last backup that was cleared up long ago.

Every backup starts with a list of what is at the location. When a file is gone that an incremental one builds on (the full archive, one in between, or the `.json` of one of them), it becomes a full one, because nobody could restore it. On FTP, SCP and SMB a file is called `<name>.part` until all of it is there. When an upload fails, that file goes at once; what a stop halfway left goes at the start of the next backup. Only names that this installation makes, because another one can use the same folder. When the location gives no list, the backup goes on without.

A restore unpacks everything next to the data first. The data itself changes at the next start, before the database is opened: the database is copied; the folders of the app are the large part, so those are moved and need no room twice. When that start is cut off, the next one goes on with it. When what was unpacked is no longer there, it leaves the data alone.

A restore does not trust the location: it unpacks files and folders only, never links, and stops when the disk would get too full. But a backup is not signed, so whoever can write to the location can prepare one with other accounts in it. Use a location that only Rond and its administrators can write to.

## Stopping

After a restore, for an update and when systemd asks for it, Rond takes no new calls and finishes what is busy, also the mail that is on its way. After 10 seconds it stops anyway, so a call that hangs never keeps it down (`stopServer()` in `packages/platform/src/server.ts`).

## Web files

`vite build` puts a `.br` and `.gz` next to each text file, and the server sends those. Files in `assets/` have a hash in their name and are cached for a year; all others are checked at every visit.

## Updates

The app downloads the package from the GitHub release and compares the checksum. Then `sudo /usr/lib/rond/apply-update` does the installation as root. That helper does not trust the app: it copies the file to a folder of root, takes the repository from `/etc/rond/env`, fetches `SHA256SUMS` of that release itself and compares again. Every run has a folder of its own, so nothing can change the file after the check. An older version is refused, unless it is the latest production release (the way back from the test channel). So someone who breaks into the app can install a newer real release at most, not a package of their own.

Nobody gets a package that was not tried first: `packaging/test/try-package.sh` installs it on a Debian 13 container with systemd, new and over the newest releases, and checks that Rond starts and that the data is still there. It runs for every pull request and again before a release is published.

The checksums come from the same place as the package. So whoever can publish a release in the GitHub repository is root on every server that installs it: protect that account and the branches `test` and `main`.

## Environment

| Variable | Default | |
|---|---|---|
| `ROND_PORT`, `ROND_HOST` | `8080`, `0.0.0.0` | |
| `ROND_TRUST_PROXY` | `loopback, linklocal, uniquelocal` | Proxies whose `X-Forwarded-*` headers count: addresses, ranges or `off` |
| `ROND_UPDATE_REPOSITORY` | `rhisijmuiden/rond` | Where releases come from |
| `ROND_LOG_LEVEL` | `info` | |
| `TZ` | `Europe/Amsterdam` | Time zone of the backup schedule |
| `ROND_DATA_DIR`, `ROND_CONF_DIR`, `ROND_WEB_DIR` | | For development; data goes to `.data/` |
| `ROND_DEFAULT_ADMIN` | | `user:password` for development and tests, ignored in the package |
