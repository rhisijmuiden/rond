/** The tables of the software, and of the ideas and plans. A list of its own, after that of the projects. Append-only. */
export const SOFTWARE_MIGRATIONS: string[] = [
  // Times are as in schema.ts.
  // tickets.software_id: what a bug is about. It goes when the software is deleted, the ticket stays.
  // proposals.what: only in a plan. proposals.project_id: what it became. state stays when that project is deleted.
  // proposal_votes.up: 0 = "not useful", only for an idea.
  // proposal_seen.at: when somebody opened it last while there was something new.
  // mail_outbox: a mail is about a ticket, a project or a proposal. Made again as in projects/schema.ts, for the same reasons.
  // A later change of this table belongs in this list.
  `CREATE TABLE software (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL UNIQUE COLLATE NOCASE,
     about TEXT NOT NULL,
     icon TEXT NOT NULL,
     url TEXT NOT NULL,
     archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
     category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL
   );
   CREATE INDEX software_category ON software(category_id);
   ALTER TABLE tickets ADD COLUMN software_id INTEGER REFERENCES software(id) ON DELETE SET NULL;
   CREATE INDEX tickets_software ON tickets(software_id) WHERE software_id IS NOT NULL;

   CREATE TABLE proposals (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     kind TEXT NOT NULL CHECK (kind IN ('idea', 'plan')),
     title TEXT NOT NULL,
     software_id INTEGER REFERENCES software(id) ON DELETE SET NULL,
     author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
     created_at TEXT NOT NULL,
     state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'approved', 'declined')),
     decided_at TEXT,
     decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
     project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
     answer TEXT NOT NULL DEFAULT '',
     why TEXT NOT NULL,
     what TEXT NOT NULL DEFAULT '',
     CHECK ((state = 'open') = (decided_at IS NULL)),
     CHECK (project_id IS NULL OR state = 'approved'),
     CHECK (kind = 'plan' OR what = '')
   );
   CREATE INDEX proposals_open ON proposals(id) WHERE state = 'open';
   CREATE INDEX proposals_decided ON proposals(decided_at) WHERE state != 'open';
   CREATE INDEX proposals_software ON proposals(software_id);
   CREATE INDEX proposals_author ON proposals(author_id, created_at);
   CREATE INDEX proposals_decided_by ON proposals(decided_by);
   CREATE UNIQUE INDEX proposals_project ON proposals(project_id) WHERE project_id IS NOT NULL;
   CREATE TABLE proposal_pictures (
     attachment_id TEXT PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE,
     proposal_id INTEGER NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
     position INTEGER NOT NULL
   ) WITHOUT ROWID;
   CREATE INDEX proposal_pictures_proposal ON proposal_pictures(proposal_id, position);
   CREATE TABLE proposal_votes (
     proposal_id INTEGER NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     up INTEGER NOT NULL CHECK (up IN (0, 1)),
     PRIMARY KEY (proposal_id, user_id)
   ) WITHOUT ROWID;
   CREATE INDEX proposal_votes_user ON proposal_votes(user_id);
   CREATE TABLE proposal_comments (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     proposal_id INTEGER NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
     author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
     created_at TEXT NOT NULL,
     body TEXT NOT NULL
   );
   CREATE INDEX proposal_comments_proposal ON proposal_comments(proposal_id, id, author_id);
   CREATE INDEX proposal_comments_author ON proposal_comments(author_id, created_at);
   CREATE TABLE proposal_seen (
     proposal_id INTEGER NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     comment_id INTEGER NOT NULL,
     at TEXT NOT NULL,
     PRIMARY KEY (proposal_id, user_id)
   ) WITHOUT ROWID;
   CREATE INDEX proposal_seen_user ON proposal_seen(user_id);

   CREATE TABLE mail_outbox_new (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     uid TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))),
     kind TEXT NOT NULL,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     ticket_id INTEGER REFERENCES tickets(id) ON DELETE CASCADE,
     message_id INTEGER REFERENCES ticket_messages(id) ON DELETE CASCADE,
     project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
     proposal_id INTEGER REFERENCES proposals(id) ON DELETE CASCADE,
     since TEXT,
     attempts INTEGER NOT NULL DEFAULT 0,
     next_at TEXT NOT NULL,
     CHECK ((ticket_id IS NOT NULL) + (project_id IS NOT NULL) + (proposal_id IS NOT NULL) = 1),
     CHECK ((project_id IS NULL) = (since IS NULL))
   );
   INSERT INTO mail_outbox_new (id, uid, kind, user_id, ticket_id, message_id, project_id, since, attempts, next_at)
     SELECT id, uid, kind, user_id, ticket_id, message_id, project_id, since, attempts, next_at FROM mail_outbox;
   DROP TABLE mail_outbox;
   ALTER TABLE mail_outbox_new RENAME TO mail_outbox;
   CREATE INDEX mail_outbox_reader ON mail_outbox(user_id, ticket_id);
   CREATE INDEX mail_outbox_project ON mail_outbox(project_id, user_id) WHERE project_id IS NOT NULL;
   CREATE INDEX mail_outbox_proposal ON mail_outbox(proposal_id, user_id) WHERE proposal_id IS NOT NULL;`,
];
