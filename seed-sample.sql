-- ─────────────────────────────────────────────────────────────────────────
-- Sample seed data — for LOCAL development / demo ONLY.
-- Contains NO real personal data (names, wages, tokens are all fictional).
--
-- Apply locally (Miniflare D1) after the schema:
--   npx wrangler d1 execute kintai --local --file=schema.sql
--   npx wrangler d1 execute kintai --local --file=seed-sample.sql
--
-- Then run `npx wrangler dev` and open:
--   staff punch page : /p/sample-token-0001
--   admin console    : /admin?key=demo-admin-key
-- ─────────────────────────────────────────────────────────────────────────

INSERT INTO employees (token, name, hourly_wage, commute_type, commute_fee, active, created_at) VALUES
  ('sample-token-0001', '山田 太郎', 1100, 'daily',   500,  1, '2026-06-01T00:00:00Z'),
  ('sample-token-0002', '鈴木 花子', 1200, 'monthly', 9000, 1, '2026-06-01T00:00:00Z'),
  ('sample-token-0003', '佐藤 次郎', 1050, 'daily',   420,  1, '2026-06-01T00:00:00Z');

-- Sample punches. punched_at is UTC; jst_date is the JST (UTC+9) grouping key.
INSERT INTO punches (employee_id, type, punched_at, jst_date) VALUES
  (1, 'in',    '2026-06-02T00:05:00Z', '2026-06-02'),
  (1, 'out',   '2026-06-02T08:30:00Z', '2026-06-02'),  -- ~8.4h worked
  (2, 'in',    '2026-06-02T01:00:00Z', '2026-06-02'),
  (2, 'break', '2026-06-02T04:00:00Z', '2026-06-02'),
  (2, 'out',   '2026-06-02T09:15:00Z', '2026-06-02'),
  (1, 'in',    '2026-06-03T00:00:00Z', '2026-06-03');   -- no clock-out → surfaces as 状態 in CSV

-- Bootstrap an admin key directly in settings so /admin?key=... works locally
-- without the wrangler-secret ADMIN_TOKEN flow. Demo value only — never reuse in prod.
INSERT INTO settings (key, value) VALUES ('admin_key', 'demo-admin-key');
