-- Additive, idempotent; legacy accounts, sessions and Drive files are untouched.
CREATE TABLE IF NOT EXISTS v4_google_identities(
 subject_hash TEXT PRIMARY KEY, email TEXT NOT NULL, display_name TEXT NOT NULL,
 member TEXT UNIQUE REFERENCES members(id), status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','deleted')),
 created INTEGER NOT NULL, updated INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS v4_oauth_tickets(
 hash TEXT PRIMARY KEY, kind TEXT NOT NULL, payload TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS v4_oauth_expiry ON v4_oauth_tickets(expires);
CREATE TABLE IF NOT EXISTS v4_deleted_members(member TEXT PRIMARY KEY REFERENCES members(id), deleted_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS v4_permissions(member TEXT PRIMARY KEY REFERENCES members(id), role TEXT NOT NULL CHECK(role IN ('uploader','photographer','editor','reviewer','coordinator')));
CREATE TABLE IF NOT EXISTS v4_events(
 id TEXT PRIMARY KEY, org TEXT NOT NULL REFERENCES orgs(id), title TEXT NOT NULL,
 day TEXT NOT NULL, path TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL, UNIQUE(org,path)
);
CREATE TABLE IF NOT EXISTS v4_tasks(
 id TEXT PRIMARY KEY, event TEXT NOT NULL REFERENCES v4_events(id), member TEXT NOT NULL REFERENCES members(id),
 instructions TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('assigned','submitted','approved','redo')), note TEXT NOT NULL DEFAULT '', updated INTEGER NOT NULL, UNIQUE(event,member)
);
CREATE INDEX IF NOT EXISTS v4_tasks_member ON v4_tasks(member,updated);
CREATE TABLE IF NOT EXISTS v4_reviews(
 upload TEXT PRIMARY KEY REFERENCES uploads(id), state TEXT NOT NULL CHECK(state IN ('approved','rejected','redo')), note TEXT NOT NULL, actor TEXT NOT NULL, updated INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS v4_shares(
 id TEXT PRIMARY KEY, upload TEXT NOT NULL REFERENCES uploads(id), recipient TEXT NOT NULL REFERENCES members(id),
 expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS v4_shares_recipient ON v4_shares(recipient,expires);
