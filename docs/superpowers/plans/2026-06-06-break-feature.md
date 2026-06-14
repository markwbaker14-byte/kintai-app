# Break (休憩) Feature Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a one-button 30-minute break declaration (with undo) that deducts from worked time and flows into the CSV.

**Architecture:** Breaks are append-only `punches` rows of new types `break` / `break_cancel`. Net breaks per employee-day = `max(0, breaks − cancels) × 30` min, deducted from that day's sessions (time-ordered cascade) in the report layer. The staff page gets 「休憩30分」 + 「休憩を取り消す」 buttons and a live 本日の休憩 display.

**Tech Stack:** Cloudflare Workers + D1, vitest + @cloudflare/vitest-pool-workers (already set up). Work on branch `feature/breaks`. Windows; Bash tool for git/`npx vitest`.

Reference spec: `docs/superpowers/specs/2026-06-06-break-feature-design.md`. Current suite: 64 tests green.

## File structure

- `schema.sql` — expand `punches.type` CHECK to include `break`,`break_cancel`.
- `migrations/001-break-types.sql` — recreate the (empty) deployed `punches` table with the new CHECK.
- `src/lib/breaks.js` — NEW: `netBreakMinutes(dayPunches)`, `deductBreaks(sessions, breakMin)` (pure).
- `src/lib/sessions.js` — `deriveTodayState` computes state from in/out only + adds `breakMin`/`breakCount`.
- `src/lib/report.js` — cascade break deduction, new break columns, attendance counts in/out-only.
- `src/lib/csv.js` — add 休憩 columns to detail+summary headers/rows; update caveat.
- `src/views.js` — `breakText(state)` helper; punch page gets break buttons + 本日の休憩 display; handler updates both pills.
- `src/index.js` — `action` whitelist incl. break/break_cancel; break handling; response adds `breakText`.
- Tests across all of the above.

**Data shapes (keep consistent):**
- punch row: `{ employee_id, name, type: 'in'|'out'|'break'|'break_cancel', punched_at, jst_date }`
- `deductBreaks` returns, aligned to input sessions: `{ workedHours: number|null, breakMinutes: number }`
- `deriveTodayState` returns: `{ kind:'none'|'in'|'out', since?, at?, breakMin, breakCount }`
- detail row adds `breakText`; summary row adds `breakText`.

---

### Task 1: Schema + migration + break-insert test

**Files:** Modify `schema.sql`; Create `migrations/001-break-types.sql`; Modify `test/integration/db.test.js`.

- [ ] **Step 1: Write the failing test** — append to `test/integration/db.test.js`:

```js
describe("break punches", () => {
  it("accepts break and break_cancel types", async () => {
    const e = await db.createEmployee(env.DB, { token: "tb", name: "B" });
    await db.recordPunch(env.DB, { employee_id: e.id, type: "break", punched_at: "2026-06-06T01:00:00.000Z", jst_date: "2026-06-06" });
    await db.recordPunch(env.DB, { employee_id: e.id, type: "break_cancel", punched_at: "2026-06-06T01:05:00.000Z", jst_date: "2026-06-06" });
    const rows = await db.getPunchesOnDate(env.DB, e.id, "2026-06-06");
    expect(rows.map((r) => r.type)).toEqual(["break", "break_cancel"]);
  });
});
```

- [ ] **Step 2: Run → fail**

Run: `npx vitest run test/integration/db.test.js`
Expected: FAIL — the current CHECK rejects `break` (`CHECK constraint failed`).

- [ ] **Step 3: Update `schema.sql`** — change the punches `type` CHECK line to:

```sql
  type        TEXT NOT NULL CHECK (type IN ('in','out','break','break_cancel')),
```

(Leave the rest of `schema.sql` unchanged.)

- [ ] **Step 4: Create `migrations/001-break-types.sql`** (recreates the empty deployed table):

```sql
-- The deployed punches table has CHECK IN ('in','out') and is empty.
-- SQLite cannot ALTER a CHECK constraint, so recreate the table.
DROP TABLE IF EXISTS punches;
CREATE TABLE punches (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL,
  type        TEXT NOT NULL CHECK (type IN ('in','out','break','break_cancel')),
  punched_at  TEXT NOT NULL,
  jst_date    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_punches_emp_date ON punches (employee_id, jst_date);
CREATE INDEX IF NOT EXISTS idx_punches_date ON punches (jst_date);
```

- [ ] **Step 5: Run → pass**

Run: `npx vitest run test/integration/db.test.js`
Expected: PASS (the test helper re-applies `schema.sql`, picking up the new CHECK).

- [ ] **Step 6: Commit**

```bash
git add schema.sql migrations/001-break-types.sql test/integration/db.test.js
git commit -m "feat: allow break/break_cancel punch types (schema + migration)"
```

---

### Task 2: `lib/breaks.js` — net break minutes + cascade deduction

**Files:** Create `src/lib/breaks.js`, `test/unit/breaks.test.js`.

- [ ] **Step 1: Write the failing test** `test/unit/breaks.test.js`:

```js
import { describe, it, expect } from "vitest";
import { netBreakMinutes, deductBreaks } from "../../src/lib/breaks.js";

const p = (type) => ({ type });

describe("netBreakMinutes", () => {
  it("counts 30 min per break", () => expect(netBreakMinutes([p("break"), p("break")])).toBe(60));
  it("subtracts cancels", () => expect(netBreakMinutes([p("break"), p("break"), p("break_cancel")])).toBe(30));
  it("floors at 0", () => expect(netBreakMinutes([p("break_cancel")])).toBe(0));
  it("ignores in/out", () => expect(netBreakMinutes([p("in"), p("out"), p("break")])).toBe(30));
});

describe("deductBreaks", () => {
  it("deducts from a single session", () => {
    const r = deductBreaks([{ hours: 8 }], 60); // 480min - 60 = 420 = 7h
    expect(r).toEqual([{ workedHours: 7, breakMinutes: 60 }]);
  });
  it("cascades across sessions in order", () => {
    const r = deductBreaks([{ hours: 0.5 }, { hours: 8 }], 60); // 30 + 30 from next
    expect(r[0]).toEqual({ workedHours: 0, breakMinutes: 30 });
    expect(r[1]).toEqual({ workedHours: 7.5, breakMinutes: 30 });
  });
  it("floors worked at 0 when breaks exceed worked", () => {
    const r = deductBreaks([{ hours: 0.25 }], 60); // 15min worked, 60 break -> 0, only 15 deducted
    expect(r).toEqual([{ workedHours: 0, breakMinutes: 15 }]);
  });
  it("leaves incomplete sessions (null hours) untouched", () => {
    const r = deductBreaks([{ hours: null }], 30);
    expect(r).toEqual([{ workedHours: null, breakMinutes: 0 }]);
  });
});
```

- [ ] **Step 2: Run → fail**

Run: `npx vitest run test/unit/breaks.test.js`
Expected: FAIL (module missing).

- [ ] **Step 3: Implement** `src/lib/breaks.js`:

```js
const UNIT_MIN = 30;

export function netBreakMinutes(dayPunches) {
  let n = 0;
  for (const p of dayPunches) {
    if (p.type === "break") n++;
    else if (p.type === "break_cancel") n--;
  }
  return Math.max(0, n) * UNIT_MIN;
}

// Deduct `breakMin` from complete sessions (hours != null) in order, cascading the
// remainder. Returns a parallel array of { workedHours, breakMinutes } aligned to `sessions`.
export function deductBreaks(sessions, breakMin) {
  let remaining = breakMin;
  return sessions.map((s) => {
    if (s.hours == null) return { workedHours: null, breakMinutes: 0 };
    const rawMin = Math.round(s.hours * 60);
    const deduct = Math.min(rawMin, remaining);
    remaining -= deduct;
    return { workedHours: (rawMin - deduct) / 60, breakMinutes: deduct };
  });
}
```

- [ ] **Step 4: Run → pass**

Run: `npx vitest run test/unit/breaks.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/breaks.js test/unit/breaks.test.js
git commit -m "feat: add lib/breaks (net break minutes + cascade deduction)"
```

---

### Task 3: `sessions.js` — `deriveTodayState` uses in/out only + adds break totals

**Files:** Modify `src/lib/sessions.js`, `test/unit/sessions.test.js`.

- [ ] **Step 1: Write the failing test** — append to `test/unit/sessions.test.js` a new describe:

```js
import { netBreakMinutes } from "../../src/lib/breaks.js"; // ensure import exists (or rely on sessions)

describe("deriveTodayState with breaks", () => {
  const iso = (s) => new Date(Date.parse(s)).toISOString();
  const row = (type, s) => ({ employee_id: 1, name: "X", type, punched_at: iso(s), jst_date: s.slice(0,10) });
  it("derives kind from the last in/out, not a later break", () => {
    const st = deriveTodayState([row("in","2026-06-06T00:01:00Z"), row("break","2026-06-06T03:00:00Z")]);
    expect(st.kind).toBe("in");
    expect(st.since).toBe("09:01");
    expect(st.breakMin).toBe(30);
    expect(st.breakCount).toBe(1);
  });
  it("reports zero breaks when none", () => {
    const st = deriveTodayState([row("in","2026-06-06T00:01:00Z")]);
    expect(st.breakMin).toBe(0);
    expect(st.breakCount).toBe(0);
  });
});
```

- [ ] **Step 2: Run → fail**

Run: `npx vitest run test/unit/sessions.test.js`
Expected: FAIL (`breakMin` undefined; and currently a trailing break would make kind "out").

- [ ] **Step 3: Implement** — in `src/lib/sessions.js`, add the import at the top and replace `deriveTodayState`:

Add near the top (after the existing `import { jstParts } ...`):
```js
import { netBreakMinutes } from "./breaks.js";
```

Replace the whole `deriveTodayState` function with:
```js
// todayPunches: one employee's punches for one jst_date, time-ordered (all types).
export function deriveTodayState(todayPunches) {
  const io = todayPunches.filter((p) => p.type === "in" || p.type === "out");
  const breakMin = netBreakMinutes(todayPunches);
  const breakCount = breakMin / 30;
  let base;
  if (io.length === 0) base = { kind: "none" };
  else {
    const last = io[io.length - 1];
    const t = jstParts(Date.parse(last.punched_at)).time;
    base = last.type === "in" ? { kind: "in", since: t } : { kind: "out", at: t };
  }
  return { ...base, breakMin, breakCount };
}
```

- [ ] **Step 4: Run → pass**

Run: `npx vitest run test/unit/sessions.test.js`
Expected: PASS (existing sessions tests still pass — `pairSessions` unchanged; the earlier deriveTodayState tests still hold since their inputs are in/out only and now also carry `breakMin:0`).

- [ ] **Step 5: Commit**

```bash
git add src/lib/sessions.js test/unit/sessions.test.js
git commit -m "feat: deriveTodayState uses in/out only and reports today's break total"
```

---

### Task 4: `report.js` — break deduction, break columns, attendance fix

**Files:** Modify `src/lib/report.js`, `test/unit/report.test.js`.

- [ ] **Step 1: Write the failing test** — append to `test/unit/report.test.js`:

```js
describe("buildReport with breaks", () => {
  const iso = (s) => new Date(Date.parse(s)).toISOString();
  const pr = (employee_id, type, s, name) => ({ employee_id, name, type, punched_at: iso(s), jst_date: s.slice(0,10) });
  const employees = [{ id: 1, name: "山田 太郎", hourly_wage: 1000, commute_type: "daily", commute_fee: 500 }];
  const rows = [
    pr(1, "in",  "2026-06-02T00:00:00Z", "山田 太郎"), // 09:00
    pr(1, "break", "2026-06-02T03:00:00Z", "山田 太郎"),
    pr(1, "break", "2026-06-02T04:00:00Z", "山田 太郎"), // 60 min break
    pr(1, "out", "2026-06-02T08:00:00Z", "山田 太郎"), // 17:00 -> 8h raw, 7h worked
  ];
  const { detailRows, summaryRows } = buildReport(employees, rows, "2026-06");
  it("detail: worked hours net of break + break column", () => {
    expect(detailRows[0]).toMatchObject({ breakText: "60", hoursText: "7.00", amountText: "7000", status: "OK" });
  });
  it("summary: break total, net worked, amount, commute", () => {
    expect(summaryRows[0]).toMatchObject({
      attendanceDays: 1, breakText: "60", totalHoursText: "7.00",
      workAmountText: "7000", commuteTotalText: "500", grandTotalText: "7500",
    });
  });
  it("break-only day does not count as attendance", () => {
    const r2 = buildReport(employees, [pr(1, "break", "2026-06-03T03:00:00Z", "山田 太郎")], "2026-06");
    expect(r2.summaryRows).toEqual([]); // no in/out, no session, no attendance
  });
});
```

- [ ] **Step 2: Run → fail**

Run: `npx vitest run test/unit/report.test.js`
Expected: FAIL (`breakText` undefined; hours not deducted; break-only day counted).

- [ ] **Step 3: Implement** — replace the body of `src/lib/report.js` with:

```js
import { pairSessions, hoursText } from "./sessions.js";
import { monthlyTotals } from "./money.js";
import { sessionAmount } from "./money.js";
import { netBreakMinutes, deductBreaks } from "./breaks.js";

const yen = (n) => (n == null ? "" : String(n));

export function buildReport(employees, punchRows, month) {
  const sorted = [...punchRows].sort(
    (a, b) => a.employee_id - b.employee_id || a.punched_at.localeCompare(b.punched_at)
  );
  const sessions = pairSessions(sorted);

  // group punches and sessions by employee+date
  const dayPunches = new Map();
  for (const r of sorted) {
    const k = `${r.employee_id}|${r.jst_date}`;
    (dayPunches.get(k) ?? dayPunches.set(k, []).get(k)).push(r);
  }
  const daySessions = new Map();
  for (const s of sessions) {
    const k = `${s.employeeId}|${s.date}`;
    (daySessions.get(k) ?? daySessions.set(k, []).get(k)).push(s);
  }

  // per-session worked/break via cascade deduction
  const result = new Map(); // session obj -> { workedHours, breakMinutes }
  for (const [k, daySess] of daySessions) {
    const brk = netBreakMinutes(dayPunches.get(k) ?? []);
    deductBreaks(daySess, brk).forEach((res, i) => result.set(daySess[i], res));
  }

  const empById = new Map(employees.map((e) => [e.id, e]));

  const detailRows = sessions.map((s) => {
    const emp = empById.get(s.employeeId);
    const wage = emp?.hourly_wage ?? null;
    const r = result.get(s) ?? { workedHours: s.hours, breakMinutes: 0 };
    return {
      name: s.name,
      date: s.date,
      inTime: s.inTime,
      outTime: s.outTime,
      breakText: r.breakMinutes ? String(r.breakMinutes) : "",
      hoursText: hoursText(r.workedHours),
      wageText: yen(wage),
      amountText: yen(sessionAmount(r.workedHours, wage)),
      status: s.status,
    };
  });

  // attendance = distinct dates with >=1 in/out punch (break-only excluded)
  const attendance = new Map();
  for (const r of sorted) {
    if (r.type !== "in" && r.type !== "out") continue;
    (attendance.get(r.employee_id) ?? attendance.set(r.employee_id, new Set()).get(r.employee_id)).add(r.jst_date);
  }

  const summaryRows = employees
    .map((emp) => {
      const empSessions = sessions.filter((s) => s.employeeId === emp.id);
      const days = attendance.get(emp.id)?.size ?? 0;
      if (empSessions.length === 0 && days === 0) return null;
      const adjusted = empSessions.map((s) => ({ hours: result.get(s)?.workedHours ?? s.hours }));
      const totalBreakMin = empSessions.reduce((a, s) => a + (result.get(s)?.breakMinutes ?? 0), 0);
      const t = monthlyTotals(emp, adjusted, days);
      return {
        name: emp.name,
        attendanceDays: t.attendanceDays,
        breakText: totalBreakMin ? String(totalBreakMin) : "",
        totalHoursText: t.totalHours ? t.totalHours.toFixed(2) : "0.00",
        wageText: yen(t.wage),
        workAmountText: yen(t.workAmount),
        commuteType: t.commuteType,
        commuteFeeText: yen(t.commuteFee),
        commuteTotalText: yen(t.commuteTotal),
        grandTotalText: yen(t.grandTotal),
      };
    })
    .filter(Boolean);

  return { detailRows, summaryRows };
}
```

Note: the `(map.get(k) ?? map.set(k, []).get(k)).push(...)` idiom both creates and returns the array. Verify the existing detail tests (no breaks) still pass — with no break rows, `netBreakMinutes` is 0, `deductBreaks` returns `workedHours = s.hours`, `breakText = ""`, so prior assertions on `hoursText`/`amountText` hold.

- [ ] **Step 4: Run → pass**

Run: `npx vitest run test/unit/report.test.js`
Expected: PASS (new + existing).

- [ ] **Step 5: Commit**

```bash
git add src/lib/report.js test/unit/report.test.js
git commit -m "feat: report deducts breaks from worked time; break columns; attendance in/out-only"
```

---

### Task 5: `csv.js` — break columns + updated caveat

**Files:** Modify `src/lib/csv.js`, `test/unit/csv.test.js`.

- [ ] **Step 1: Update the failing test** — in `test/unit/csv.test.js`, update the sample rows and header assertions:

Replace the `detailRows`/`summaryRows` fixtures and the header assertions with:
```js
const detailRows = [{ name: "山田 太郎", date: "2026-06-02", inTime: "09:00", outTime: "17:00", breakText: "60", hoursText: "7.00", wageText: "1000", amountText: "7000", status: "OK" }];
const summaryRows = [{ name: "山田 太郎", attendanceDays: 2, breakText: "60", totalHoursText: "7.00", wageText: "1000", workAmountText: "7000", commuteType: "daily", commuteFeeText: "500", commuteTotalText: "1000", grandTotalText: "8000" }];
```
And update the header assertions inside the "both view" test to:
```js
    expect(lines).toContain("氏名,日付,出勤,退勤,休憩(分),実働時間,時給,支給目安,状態");
    expect(lines).toContain("氏名,出勤日数,休憩合計(分),合計実働時間,時給,支給目安(勤務),交通費区分,交通費(単価),交通費合計,合計支給目安");
```

- [ ] **Step 2: Run → fail**

Run: `npx vitest run test/unit/csv.test.js`
Expected: FAIL (headers/rows don't include break columns yet).

- [ ] **Step 3: Implement** — in `src/lib/csv.js`:

Update the constants:
```js
const CAVEAT = "※ 支給目安は申告された休憩のみ反映した概算で、残業・割増・時間まるめは考慮しません。正式な給与計算ではありません。";
const DETAIL_HEADER = ["氏名", "日付", "出勤", "退勤", "休憩(分)", "実働時間", "時給", "支給目安", "状態"];
const SUMMARY_HEADER = ["氏名", "出勤日数", "休憩合計(分)", "合計実働時間", "時給", "支給目安(勤務)", "交通費区分", "交通費(単価)", "交通費合計", "合計支給目安"];
```
Update the two row-building loops in `buildExportCsv`:
```js
    for (const d of detailRows) parts.push(row([d.name, d.date, d.inTime, d.outTime, d.breakText, d.hoursText, d.wageText, d.amountText, d.status]));
```
```js
    for (const s of summaryRows) parts.push(row([s.name, s.attendanceDays, s.breakText, s.totalHoursText, s.wageText, s.workAmountText, s.commuteType, s.commuteFeeText, s.commuteTotalText, s.grandTotalText]));
```

- [ ] **Step 4: Run → pass**

Run: `npx vitest run test/unit/csv.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/csv.js test/unit/csv.test.js
git commit -m "feat: add 休憩 columns to CSV (detail + summary); update caveat"
```

---

### Task 6: `views.js` — break buttons, 本日の休憩 display, shared handler

**Files:** Modify `src/views.js`, `test/unit/views.test.js`.

- [ ] **Step 1: Write the failing test** — append to `test/unit/views.test.js`:

```js
import { breakText } from "../../src/views.js"; // add to existing import line

describe("break UI", () => {
  it("breakText shows minutes and count, or なし", () => {
    expect(breakText({ breakMin: 60, breakCount: 2 })).toContain("60分");
    expect(breakText({ breakMin: 0, breakCount: 0 })).toContain("なし");
  });
  it("punch page renders both break buttons and the break display", () => {
    const html = punchPage({ employee: { token: "t", name: "X" }, state: { kind: "none", breakMin: 0, breakCount: 0 }, recent: [] });
    expect(html).toContain('data-action="break"');
    expect(html).toContain('data-action="break_cancel"');
    expect(html).toContain("休憩30分");
    expect(html).toContain('id="break"');
  });
});
```

- [ ] **Step 2: Run → fail**

Run: `npx vitest run test/unit/views.test.js`
Expected: FAIL (`breakText` not exported; buttons absent).

- [ ] **Step 3: Implement** — in `src/views.js`:

Add an exported helper (near `stateText`):
```js
export function breakText(state) {
  return state && state.breakMin ? `本日の休憩：${state.breakMin}分（${state.breakCount}回）` : "本日の休憩：なし";
}
```

In `punchPage`, add the break display + buttons. Insert AFTER the existing 退勤 button line (`<button class="btn out" ...>...</button>`):
```js
<div class="card" style="text-align:center"><span class="pill" id="break">${breakText(state)}</span></div>
<button class="btn brk" data-action="break">休憩30分<small>BREAK +30m</small></button>
<button class="btn cancel" data-action="break_cancel">休憩を取り消す</button>
```

Add CSS for the new buttons to the `layout` style block (next to `.in`/`.out`):
```css
.brk{background:linear-gradient(180deg,#d98324,#b86a12)}
.cancel{background:#6b7280;font-size:18px;padding:14px}
```

Update the punch-page inline `<script>` so the handler covers ALL action buttons and updates both pills. Change the selector from `.btn` to `[data-action]`, and after a successful response also update the break pill:
- Change `document.querySelectorAll('.btn')` (both occurrences in the handler) to `document.querySelectorAll('[data-action]')`.
- In the success branch, after `document.getElementById('state').textContent=data.stateText;` add:
  `if(data.breakText){document.getElementById('break').textContent=data.breakText;}`

(The 出勤/退勤 buttons keep class `btn in`/`btn out` and also have `data-action`, so they’re still selected.)

- [ ] **Step 4: Run → pass**

Run: `npx vitest run test/unit/views.test.js`
Expected: PASS (existing view tests still pass — 出勤/退勤 buttons unchanged).

- [ ] **Step 5: Commit**

```bash
git add src/views.js test/unit/views.test.js
git commit -m "feat: break buttons + 本日の休憩 display on the punch page"
```

---

### Task 7: `index.js` — break/break_cancel handling + response

**Files:** Modify `src/index.js`, `test/integration/punch.test.js`.

- [ ] **Step 1: Write the failing test** — append to `test/integration/punch.test.js`:

```js
describe("break actions", () => {
  it("records a break and reports today's total", async () => {
    const e = await seedEmployee({ token: "bk" });
    const res = await call(new Request("https://x/api/punch", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: e.token, action: "break" }),
    }));
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.ok).toBe(true);
    expect(data.breakText).toContain("30分");
    const rows = await env.DB.prepare("SELECT type FROM punches WHERE employee_id=?").bind(e.id).all();
    expect(rows.results.map((r) => r.type)).toEqual(["break"]);
  });
  it("cancel with no break is a no-op (no row written)", async () => {
    const e = await seedEmployee({ token: "bk2" });
    const res = await call(new Request("https://x/api/punch", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: e.token, action: "break_cancel" }),
    }));
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.label).toContain("休憩はありません");
    const rows = await env.DB.prepare("SELECT COUNT(*) AS n FROM punches WHERE employee_id=?").bind(e.id).first();
    expect(rows.n).toBe(0);
  });
  it("cancel after a break removes it", async () => {
    const e = await seedEmployee({ token: "bk3" });
    const body = (a) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: e.token, action: a }) });
    await call(new Request("https://x/api/punch", body("break")));
    const res = await call(new Request("https://x/api/punch", body("break_cancel")));
    const data = await res.json();
    expect(data.breakText).toContain("なし");
    const rows = await env.DB.prepare("SELECT type FROM punches WHERE employee_id=? ORDER BY id").bind(e.id).all();
    expect(rows.results.map((r) => r.type)).toEqual(["break", "break_cancel"]);
  });
});
```

- [ ] **Step 2: Run → fail**

Run: `npx vitest run test/integration/punch.test.js`
Expected: FAIL — `break` currently returns 400 (action whitelist).

- [ ] **Step 3: Implement** — in `src/index.js`:

Add `breakText` to the views import:
```js
import { punchPage, errorPage, adminPage, stateText, breakText } from "./views.js";
```
Add `netBreakMinutes` import:
```js
import { deriveTodayState, pairSessions } from "./lib/sessions.js";
import { netBreakMinutes } from "./lib/breaks.js";
```
Replace `punchApiHandler` with:
```js
async function punchApiHandler(req, env) {
  let body;
  try { body = await req.json(); } catch { return json({ ok: false, error: "不正なリクエスト" }, 400); }
  const action = body.action;
  if (!["in", "out", "break", "break_cancel"].includes(action)) return json({ ok: false, error: "不正な操作" }, 400);
  const emp = await db.getActiveEmployeeByToken(env.DB, body.token);
  if (!emp) return json({ ok: false, error: "リンクが無効です" }, 401);

  const ts = Date.now();
  const { date, label } = jstParts(ts);
  let msg;

  if (action === "break_cancel") {
    const today = await db.getPunchesOnDate(env.DB, emp.id, date);
    if (netBreakMinutes(today) <= 0) {
      const st = deriveTodayState(today);
      return json({ ok: true, label: "本日の休憩はありません", stateText: stateText(st), breakText: breakText(st) });
    }
    await db.recordPunch(env.DB, { employee_id: emp.id, type: "break_cancel", punched_at: new Date(ts).toISOString(), jst_date: date });
    msg = "休憩を1回取り消しました";
  } else {
    await db.recordPunch(env.DB, { employee_id: emp.id, type: action, punched_at: new Date(ts).toISOString(), jst_date: date });
    if (action === "in") msg = `出勤を記録しました（${label}）`;
    else if (action === "out") msg = `退勤を記録しました（${label}）`;
    else msg = "休憩30分を記録しました";
  }

  const today = await db.getPunchesOnDate(env.DB, emp.id, date);
  const st = deriveTodayState(today);
  return json({ ok: true, label: msg, stateText: stateText(st), breakText: breakText(st) });
}
```

(The existing `stateText` import line and the rest of the handlers stay. `punchPageHandler` already passes the full `deriveTodayState(today)` to `punchPage`, which now includes `breakMin`/`breakCount` for the initial `breakText` render — no change needed there.)

- [ ] **Step 4: Run → pass**

Run: `npx vitest run test/integration/punch.test.js`
Expected: PASS.

- [ ] **Step 5: Run the FULL suite**

Run: `npx vitest run`
Expected: ALL green (unit + integration). Report totals.

- [ ] **Step 6: Commit**

```bash
git add src/index.js test/integration/punch.test.js
git commit -m "feat: /api/punch handles break + break_cancel (no-op when none), returns break total"
```

---

### Task 8: Apply migration + redeploy + live verify (operator step)

**Not a code/test task** — run after the suite is green on `feature/breaks` and the branch is merged to `main`.

- [ ] **Step 1:** Merge to main: `git switch main && git merge --ff-only feature/breaks && npx vitest run` (confirm green) then `git branch -d feature/breaks`.
- [ ] **Step 2:** Apply the migration to the (empty) production D1:
  `npx wrangler d1 execute kintai --remote --file=migrations/001-break-types.sql`
- [ ] **Step 3:** Redeploy: `npx wrangler deploy`.
- [ ] **Step 4:** Live verify: create a test employee, punch in → break → break → out, `/export` shows 休憩 60 + worked net; cancel works; then wipe test data (`DELETE FROM punches; DELETE FROM employees;`). Confirm production DB clean.

---

## Self-review (author)

- **Spec coverage:** model (Task 2), data+migration (Task 1), staff page buttons/display/no-op (Tasks 6,7), cascade deduction + attendance fix (Tasks 2,4), CSV columns+caveat (Task 5), today-state in/out-only (Task 3), testing throughout, migration+deploy (Task 8). All spec sections map to a task.
- **Type consistency:** `deductBreaks` → `{workedHours, breakMinutes}` used in report (Task 4). `deriveTodayState` → adds `breakMin`/`breakCount`, consumed by `breakText` (Task 6) and the API (Task 7). detail/summary rows gain `breakText`, consumed by csv (Task 5). `netBreakMinutes` defined in Task 2, used in Tasks 3,4,7.
- **No placeholders:** every step has concrete code/commands.
- **Existing-test impact:** Task 5 updates the csv fixtures/headers; Task 4's no-break path preserves prior report assertions; Task 3 keeps prior deriveTodayState results (now with `breakMin:0`); Task 6 leaves 出勤/退勤 markup intact. Full-suite run is Task 7 Step 5.
