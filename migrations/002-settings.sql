-- Key/value settings; row key='admin_key' holds the rotatable admin URL key.
-- While the row is absent, env.ADMIN_TOKEN authenticates (bootstrap/recovery).
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
