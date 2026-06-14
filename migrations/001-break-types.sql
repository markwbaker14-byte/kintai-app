-- Widen punches.type to allow 'break' / 'break_cancel'. SQLite cannot ALTER a CHECK
-- constraint, so rebuild the table. This version is NON-DESTRUCTIVE: it preserves any
-- existing rows by copying them into the rebuilt table (safe whether the table is empty
-- or already holds data). Apply once: wrangler d1 execute kintai --remote --file=…
ALTER TABLE punches RENAME TO punches_old;

CREATE TABLE punches (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL,
  type        TEXT NOT NULL CHECK (type IN ('in','out','break','break_cancel')),
  punched_at  TEXT NOT NULL,
  jst_date    TEXT NOT NULL
);

INSERT INTO punches (id, employee_id, type, punched_at, jst_date)
  SELECT id, employee_id, type, punched_at, jst_date FROM punches_old;

DROP TABLE punches_old;

CREATE INDEX IF NOT EXISTS idx_punches_emp_date ON punches (employee_id, jst_date);
CREATE INDEX IF NOT EXISTS idx_punches_date ON punches (jst_date);
