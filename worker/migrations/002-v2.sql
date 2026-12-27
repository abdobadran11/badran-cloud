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
