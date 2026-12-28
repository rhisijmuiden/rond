/** The tables of the projects, a list of its own as that of the handbook. Append-only. */
export const PROJECT_MIGRATIONS: string[] = [
  // Times are as in schema.ts. start_day, end_day: whole days, like "2026-12-28". Both or neither.
  // projects.position: the place in its column. It says nothing about a project that is done.
  // project_people: whom a lead put on it. Whoever still has a subtask to do is on it too, and has no row for that.
  // project_subtasks: with a ticket_id, who does it and whether it is done stand in the ticket, and here nothing.
  // project_subtasks.given_at, given_by: when somebody else gave it to `person_id`, for the mail. Empty when he took it himself.
  // project_comments.staff_only: 1 = said while the project was hidden. Only staff may know that it exists, for good.
  // project_seen.at: when somebody opened it last while there was something new.
  // mail_outbox: a mail is about a ticket or about a project. Made again instead of ALTER COLUMN, which only the newest SQLite
  // knows: this works on every Node, and gives the table its CHECK. since: what happened from then on is what a mail about a
  // project tells.
  `CREATE TABLE projects (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name TEXT NOT NULL,
     column_name TEXT NOT NULL CHECK (column_name IN ('now', 'next', 'later')),
     position INTEGER NOT NULL,
     hidden INTEGER NOT NULL CHECK (hidden IN (0, 1)),
     start_day TEXT,
     end_day TEXT,
     done_at TEXT,
     created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
     created_at TEXT NOT NULL,
     about TEXT NOT NULL DEFAULT '',
     CHECK ((start_day IS NULL) = (end_day IS NULL) AND (start_day IS NULL OR start_day <= end_day))
   );
   CREATE INDEX projects_created_by ON projects(created_by);
   CREATE TABLE project_people (
     project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     added_at TEXT NOT NULL,
     added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
     PRIMARY KEY (project_id, user_id)
   ) WITHOUT ROWID;
   CREATE INDEX project_people_user ON project_people(user_id);
   CREATE INDEX project_people_added_by ON project_people(added_by);
   CREATE TABLE project_subtasks (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     position INTEGER NOT NULL,
     name TEXT NOT NULL,
     kind TEXT NOT NULL CHECK (kind IN ('task', 'bug', 'feature')),
     person_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
     given_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
     given_at TEXT,
     start_day TEXT,
     end_day TEXT,
     done_at TEXT,
     ticket_id INTEGER UNIQUE REFERENCES tickets(id) ON DELETE SET NULL,
     created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
     created_at TEXT NOT NULL,
     CHECK ((start_day IS NULL) = (end_day IS NULL) AND (start_day IS NULL OR start_day <= end_day)),
     CHECK (ticket_id IS NULL OR (person_id IS NULL AND done_at IS NULL))
   );
   CREATE INDEX project_subtasks_project ON project_subtasks(project_id, position);
   CREATE INDEX project_subtasks_person ON project_subtasks(person_id);
   CREATE INDEX project_subtasks_given_by ON project_subtasks(given_by);
   CREATE INDEX project_subtasks_created_by ON project_subtasks(created_by);
   CREATE TRIGGER project_subtasks_keep BEFORE DELETE ON tickets BEGIN
     UPDATE project_subtasks SET ticket_id = NULL, person_id = OLD.assignee_id, done_at = OLD.closed_at WHERE ticket_id = OLD.id;
   END;
   CREATE TABLE project_comments (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
     staff_only INTEGER NOT NULL CHECK (staff_only IN (0, 1)),
     created_at TEXT NOT NULL,
     body TEXT NOT NULL
   );
   CREATE INDEX project_comments_project ON project_comments(project_id, id, staff_only, author_id);
   CREATE INDEX project_comments_author ON project_comments(author_id, created_at);
   CREATE TABLE project_votes (
     project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     PRIMARY KEY (project_id, user_id)
   ) WITHOUT ROWID;
   CREATE INDEX project_votes_user ON project_votes(user_id);
   CREATE TABLE project_seen (
     project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     comment_id INTEGER NOT NULL,
     at TEXT NOT NULL,
     PRIMARY KEY (project_id, user_id)
   ) WITHOUT ROWID;
   CREATE INDEX project_seen_user ON project_seen(user_id);

   CREATE TABLE mail_outbox_new (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     uid TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))),
     kind TEXT NOT NULL,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     ticket_id INTEGER REFERENCES tickets(id) ON DELETE CASCADE,
     message_id INTEGER REFERENCES ticket_messages(id) ON DELETE CASCADE,
     project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
     since TEXT,
     attempts INTEGER NOT NULL DEFAULT 0,
     next_at TEXT NOT NULL,
     CHECK ((ticket_id IS NULL) != (project_id IS NULL)),
     CHECK ((project_id IS NULL) = (since IS NULL))
   );
   INSERT INTO mail_outbox_new (id, uid, kind, user_id, ticket_id, message_id, attempts, next_at)
     SELECT id, uid, kind, user_id, ticket_id, message_id, attempts, next_at FROM mail_outbox;
   DROP TABLE mail_outbox;
   ALTER TABLE mail_outbox_new RENAME TO mail_outbox;
   CREATE INDEX mail_outbox_reader ON mail_outbox(user_id, ticket_id);
   CREATE INDEX mail_outbox_project ON mail_outbox(project_id, user_id) WHERE project_id IS NOT NULL;`,
];
