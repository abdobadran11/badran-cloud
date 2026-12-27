PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS orgs(id TEXT PRIMARY KEY,name TEXT NOT NULL,root TEXT);
CREATE TABLE IF NOT EXISTS members(id TEXT PRIMARY KEY,org TEXT NOT NULL REFERENCES orgs(id),name TEXT NOT NULL,code_hash TEXT UNIQUE NOT NULL,active INTEGER NOT NULL DEFAULT 1,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,member TEXT,role TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS oauth_states(hash TEXT PRIMARY KEY,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS config(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS folders(id TEXT PRIMARY KEY,org TEXT NOT NULL REFERENCES orgs(id),parent TEXT NOT NULL,name TEXT NOT NULL,drive_id TEXT,created INTEGER NOT NULL,UNIQUE(org,parent,name));
CREATE TABLE IF NOT EXISTS uploads(id TEXT PRIMARY KEY,org TEXT NOT NULL REFERENCES orgs(id),member TEXT NOT NULL,folder TEXT NOT NULL,name TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,session TEXT,offset INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL,drive_id TEXT,created INTEGER NOT NULL,updated INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS uploads_member ON uploads(member,created);
CREATE INDEX IF NOT EXISTS uploads_org ON uploads(org,created);
-- Additive V2 migration; safe to apply while the V1 Worker continues serving.
CREATE TABLE IF NOT EXISTS device_sessions(
  hash TEXT PRIMARY KEY, member TEXT NOT NULL, role TEXT NOT NULL,
  label TEXT NOT NULL, created INTEGER NOT NULL, last_seen INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS device_sessions_member ON device_sessions(member,last_seen);
CREATE TABLE IF NOT EXISTS member_policies(
  member TEXT PRIMARY KEY REFERENCES members(id), quota_bytes INTEGER,
  allowed_paths TEXT NOT NULL DEFAULT '[]', updated INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS upload_meta(
  id TEXT PRIMARY KEY REFERENCES uploads(id), member TEXT NOT NULL,
  request_key TEXT, fingerprint TEXT, UNIQUE(member,request_key)
);
CREATE INDEX IF NOT EXISTS upload_meta_fingerprint ON upload_meta(fingerprint);
CREATE TABLE IF NOT EXISTS audit_log(
  id TEXT PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL,
  target TEXT NOT NULL, detail TEXT NOT NULL, created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_log_created ON audit_log(created);
CREATE INDEX IF NOT EXISTS uploads_status_updated ON uploads(status,updated);
-- Additive; V2 tables, accounts, sessions and uploads untouched.
CREATE TABLE IF NOT EXISTS push_subscriptions(
 session TEXT PRIMARY KEY, endpoint_hash TEXT NOT NULL UNIQUE,
 subscription TEXT NOT NULL, updated INTEGER NOT NULL, last_test INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS push_subscriptions_updated ON push_subscriptions(updated);
