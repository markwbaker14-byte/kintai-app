# Web Attendance App — Design Spec

Date: 2026-06-06
Status: Approved (design), pending spec review → implementation plan
Supersedes the LINE front-end as the primary interface (see "Migration from the LINE version").

## 1. Purpose & context

A casual / auxiliary attendance tracker for a a small-business client. Staff tap **出勤 (clock-in)** /
**退勤 (clock-out)** once; taps are recorded and exported as monthly CSV. The client decided
against operating a LINE Official Account, so the interface becomes a **web app** instead of a
LINE rich menu. The Cloudflare D1 backend, JST handling, session pairing, and CSV export are
reused.

**This is not payroll-grade.** Data is self-reported taps. With the wage/commute addition (§8) the
CSV now shows a *pay estimate* ("支給目安"), but it deliberately does not deduct breaks, compute
overtime/late-night premiums, round time, or track wage history. It must not be treated as an
objective labor-time or payroll record. If it ever becomes the basis for actual pay, the premise
changes and the system must be redesigned.

## 2. Goals / non-goals

**Goals**
- One-tap clock-in/out from a staff member's own phone, via a personal secret URL.
- A token-protected admin page the client operates themselves (add staff → issue link, list, CSV).
- Monthly CSV: per-session detail + per-person monthly totals, including 時給/交通費 and a 支給目安.
- Zero-dependency Worker, single deployment, single D1 database. Month-0 cost ≈ ¥0.

**Non-goals (retained from the original scope)**
- Breaks/休憩, overtime, legal-compliance, time rounding, wage history.
- Anti-spoofing, location restriction, passwords/real auth.
- Push/reminders. Manager dashboard beyond the minimal admin page.

## 3. Architecture

Single Cloudflare Worker + one D1 database (binding `DB`). LINE-specific code (webhook, HMAC
signature, reply) is removed and replaced with web routes. Pure logic (time, session pairing,
CSV, money) is isolated into modules so it stays unit-testable without the Worker runtime.

- Pages are **server-rendered HTML**. The punch action is the only interactive piece: a small
  `fetch` POST that returns JSON, and the page updates in place (no framework, no full reload).
- Worker renamed `line-kintai` → **`kintai`** (no longer LINE).

## 4. Data model (D1)

Nothing is deployed yet, so the schema is redesigned cleanly (no LINE `line_user_id`).

```sql
CREATE TABLE employees (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,  -- stable internal id (history key)
  token        TEXT UNIQUE NOT NULL,               -- secret in the personal URL (~22-char base64url)
  name         TEXT NOT NULL,
  hourly_wage  INTEGER,                             -- yen; NULL = wage/amount left blank
  commute_type TEXT CHECK (commute_type IN ('daily','monthly')),
  commute_fee  INTEGER,                             -- yen; interpreted per commute_type
  active       INTEGER NOT NULL DEFAULT 1,          -- soft-disable; keeps history
  created_at   TEXT NOT NULL                        -- UTC ISO8601
);

CREATE TABLE punches (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL,                     -- FK → employees.id (NOT token: survives reissue)
  type        TEXT NOT NULL CHECK (type IN ('in','out')),
  punched_at  TEXT NOT NULL,                        -- UTC ISO8601 (server time at punch)
  jst_date    TEXT NOT NULL                         -- YYYY-MM-DD in JST, grouping key
);

CREATE INDEX idx_punches_emp_date ON punches (employee_id, jst_date);
CREATE INDEX idx_punches_date     ON punches (jst_date);
```

- **Append-only** retained: no current-state column. Double-taps / forgot-out surface at export
  time as session statuses, never corrupt state.
- Punches reference `employee_id`, so reissuing a leaked token does not orphan history.

## 5. Routes

**Staff**
- `GET /p/:token` — render the punch page (name, today's status, recent records, 出勤/退勤 buttons).
  Invalid/inactive token → friendly HTML error page.
- `POST /api/punch` — body `{ token, action: "in" | "out" }`. Validate token → active employee,
  record a punch using **server time** (`Date.now()`), return JSON `{ ok, label, today, recent }`
  so the page updates in place.

**Admin (client-operated)**
- `GET /admin?key=ADMIN_TOKEN` — staff list (name, copyable personal link, active state),
  add-employee form (name, 時給, 交通費区分, 交通費額), and the month picker → CSV link.
- `POST /admin/employees` — `{ key, name, hourly_wage?, commute_type?, commute_fee? }` → create,
  generate token, return the personal link.
- `POST /admin/employees/:id` — `{ key, ... }` → update name/wage/commute/active.
- `POST /admin/employees/:id/reissue` — `{ key }` → generate a new token (leak recovery); history
  stays (keyed on `id`).
- `GET /export?key=ADMIN_TOKEN&month=YYYY-MM&view=both|detail|summary` — CSV (§8). Default `both`.

**Auth / secrets**
- `DB` (D1 binding).
- `ADMIN_TOKEN` (Worker secret) gates `/admin*` **and** `/export` — a single token (the separate
  `EXPORT_TOKEN` is dropped). Passed via `?key=`; same query-string-in-logs tradeoff already
  accepted for export. Can be upgraded to a header / Basic Auth later if exposure grows.

## 6. Identity & links

- Token = 16 random bytes via `crypto.getRandomValues` → base64url (~22 chars), unguessable.
- Personal link `https://<host>/p/<token>`; staff add it to the home screen.
- No password, no anti-spoofing (consistent with the auxiliary use case). Anyone with the link
  can punch as that person; acceptable, same posture as the export token.
- Leak recovery: admin reissues the token; old link 404s, history preserved.
- Hosting: start on `<worker>.workers.dev` (¥0). Optional custom domain later (nicer URL, ~¥1.5k/yr).

## 7. Punch flow

1. Staff opens `/p/:token`. Server looks up the employee, computes **today's state** from today's
   JST punches, renders name + state + recent records + both buttons.
2. Staff taps 出勤 or 退勤 → `fetch POST /api/punch`.
3. Server validates, inserts a punch (`punched_at` = now, `jst_date` via `jstParts`), append-only.
4. Server returns updated today/recent + a confirmation label ("出勤を記録しました（6/06 09:01）").
5. Page shows a confirmation toast and updates state/records in place.

- **Both buttons are always enabled** (static-menu design decision); the server records whatever
  is tapped. Today's state ("未打刻 / 出勤中（09:01〜）") is shown for guidance only, never blocks.
- Accidental double-submit: the tapped button is briefly disabled (client debounce). Genuine
  double punches remain tolerated (append-only) and surface at export.

## 8. Wage, commute & CSV

Per-person `hourly_wage`, `commute_type` ('daily'|'monthly'), `commute_fee` set on the admin page.

`GET /export?...&month=YYYY-MM&view=both|detail|summary` (default `both`). UTF-8 BOM retained so
Excel opens it cleanly. First line is a caveat:
`※ 支給目安は休憩・残業・割増を考慮しない概算で、正式な給与計算ではありません。`

**【明細】 detail — one row per session**
`氏名, 日付, 出勤, 退勤, 実働時間, 時給, 支給目安, 状態`

**【月次合計】 monthly totals — one row per person**
`氏名, 出勤日数, 合計実働時間, 時給, 支給目安(勤務), 交通費区分, 交通費(単価), 交通費合計, 合計支給目安`

`view=both` stacks the two tables (detail block, blank line, totals block) in one file.

**Calculation rules (made explicit to remove ambiguity)**
- Session pay estimate = `round(実働時間_hours × 時給)`. Incomplete sessions (打刻漏れ) → blank.
- **出勤日数** = count of distinct `jst_date` with ≥1 punch (an attended day, even if punch-incomplete).
- 合計実働時間 = sum of completed-session hours. 支給目安(勤務) = `round(合計実働時間 × 時給)`.
- 交通費合計 = `daily` → `出勤日数 × 交通費`; `monthly` → `交通費` if 出勤日数 ≥ 1 else `0`.
- **合計支給目安** = 支給目安(勤務) + 交通費合計.
- A punch-漏れ day counts toward 交通費 (attended) but contributes ¥0 work pay and is visible via
  `状態`, preventing silent miscounts.
- If `hourly_wage` is NULL: 時給/支給目安 columns are blank; 交通費 still computes if set.

## 9. Error handling

- Invalid/inactive token: `/p/:token` → friendly error page; `/api/punch` → 401 JSON; page shows
  a retry-able error. Append-only means a failed insert leaves no row, so retry is always safe.
- `action` not in {in,out} → 400.
- Wrong `ADMIN_TOKEN` → 401.
- D1 failure → 500, logged; user sees "記録できませんでした。もう一度お試しください".
- All date/time conversion goes through `jstParts` (single source of truth).

## 10. Code structure

```
src/
  index.js          — Worker: route dispatch, request handling
  lib/time.js       — jstParts, pad2 (pure, unit-tested)
  lib/sessions.js   — pairSessions, session, toCsv, csvCell (pure, unit-tested)
  lib/money.js      — per-session amount + monthly totals (pure, unit-tested)
  lib/token.js      — token generation/validation (pure where possible)
  db.js             — D1 queries (employees, punches)
  views.js          — HTML rendering (punch page, admin page, error page)
```

LINE-only code removed: webhook, `verifySignature`, base64/timingSafeEqual, `reply`, `parseAction`,
and the LINE-specific employee/punch helpers.

## 11. Testing

- Keep & adapt the existing pure-logic tests (`jstParts`, `pairSessions`, `toCsv`) to the new
  module paths and `employee_id` grouping.
- Add unit tests: token format, `action` validation, today-state derivation from punches,
  money rules (session amount, 出勤日数, 交通費 daily vs monthly, totals), CSV detail+summary shape.
- D1 / route-level runtime tests need miniflare / `wrangler dev` (not yet set up) — tracked as a
  follow-up. v1 ships with pure-logic unit tests + a manual live test.

## 12. Migration from the LINE version

- D1 was never created/deployed, so the schema change is free (no migration of live data).
- Reusable as-is: `jstParts`, `pairSessions`/`toCsv` logic, the export concept.
- Removed: all LINE Messaging API surface. The existing `richmenu/` assets and `src/index.js`
  LINE webhook become dead for the web app; keep them archived in-repo for reference (the client
  could still revisit LINE later) but they are out of the deployed Worker.

## 13. Open questions / deferred

- Custom domain vs `workers.dev` — defer; start free.
- Wage history (raises mid-month) — out of scope; current single wage only. Revisit only if needed.
- Per-person monthly totals as a separate spreadsheet/sheet vs stacked CSV — stacked for v1.
- Runtime (D1/route) test harness via miniflare — recommended early follow-up.
