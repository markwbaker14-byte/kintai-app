-- Append-only punch log; no current-state column. Web-app schema (no LINE user id).
CREATE TABLE IF NOT EXISTS employees (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  token        TEXT UNIQUE NOT NULL,           -- secret in the personal URL
  name         TEXT NOT NULL,
  hourly_wage  INTEGER,                          -- yen; NULL = unset
  commute_type TEXT CHECK (commute_type IN ('daily','monthly')),
  commute_fee  INTEGER,                          -- yen; per commute_type
  active       INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL                     -- UTC ISO8601
);

CREATE TABLE IF NOT EXISTS punches (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL,                  -- FK -> employees.id
  type        TEXT NOT NULL CHECK (type IN ('in','out','break','break_cancel')),
  punched_at  TEXT NOT NULL,                     -- UTC ISO8601 (server time)
  jst_date    TEXT NOT NULL                      -- YYYY-MM-DD in JST (grouping key)
);

CREATE INDEX IF NOT EXISTS idx_punches_emp_date ON punches (employee_id, jst_date);
CREATE INDEX IF NOT EXISTS idx_punches_date ON punches (jst_date);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL                              -- admin_key: current admin URL key
);
