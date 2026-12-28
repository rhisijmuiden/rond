/** Database migrations of the app itself. Append-only: they are numbered by position. */
export const MIGRATIONS: string[] = [
  // Times are ISO 8601 in UTC with milliseconds and come from the server, not from SQLite.
  // tickets.id: AUTOINCREMENT, so a number is never used again. closed_at is filled exactly when the status is 'done'.
  // body comes last in a table, because it is long and the lists do not need it.
  // Indexes for what every open browser asks twice a minute: they hold open tickets only, and ticket_messages_ticket has
  // all that the time of the last change and "unread" need, so those never touch the messages themselves.
  // ticket_messages.event: JSON of `StoredEvent` (ticket-view.ts) with ids; names are looked up when somebody reads it.
  // ticket_messages.internal: 1 = only staff may know that it exists.
  // ticket_seen.message_id: the last message somebody saw.
  // attachments: without ticket_id it is an upload that is not used yet; without message_id it belongs to the report itself.
  // mail_outbox: ids only, the text is made at the moment of sending. next_at = when to try (again). uid is for the
  // Message-ID, which is the same at every attempt; not the id, because a restore makes those start again. The projects and
  // the software make this table again, so a later change of it belongs in software/schema.ts: here a new installation would lose it.
  `CREATE TABLE categories (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name_en TEXT NOT NULL UNIQUE COLLATE NOCASE,
     name_nl TEXT NOT NULL UNIQUE COLLATE NOCASE,
     position INTEGER NOT NULL,
     archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1))
   );
   INSERT INTO categories (position, name_en, name_nl) VALUES
     (1, 'Studio and broadcast', 'Studio en uitzending'),
     (2, 'Workplace and account', 'Werkplek en account'),
     (3, 'Website and app', 'Website en app'),
     (4, 'Studio and building', 'Studio en gebouw'),
     (5, 'Software bug', 'Bug in software'),
     (6, 'New idea', 'Nieuw idee'),
     (7, 'Not sure', 'Weet ik niet');
   CREATE TABLE category_fixers (
     category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     PRIMARY KEY (category_id, user_id)
   ) WITHOUT ROWID;
   CREATE INDEX category_fixers_user ON category_fixers(user_id);
   CREATE TABLE person_settings (
     user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
     mail_new INTEGER NOT NULL DEFAULT 1 CHECK (mail_new IN (0, 1))
   );

   CREATE TABLE tickets (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     title TEXT NOT NULL,
     category_id INTEGER NOT NULL REFERENCES categories(id),
     status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'busy', 'waiting', 'done')),
     urgent INTEGER NOT NULL DEFAULT 0 CHECK (urgent IN (0, 1)),
     reporter_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
     assignee_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
     created_at TEXT NOT NULL,
     closed_at TEXT,
     body TEXT NOT NULL,
     CHECK ((status = 'done') = (closed_at IS NOT NULL))
   );
   CREATE INDEX tickets_open ON tickets(urgent DESC, id) WHERE closed_at IS NULL;
   CREATE INDEX tickets_open_assignee ON tickets(assignee_id) WHERE closed_at IS NULL;
   CREATE INDEX tickets_closed ON tickets(closed_at, id) WHERE closed_at IS NOT NULL;
   CREATE INDEX tickets_reporter ON tickets(reporter_id, closed_at);
   CREATE INDEX tickets_category ON tickets(category_id);
   CREATE TABLE ticket_helpers (
     ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     PRIMARY KEY (ticket_id, user_id)
   ) WITHOUT ROWID;
   CREATE INDEX ticket_helpers_user ON ticket_helpers(user_id);

   CREATE TABLE ticket_messages (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
     kind TEXT NOT NULL CHECK (kind IN ('reply', 'note', 'event')),
     internal INTEGER NOT NULL CHECK (internal IN (0, 1)),
     author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
     event TEXT CHECK (event IS NULL OR json_valid(event)),
     created_at TEXT NOT NULL,
     body TEXT NOT NULL,
     CHECK ((kind = 'event') = (event IS NOT NULL)),
     CHECK (kind != 'note' OR internal = 1)
   );
   CREATE INDEX ticket_messages_ticket ON ticket_messages(ticket_id, id, internal, author_id, created_at);
   CREATE INDEX ticket_messages_author ON ticket_messages(author_id, created_at);
   CREATE TABLE ticket_seen (
     ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     message_id INTEGER NOT NULL,
     PRIMARY KEY (ticket_id, user_id)
   ) WITHOUT ROWID;
   CREATE INDEX ticket_seen_user ON ticket_seen(user_id);

   CREATE TABLE attachments (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     type TEXT NOT NULL,
     size INTEGER NOT NULL,
     width INTEGER NOT NULL,
     height INTEGER NOT NULL,
     uploader_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
     ticket_id INTEGER REFERENCES tickets(id) ON DELETE CASCADE,
     message_id INTEGER REFERENCES ticket_messages(id) ON DELETE CASCADE,
     position INTEGER NOT NULL DEFAULT 0,
     created_at TEXT NOT NULL,
     CHECK (message_id IS NULL OR ticket_id IS NOT NULL)
   ) WITHOUT ROWID;
   CREATE INDEX attachments_ticket ON attachments(ticket_id);
   CREATE INDEX attachments_message ON attachments(message_id);
   CREATE INDEX attachments_uploader ON attachments(uploader_id, ticket_id);

   CREATE TABLE mail_outbox (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     uid TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))),
     kind TEXT NOT NULL,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     ticket_id INTEGER NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
     message_id INTEGER REFERENCES ticket_messages(id) ON DELETE CASCADE,
     attempts INTEGER NOT NULL DEFAULT 0,
     next_at TEXT NOT NULL
   );`,
  // For the order in which mail goes out (outbox.ts): is there something older about this ticket for this person?
  `CREATE INDEX mail_outbox_reader ON mail_outbox(user_id, ticket_id);`,
  // mail_in: every mail that Rond ever saw in the mailbox. A row stays for good: Rond changes nothing over there, so only this
  // table knows which mail is done. graph_id is what Microsoft calls it, and there capitals matter. sender, sender_name,
  // subject and text are the words of who knows who: to show and to compare, never to decide on. They are only there while a
  // mail is in one of the piles, and sender also to recognise a second copy. ticket_id has no REFERENCES: a deleted ticket
  // does not come back. With 'waiting' it is where the mail seems to belong.
  // mail_sent: every mail that Rond sent to a person, by its uid from mail_outbox. An answer or a bounce names it. answer: who
  // reads the answer of a colleague. NULL when it went to the reporter, or when nothing in the mail said so.
  // tickets.mail, ticket_messages.mail: JSON of `StoredMail` (ticket-view.ts), for what came by mail.
  // attachments: a file that is not a picture has the type 'file', and no width and height.
  `CREATE TABLE mail_in (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     graph_id TEXT NOT NULL UNIQUE,
     message_id TEXT,
     sent_at TEXT,
     received_at TEXT NOT NULL,
     sender TEXT,
     state TEXT NOT NULL CHECK (state IN ('new', 'ticket', 'answer', 'waiting', 'quiet', 'gone')),
     reason TEXT,
     ticket_id INTEGER,
     tries INTEGER NOT NULL DEFAULT 0,
     next_try_at TEXT,
     sender_name TEXT,
     subject TEXT,
     detail TEXT,
     text TEXT
   );
   CREATE INDEX mail_in_state ON mail_in(state, received_at);
   CREATE INDEX mail_in_message ON mail_in(message_id);
   CREATE INDEX mail_in_received ON mail_in(received_at);
   CREATE INDEX mail_in_ticket ON mail_in(ticket_id) WHERE state = 'ticket';
   CREATE TABLE mail_sent (
     uid TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL,
     ticket_id INTEGER NOT NULL,
     answer TEXT CHECK (answer IN ('reply', 'note')),
     sent_at TEXT NOT NULL
   ) WITHOUT ROWID;
   ALTER TABLE tickets ADD COLUMN mail TEXT CHECK (mail IS NULL OR json_valid(mail));
   ALTER TABLE ticket_messages ADD COLUMN mail TEXT CHECK (mail IS NULL OR json_valid(mail));`,
];
