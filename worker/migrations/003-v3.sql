-- Additive; V2 tables, accounts, sessions and uploads untouched.
CREATE TABLE IF NOT EXISTS push_subscriptions(
 session TEXT PRIMARY KEY, endpoint_hash TEXT NOT NULL UNIQUE,
 subscription TEXT NOT NULL, updated INTEGER NOT NULL, last_test INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS push_subscriptions_updated ON push_subscriptions(updated);
