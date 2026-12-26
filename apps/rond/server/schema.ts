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
  // Message-ID, which is the same at every attempt; not the id, because a restore makes those start again.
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
];
