# Break (休憩) Feature — Design Spec

Date: 2026-06-06
Increment on the deployed `kintai` web app (see `2026-06-06-web-attendance-app-design.md`).
Status: Approved (design), pending spec review → implementation plan.

## 1. Context & scope note

Breaks were originally **out of scope** — the "not payroll-grade" framing rested partly on *not*
deducting breaks. This adds a **one-button 30-minute break declaration** with deduction from worked
time. The positioning stays **auxiliary / estimate**: still no overtime, late-night premium, or time
rounding — only *self-declared* breaks are deducted. The CSV caveat is updated to say so.

## 2. Model (decided)

- **Fixed 30 minutes per declaration, additive.** One tap of 「休憩30分」 adds 30 min to that JST
  day's break total; two taps = 60 min.
- **Undo:** a 「休憩を取り消す」 button removes one break (30 min) for the day, append-only-preserving.
- **実働時間 = (退勤 − 出勤) − 休憩合計**, floored at 0.

## 3. Data model & migration

Reuse the existing `punches` table (no new table). Add two `type` values:
- `break` — one 30-minute break declaration.
- `break_cancel` — an undo of one break.

```sql
-- punches.type CHECK becomes:
type TEXT NOT NULL CHECK (type IN ('in','out','break','break_cancel'))
```

- **Net breaks** per `(employee_id, jst_date)` = `max(0, count(break) − count(break_cancel)) × 30` min.
- Both new types are append-only rows with `punched_at` (server time) + `jst_date`, exactly like in/out.
- **Migration:** the deployed `punches` table currently has `CHECK IN ('in','out')` and is **empty**
  (test data was wiped). SQLite cannot `ALTER` a CHECK, so the deployed table is **recreated**
  (`DROP TABLE punches; CREATE TABLE … (new CHECK); CREATE INDEX …`) — safe because it holds no rows.
  `schema.sql` is updated for fresh installs. Provide the migration as `migrations/001-break-types.sql`
  applied via `wrangler d1 execute --remote`.

## 4. Staff page (`/p/:token`)

- Add two controls below 出勤/退勤: a **「休憩30分」** button (distinct color) and a smaller
  **「休憩を取り消す」**.
- Show **「本日の休憩：N分（M回）」**, updated after each tap.
- All buttons always enabled (consistent with the static-button design). A break declared on a day with
  no work simply has nothing to deduct.

`POST /api/punch` body `action` ∈ **{in, out, break, break_cancel}**:
- `break` → record a break row (server time); respond `{ ok, label: "休憩30分を記録しました（本日 合計N分）", breakText, stateText }`.
- `break_cancel` → **only if today's net breaks > 0**; otherwise a **no-op** returning
  `{ ok:true, label:"本日の休憩はありません", breakText, stateText }` **without writing a row** (avoids
  accumulating useless cancel rows). When net > 0, write a `break_cancel` row and respond with the
  updated total.
- `action` not in the set → 400. Invalid/inactive token → 401.

## 5. Calculation (report / export)

- `pairSessions` already pairs only `in`/`out` and naturally **ignores** `break`/`break_cancel` rows.
- Per `(employee_id, jst_date)`: `netBreakMin = max(0, breaks − cancels) × 30`.
- **Deduct day breaks from that day's complete sessions in time order**, each floored at 0, cascading
  the remainder to the next session:
  ```
  remaining = netBreakMin
  for each complete session that day (by punched_at):
    deduct = min(session.rawMinutes, remaining)
    session.workedMinutes = session.rawMinutes − deduct
    session.breakMinutes  = deduct
    remaining −= deduct
  ```
  For the common one-session/day case this is simply `worked = session − breaks`.
- **Detail row:** 実働 = `workedMinutes`, 支給目安 = `round(workedMinutes/60 × 時給)`, new **休憩(分)** =
  `session.breakMinutes`.
- **Monthly totals:** 休憩合計(分) = `Σ session.breakMinutes`; 合計実働 = `Σ workedMinutes`;
  支給目安(勤務) = `round(Σ workedMinutes/60 × 時給)`.
- **Attendance fix (correctness):** 出勤日数 = distinct `jst_date` with **≥1 `in`/`out` punch**
  (break-only days are NOT counted, so a stray break never triggers 交通費).

## 6. CSV changes

First line (caveat, updated):
`※ 支給目安は申告された休憩のみ反映した概算で、残業・割増・時間まるめは考慮しません。正式な給与計算ではありません。`

- **【明細】** `氏名, 日付, 出勤, 退勤, 休憩(分), 実働時間, 時給, 支給目安, 状態`
- **【月次合計】** `氏名, 出勤日数, 休憩合計(分), 合計実働時間, 時給, 支給目安(勤務), 交通費区分, 交通費(単価), 交通費合計, 合計支給目安`

UTF-8 BOM and `view=both|detail|summary` unchanged.

## 7. Files touched

- `schema.sql` — expand CHECK; `migrations/001-break-types.sql` — recreate deployed table.
- `src/lib/sessions.js` — `deriveTodayState` computes the in/out state **and** today's net break
  minutes/count; add `netBreakMinutes(dayPunches)` helper.
- `src/lib/report.js` — cascade break deduction, new columns, attendance counts in/out only.
- `src/lib/csv.js` — add the 休憩 columns to both headers + rows; updated caveat.
- `src/index.js` — `action` whitelist + break / break_cancel handling + response fields.
- `src/views.js` — 休憩30分 + 取り消す buttons, 本日の休憩 display, client JS to post + update.
- Tests across the above.

## 8. Testing

- **Unit:** `netBreakMinutes` (with cancels, 0 floor); cascade deduction (single session, multi-session,
  breaks > worked → floor 0); `deriveTodayState` with breaks present (state from last in/out only);
  report columns + attendance excludes break-only days; csv headers/rows.
- **Integration (miniflare D1):** `/api/punch` break records; `break_cancel` decrements; `break_cancel`
  no-op when net 0 (no row written); `/export` reflects break deduction in detail + summary.
- All existing tests stay green (column additions update existing CSV/report assertions).

## 9. Edge cases

- `break_cancel` with net 0 → no-op, no row, friendly message.
- Break on a no-work day → no complete session to deduct from; 出勤日数 not incremented.
- Breaks exceeding worked time → worked floored at 0 (never negative; excess is simply not deducted further).
- Multiple sessions/day → cascade rule above.

## 10. Out of scope (unchanged)

Overtime, 深夜割増, time rounding, start/stop break timer, punch-time correction UI, wage history.
