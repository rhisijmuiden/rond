/**
 * The tables of the handbook and the links. A list of its own, with a name of its own in `migrate`: another branch can
 * add one to the list of the tickets at the same time, and a migration is known by its place in the list. Append-only.
 */
export const HANDBOOK_MIGRATIONS: string[] = [
  // articles: without kind and category_id it is a title that is still to write. created_by and created_at say who missed it
  // and when. From the first version on, created_at is when that one came. The rest of the row is that of the newest version.
  // articles.search: searchText() of the newest version after fold(). It comes last, because it is long and the lists do not need it.
  // article_versions: the newest one is the one with the highest id. draft_id is the draft that it came from, to know a call
  // that comes twice. It points nowhere, because that draft is gone.
  // article_drafts.category_id: null = nothing picked. An article that is there already stays where it is.
  // article_checks: without problem it is "It worked" or "Still right".
  // article_pictures: a picture belongs to a version or to a draft, never to both in one row. Without ON DELETE CASCADE at
  // attachment_id, on purpose: code that forgets to look here gets an error, and does not delete a picture that is in use.
  // links.url: as safeHref() writes it, so that the same address is the same text.
  // links.changed_at: null = nobody changed it since it was added.
  `CREATE TABLE handbook_categories (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     name_en TEXT NOT NULL UNIQUE COLLATE NOCASE,
     name_nl TEXT NOT NULL UNIQUE COLLATE NOCASE,
     position INTEGER NOT NULL
   );
   CREATE TABLE articles (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     category_id INTEGER REFERENCES handbook_categories(id),
     kind TEXT CHECK (kind IN ('explanation', 'howto')),
     title TEXT NOT NULL,
     also_called TEXT NOT NULL DEFAULT '',
     steps INTEGER NOT NULL DEFAULT 0,
     created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
     created_at TEXT NOT NULL,
     archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
     search TEXT NOT NULL DEFAULT '',
     CHECK ((kind IS NULL) = (category_id IS NULL))
   );
   CREATE INDEX articles_category ON articles(category_id);
   CREATE TABLE article_versions (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
     author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
     created_at TEXT NOT NULL,
     draft_id INTEGER UNIQUE,
     kind TEXT NOT NULL CHECK (kind IN ('explanation', 'howto')),
     title TEXT NOT NULL,
     also_called TEXT NOT NULL,
     doc TEXT NOT NULL CHECK (json_valid(doc))
   );
   CREATE INDEX article_versions_article ON article_versions(article_id, id);
   CREATE INDEX article_versions_author ON article_versions(author_id);
   CREATE TABLE article_drafts (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     article_id INTEGER REFERENCES articles(id) ON DELETE SET NULL,
     base_version_id INTEGER REFERENCES article_versions(id) ON DELETE SET NULL,
     category_id INTEGER REFERENCES handbook_categories(id) ON DELETE SET NULL,
     kind TEXT NOT NULL CHECK (kind IN ('explanation', 'howto')),
     title TEXT NOT NULL,
     also_called TEXT NOT NULL,
     saved_at TEXT NOT NULL,
     doc TEXT NOT NULL CHECK (json_valid(doc)),
     UNIQUE (user_id, article_id)
   );
   CREATE INDEX article_drafts_article ON article_drafts(article_id);
   CREATE INDEX article_drafts_base ON article_drafts(base_version_id);
   CREATE INDEX article_drafts_category ON article_drafts(category_id);
   CREATE TABLE article_checks (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
     user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
     at TEXT NOT NULL,
     problem TEXT,
     repaired_at TEXT,
     CHECK (repaired_at IS NULL OR problem IS NOT NULL)
   );
   CREATE INDEX article_checks_article ON article_checks(article_id, id);
   CREATE INDEX article_checks_user ON article_checks(user_id);
   CREATE TABLE article_pictures (
     attachment_id TEXT NOT NULL REFERENCES attachments(id),
     version_id INTEGER REFERENCES article_versions(id) ON DELETE CASCADE,
     draft_id INTEGER REFERENCES article_drafts(id) ON DELETE CASCADE,
     CHECK ((version_id IS NULL) != (draft_id IS NULL))
   );
   CREATE INDEX article_pictures_attachment ON article_pictures(attachment_id);
   CREATE UNIQUE INDEX article_pictures_version ON article_pictures(version_id, attachment_id);
   CREATE UNIQUE INDEX article_pictures_draft ON article_pictures(draft_id, attachment_id);
   CREATE TABLE links (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     category_id INTEGER NOT NULL REFERENCES handbook_categories(id),
     article_id INTEGER REFERENCES articles(id) ON DELETE SET NULL,
     name TEXT NOT NULL,
     url TEXT NOT NULL,
     purpose TEXT NOT NULL,
     also_called TEXT NOT NULL,
     only_here INTEGER NOT NULL CHECK (only_here IN (0, 1)),
     changed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
     changed_at TEXT
   );
   CREATE INDEX links_category ON links(category_id);
   CREATE INDEX links_article ON links(article_id);
   CREATE INDEX links_changed_by ON links(changed_by);`,
];
