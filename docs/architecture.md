# How Rond fits together

One Node process serves the API and the built web app on port 8080, with one SQLite file. A reverse proxy in front does https.

| Part | What it does |
|---|---|
| `packages/platform` | Accounts, Microsoft sign-in, roles, mail, backup, updates. Knows nothing about tickets. |
| `packages/ui` | The shell of the web app and the system pages. |
| `apps/rond` | The app: `server/app.ts` adds routes and database migrations, `web/` adds pages. |
| `packaging` | The Debian package, the installer, the update helper. |

## Access

- `packages/platform/src/auth.ts` checks the session for everything under `/api`. `users.ts` keeps the system routes for administrators. App routes call `requireRole(req, role)` or `requireStaff(req)` themselves; for tickets, projects, ideas and plans see below.
- Both checks look at the route that was matched, not at the text of the address, so `/%61pi/users` is no way around them.
- The session is looked at twice: before anything is read, so a stranger cannot send much, and again when all of the call is in. A slow one can take minutes, and meanwhile somebody can lose a role. Only a picture is read after that second look: until it is in a ticket, which takes another call, nobody but its sender can see it.
- Checking a password takes a fifth of a second on purpose, on one of the four threads that also read files and look up host names. So only two are checked at a time (`crypto.ts`). Strangers who keep trying make each other wait, and whoever signs in with a password, but not the pages and not the sign-in with Microsoft.
- Sessions (`sessions.ts`): the browser has a random token, the database only its SHA-256. A session ends after 12 hours without use and always 7 days after signing in (administrators: 24 hours). A restore ends all sessions. With https the names of our cookies start with `__Host-` (`cookieName()` in `context.ts`), so no other website under the same domain can put one there.
- `test/access.test.ts` walks through all routes with every role. A new platform route is refused by default there: put it on a list on purpose.

## Files on the server

| Path | Owner | What |
|---|---|---|
| `/etc/rond/env` | root, readable for `rond` | Settings: port, proxy, update repository |
| `/var/lib/rond/app.db` | `rond` | Database |
| `/var/lib/rond/attachments` | `rond` | Screenshots, pictures of the handbook, of ideas and of plans, and what came along with a mail, one file each, most screenshots with a small version next to it (`<id>.small`). The name is a random id without extension; the rest is in the table `attachments` |
| `/var/lib/rond/conf/secret.key` | `rond` | Key that encrypts stored passwords and client secrets |
| `/var/lib/rond/conf/initial-password` | `rond` | First password of `admin`, gone after it is changed, never in a backup |
| `/var/lib/rond/updates` | `rond` | Downloaded package, emptied at every start |

A backup holds the database, the screenshots and other files, and the secret key, because one is useless without the other. Whoever can read the backup can read everything. An app adds folders of its own with `backupSources` (`server/app.ts`).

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

An upload goes straight to disk, as `.attachment-<id>` in the data folder. It moves to `attachments` when it is complete and turns out to be a picture, so that folder never has half a file. A row without a ticket is an upload that nobody used yet, or a picture of the [handbook](#handbook): then it is in `article_pictures` too, or of an [idea or a plan](#software-ideas-and-plans): then it is in `proposal_pictures`. `FREE` in `attachments.ts` is the only place that says what is in nothing. Every hour the uploads that were not used for a day go, and the files that no row knows. While a backup runs no file is deleted.

Uploads stop when less than 500 MB is free. On a full disk SQLite cannot write, and then nothing works any more, not even deleting something to make room.

### Outbox

A change never waits for the mail server. It adds rows to `mail_outbox` in its own transaction, so there is no mail about something that did not happen. `mail/outbox.ts` sends them in the background: one at a time, over one connection. A row has only ids, of a ticket, a project (`mail/project-mail.ts`), or an idea or a plan (`mail/proposal-mail.ts`). The last two wait five minutes first, so that one mail tells everything; what they share is in `mail/later.ts`. The text is made at the moment of sending, with the rights and the language that the reader has by then. When it would say something that is no longer so, such as "can you take it?" about a ticket that somebody has, `renderMail()` gives nothing and the row goes.

An attempt is written down before the mail goes out, and the row goes when the mail server has it. So when Rond stops or the disk is full in between, a mail counts as tried and cannot go out without end. When it tries again and when it gives up: see [api-contract.md](api-contract.md#mail). An address that the mail server refuses is kept with the person (`users.mail_refused`) until a mail goes out again, so that others can see it.

Why it went wrong the last time is only kept in memory. Administrators see it on the start page as long as mail waits that was tried twice, and after mails were given up until one goes out again; without that, only the log would know.

### Mail that comes in

All in `apps/rond/server/mailbox`. What decides is apart from what does something, so a test of a rule needs only a mail.

| File | What |
|---|---|
| `judge.ts` | Did this colleague really send it? It goes by what our own Exchange wrote on the mail |
| `take.ts`, `place.ts` | What becomes of it, the table in [api-contract.md](api-contract.md#mailbox) as code, and which ticket an answer is for |
| `links.ts`, `words.ts` | The text without the mail below it, and the title |
| `files.ts`, `jpeg.ts` | What comes along, and photos without their location |
| `state.ts` | On, off and why, when the next look is, and who hears that it does not work |
| `mails.ts` | The tables `mail_in` and `mail_sent`, and what waits for an administrator |
| `reader.ts`, `routes.ts` | The look once a minute, and what an administrator does by hand |

Rond only reads, so nothing in the mailbox says which mail is done. That is in `mail_in`, with a row for every mail that Rond ever saw. The list goes in there first, then every mail has its turn, the oldest first. An attempt is written down before the work. The ticket, the mails about it and the end of the row are one transaction, so whatever happens halfway, a mail becomes one ticket. A mail can also turn up late, between older ones. So Rond goes through the whole list after every start and once a day.

`mail_sent` has the id of every mail that Rond sent, also while reading is off: to whom, and about which ticket. A mail about a project, an idea or a plan has 0 there: an answer to it then waits for an administrator, and does not become a new ticket. With that an answer finds its ticket, and a mail that did not arrive its person (`users.mail_bounced`). Microsoft takes every mail at first, so that mark does not go when the next one is sent, but when the person mails, or gets another address.

A restore turns reading off. Two copies of Rond that read one mailbox make two tickets of every mail.

## Handbook

Articles and links, in `apps/rond/server/handbook`. What the server and the browser both need is in `apps/rond/shared/handbook`: the types, the check of a text (`format.ts`), its words, steps and headings (`text.ts`), the difference between two texts (`diff.ts`) and finding something (`search.ts`).

| File | What |
|---|---|
| `access.ts` | The check that all of this is for staff. Who may read an article: `mayReadArticle()`, the only place that decides it. And the line in the log for every change, because everybody with a role may change everything |
| `articles.ts` | The lists, the search, an article with everything around it, and what people said about it |
| `drafts.ts`, `versions.ts` | Writing and publishing, and the versions from before |
| `pictures.ts` | Which version and which draft needs which picture |
| `categories.ts`, `links.ts` | The main categories, and the links |
| `schema.ts` | The tables. A list of migrations of its own, called `handbook`: a migration is known by its place in the list, so two branches that both add one to the same list would skip that of the other |

A title that is still to write is an article without a version. So it has its number from the start, and a link to it works before and after somebody writes it. No column says which version is the newest: that is the one with the highest number, and it is never destroyed.

A text is JSON in a shape of our own. Nothing is stored as it came in: `readDoc()` builds it again out of what it knows, and refuses the rest. So the same text is always the same JSON, and comparing two versions is comparing two strings. The same goes for an address (`safeHref()`).

There is no index to search in. Every search reads the words of all articles (`articles.search`, made when an article is published) and all links. When `fold()` or `searchText()` changes, that column has to be made again for every article. SQL cannot do that, so it needs a step at the start.

SQLite leaves what it deletes in the file. That is no good for a password that somebody put in an article, so `secure_delete` is on from the start: the password was in a draft and in the words to search in as well, before anybody noticed. After an administrator destroys something, `emptyLog()` empties the second file that SQLite writes in.

## Projects

In `apps/rond/server/projects`. What the server and the browser both need is in `apps/rond/shared/projects`: the types, days, a place on the board and moving a plan. The page shows a change before the server answers, so both have to come to the same.

| File | What |
|---|---|
| `rules.ts` | Who may see a project: `maySee()`, the only place that decides it. What somebody can do: `can()`, which the page gets with every project, and `refusal()` for the routes |
| `view.ts` | What somebody gets to see. Hidden projects and comments for staff only are left out here, also from numbers |
| `work.ts` | What a change does |
| `routes.ts` | The routes. `change()` looks first whether somebody sees the project, then whether they may, and only then at what they sent, so no answer tells that a hidden project exists |
| `schema.ts` | The tables, in a list of their own called `projects` |

A subtask with a ticket has no person and no end of its own: both are read from the ticket, so they cannot differ. A trigger writes them into the subtask just before the ticket is deleted.

A move is one project to one place, not a whole order. The server does it with the order that is there, so two leads who move at the same time do not undo each other.

The projects make the table `mail_outbox` again, because a mail can be about one of them, and so do the ideas and plans after that. So a later change of that table belongs in the list of migrations of the last one, `software`.

## Software, ideas and plans

In `apps/rond/server/software`, with the types in `apps/rond/shared/software`. An idea and a plan are one table, `proposals`, with one set of routes.

| File | What |
|---|---|
| `software.ts` | The list of software. A bug is an ordinary ticket with a `software_id`, so there is nothing else for it |
| `names.ts` | The name and icon of the software that something is about, also for tickets, and whether something new can be about it |
| `rules.ts` | What somebody can do with an idea or a plan: `can()` for the page, `refusal()` for the routes |
| `view.ts` | What somebody gets to see. Everybody sees every idea and plan. The project that one became goes through `maySee()` of the projects |
| `work.ts` | What a change does. Approving makes the project with `ProjectWork`, in the same transaction, so a full board decides nothing |
| `proposals.ts` | The routes of ideas and plans |
| `schema.ts` | The tables, in a list of their own called `software` |

`proposal_votes` has who voted, because a vote can be taken back. That never leaves the database: answers have numbers only, `logChanges()` (`server/log.ts`, shared with the projects) leaves out the name for a vote, and Fastify does not write its own line for that route, with the address of the browser in it.

Files of pictures go after the transaction, never in it: when that fails, the pictures are still there.

## In the browser

This lives outside of the pages, in `packages/ui/src`, because it has to go on when somebody walks on to another page.

- `live.ts`: data that keeps itself up to date. Everything that asks for the same address shares one copy and one request, every half minute, as long as somebody uses the window. The copy stays when somebody walks on, so whoever comes back sees the page at once. `components/Standstill.tsx` says it when a page stands still.
- `session.ts`: who is behind this screen. The tabs of a browser tell each other who is in and who signs out, over the channel `rond.who`. Tabs of the first test version still listen to `rond`: they take anything that comes in there for a sign-out, and throw away what somebody is typing. A page that turns out to show somebody else takes everything off the screen and loads again.
- `leaving.ts`: signing out without a connection. A mark in the browser stays until the server has ended the session, and until then every page of Rond in this browser only does that.
- `sending.ts`: what somebody writes and sends: a report, an answer, the question to a colleague. The text, the pictures on their way, how far the sending is and why it failed. The forms only show it, so two of them can be about the same text: the box under a ticket and the dialog that closes the ticket. `components/Outcomes.tsx` tells somebody on another page how it ended, also when a button on a ticket did not work (`orTell()` in `apps/rond/web/tickets/actions.ts`). What was not sent is kept with the drafts, so whoever loads the page again or signs in again hears that as well. A message that is on its way holds a lock of the browser (Web Locks): signing out asks first, in every tab. What was changed on a settings page and not saved yet is here too, but only in memory, because a password can be in it: walking on to another page is fine, and before the page goes the browser asks. Saving sends only that (`edits.ts`) and the server leaves the rest as it is, or what a colleague changed since the page was opened would go back. A password takes the server along that it was typed for.
- `doublePress.ts`: the second half of a double click does nothing when something else is in that place by then, such as the next row of a list. It works for the whole page, so a button does not have to think of it.

## Command line

`rond-admin` (root only, `packaging/debian/rond-admin`) runs the same `server.mjs` with `admin` in front, as user `rond`, next to the running service. The commands are in `packages/platform/src/admin-cli.ts`.

## Database

One connection for the whole process, and SQLite calls are synchronous, so keep queries small. `db.prepare(sql)` keeps statements: write it where you need it, with values as parameters. `db.transaction` can be used inside another one: a part that fails is undone without the rest. WAL mode with `synchronous = NORMAL`: a crash of Rond loses nothing, a power cut at most the last seconds.

Nothing runs `ANALYZE`, so SQLite does not know how large a table is and picks a plan from the query and the indexes alone. Look at `EXPLAIN QUERY PLAN` for everything that is asked often, in a database without a table `sqlite_stat1`.

## Backup

The database is copied with `VACUUM INTO`, everything else is read where it is. The archive is packed and compressed as a stream, so memory does not grow with the data. While it runs, `/var/lib/rond` needs free space for one archive and one copy of the database. An incremental backup builds on the last backup of the same location. After a change to the settings of a location the next one is full, and also after a restore: the database that came back can name a last backup that was cleared up long ago.

Every backup starts with a list of what is at the location. When a file is gone that an incremental one builds on (the full archive, one in between, or the `.json` of one of them), it becomes a full one, because nobody could restore it. On FTP, SCP and SMB a file is called `<name>.part` until all of it is there. When an upload fails, that file goes at once; what a stop halfway left goes at the start of the next backup. Only names that this installation makes, because another one can use the same folder. When the location gives no list, the backup goes on without.

A restore unpacks everything next to the data first. The data itself changes at the next start, before the database is opened: the database is copied; the folders of the app are the large part, so those are moved and need no room twice. When that start is cut off, the next one goes on with it. When what was unpacked is no longer there, it leaves the data alone. Numbers that were given out since the backup do not come back: a link in a mail would lead to another ticket.

A restore does not trust the location: it looks at the size before it fetches a file, unpacks files and folders only, never links, and stops when the disk would get too full. But a backup is not signed, so whoever can write to the location can prepare one with other accounts in it. Use a location that only Rond and its administrators can write to.

## Stopping

After a restore, for an update and when systemd asks for it, Rond takes no new calls and finishes what is busy, also the mail that is on its way. After 10 seconds it stops anyway, so a call that hangs never keeps it down (`stopServer()` in `packages/platform/src/server.ts`).

## Web files

`vite build` puts a `.br` and `.gz` next to each text file, and the server sends those. Files in `assets/` have a hash in their name and are cached for a year; all others are checked at every visit.

The start file has the report page and the ticket page, because that is where people arrive: the links in the mails go to a ticket. Every other page is a file of its own that comes a moment later. There are no preload links to those. Safari never asks again for a file that got lost on its way through one, not even after loading the page again.

An update takes the files of the version before away at once, so a page that is still open has to go on to the new version (`PlatformApp.tsx`). The screens know with which version they came, and every answer tells which one the server is. Once those differ, the next page that somebody opens is not taken from memory but loaded from the server, with everything else. That only happens when Rond answers within a second and nobody misses anything by it (`holdsSomething()` in `sending.ts`), and it is tried once a minute at most. What somebody typed is in the drafts.

A page that cannot get a file loads itself again as well. When it is the start file that did not come, so nothing of Rond runs yet, `theme.js` does that after five seconds. It asks again for a stylesheet that got lost, too.

## Updates

The app downloads the package from the GitHub release and compares the checksum. Then `sudo /usr/lib/rond/apply-update` does the installation as root. That helper does not trust the app: it copies the file to a folder of root, takes the repository from `/etc/rond/env`, fetches `SHA256SUMS` of that release itself and compares again. Every run has a folder of its own, so nothing can change the file after the check. An older version is refused, unless it is the latest production release (the way back from the test channel). So someone who breaks into the app can install a newer real release at most, not a package of their own. The page asks the server every few seconds how it goes, and loads again once another version answers (`installing.ts`).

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
