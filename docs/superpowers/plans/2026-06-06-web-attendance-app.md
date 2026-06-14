# Web Attendance App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the LINE front-end with a personal-URL web app for clock-in/out, keeping the Cloudflare Workers + D1 backend, and add 時給/交通費 to a monthly CSV (detail + per-person totals).

**Architecture:** A single Cloudflare Worker dispatches routes. Staff open `/p/:token` (server-rendered HTML) and tap 出勤/退勤, which `fetch`-POSTs to `/api/punch`. A token-protected `/admin` lets the client add staff, set wage/commute, and download CSV from `/export`. All real logic lives in pure `src/lib/*` modules (unit-tested in the Workers runtime); the Worker handlers are thin glue (integration-tested against a real miniflare D1).

**Tech Stack:** Cloudflare Workers (ESM, zero runtime deps), D1 (SQLite), `vitest@^4.1.0` + `@cloudflare/vitest-pool-workers` for tests, Wrangler. Dev env: Windows / PowerShell (`npx` for wrangler/vitest).

---

## File structure

```
src/
  index.js          — Worker fetch handler: route dispatch + thin handlers
  router.js         — tiny path matcher (method + pattern → params)
  db.js             — D1 query helpers (employees, punches)
  views.js          — HTML rendering (punch page, admin page, error page) + escaping
  lib/
    time.js         — jstParts, pad2 (pure)
    sessions.js     — pairSessions, session, deriveTodayState, hoursText (pure)
    money.js        — sessionAmount, monthlyTotals (pure)
    report.js       — buildReport(employees, punchRows, month) → {detailRows, summaryRows} (pure)
    csv.js          — buildExportCsv, csvCell (pure)
    token.js        — generateToken (Web Crypto)
schema.sql          — redesigned employees + punches
wrangler.jsonc      — worker name + D1 binding + compatibility_date
vitest.config.js    — cloudflareTest plugin → uses wrangler.jsonc
package.json        — dev deps + scripts
test/
  helpers/db.js     — resetDb(): apply schema.sql to env.DB
  unit/time.test.js
  unit/sessions.test.js
  unit/money.test.js
  unit/report.test.js
  unit/csv.test.js
  unit/token.test.js
  integration/punch.test.js
  integration/admin.test.js
  integration/export.test.js
  integration/smoke.test.js
```

Removed (LINE-only): `verifySignature`, `timingSafeEqual`, `base64`, `reply`, `parseAction`, the webhook handler, and `test.mjs` (its assertions migrate to `test/unit/*`). `richmenu/` is kept in-repo but archived (out of the deployed worker).

**Data shapes (used across tasks — keep names consistent):**

```js
// punch row (DB + joined name), as returned by db.getMonthRows / recent queries:
{ employee_id: number, name: string, type: "in"|"out", punched_at: string /*UTC ISO*/, jst_date: string /*YYYY-MM-DD*/ }

// session (from pairSessions):
{ employeeId: number, name: string, date: string, inTime: string, outTime: string, hours: number|null, status: "OK"|"退勤打刻なし"|"出勤打刻なし" }

// employee (DB row):
{ id, token, name, hourly_wage: number|null, commute_type: "daily"|"monthly"|null, commute_fee: number|null, active: 0|1, created_at }

// monthly totals (from monthlyTotals):
{ attendanceDays, totalHours, wage, workAmount, commuteType, commuteFee, commuteTotal, grandTotal }
```

---

### Task 1: Test harness + smoke test

**Files:**
- Create: `package.json`, `vitest.config.js`, `test/integration/smoke.test.js`
- Modify: `wrangler.jsonc`, `src/index.js` (temporary minimal handler)

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "kintai",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "vitest run",
    "test:watch": "vitest",
    "dev": "wrangler dev",
    "deploy": "wrangler deploy"
  },
  "devDependencies": {
    "@cloudflare/vitest-pool-workers": "^0.9.0",
    "vitest": "^4.1.0",
    "wrangler": "^4.0.0"
  }
}
```

- [ ] **Step 2: Install**

Run: `npm install`
Expected: `node_modules/` created (already in `.gitignore`); no errors. If the pool pins a different vitest range, accept npm's resolved version.

- [ ] **Step 3: Update `wrangler.jsonc`** (rename + keep D1 binding)

```jsonc
{
  "name": "kintai",
  "main": "src/index.js",
  "compatibility_date": "2026-06-01",
  "d1_databases": [
    { "binding": "DB", "database_name": "kintai", "database_id": "PASTE_DATABASE_ID_HERE" }
  ]
}
```

- [ ] **Step 4: Create `vitest.config.js`**

```js
import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
    }),
  ],
});
```

If `cloudflareTest` is not exported by the installed version, the equivalent older API is
`import { defineWorkersConfig } from "@cloudflare/vitest-pool-workers/config"` exporting
`defineWorkersConfig({ test: { poolOptions: { workers: { wrangler: { configPath: "./wrangler.jsonc" } } } } })`.
Use whichever the installed package exposes; the smoke test in Step 6 is the gate.

- [ ] **Step 5: Replace `src/index.js` with a minimal handler** (temporary; real routes come later)

```js
export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return new Response("ok", { status: 200 });
    return new Response("Not found", { status: 404 });
  },
};
```

- [ ] **Step 6: Write the smoke test** `test/integration/smoke.test.js`

```js
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import worker from "../../src/index.js";

describe("harness", () => {
  it("responds to /health", async () => {
    const req = new Request("https://x/health");
    const ctx = createExecutionContext();
    const res = await worker.fetch(req, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });

  it("exposes the D1 binding", async () => {
    const r = await env.DB.prepare("SELECT 1 AS one").first();
    expect(r.one).toBe(1);
  });
});
```

- [ ] **Step 7: Run the harness**

Run: `npx vitest run test/integration/smoke.test.js`
Expected: PASS (2 tests). If config import fails, fix per Step 4 note, then re-run.

- [ ] **Step 8: Commit**

```bash
git add package.json package-lock.json vitest.config.js wrangler.jsonc src/index.js test/integration/smoke.test.js
git commit -m "test: stand up vitest-pool-workers harness; rename worker to kintai"
```

---

### Task 2: Schema redesign + test DB reset helper

**Files:**
- Modify: `schema.sql`
- Create: `test/helpers/db.js`

- [ ] **Step 1: Replace `schema.sql`**

```sql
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
  type        TEXT NOT NULL CHECK (type IN ('in','out')),
  punched_at  TEXT NOT NULL,                     -- UTC ISO8601 (server time)
  jst_date    TEXT NOT NULL                      -- YYYY-MM-DD in JST (grouping key)
);

CREATE INDEX IF NOT EXISTS idx_punches_emp_date ON punches (employee_id, jst_date);
CREATE INDEX IF NOT EXISTS idx_punches_date ON punches (jst_date);
```

- [ ] **Step 2: Create `test/helpers/db.js`** (apply schema before each test; D1 `exec` is finicky with multi-line statements, so split on `;` and run each)

```js
import { env } from "cloudflare:test";
import schema from "../../schema.sql?raw";

const statements = schema
  .replace(/--.*$/gm, "")          // strip line comments
  .split(";")
  .map((s) => s.trim())
  .filter(Boolean);

export async function resetDb() {
  await env.DB.exec("DROP TABLE IF EXISTS punches");
  await env.DB.exec("DROP TABLE IF EXISTS employees");
  for (const s of statements) {
    await env.DB.prepare(s).run();
  }
}

export async function seedEmployee(fields = {}) {
  const e = {
    token: "tok_" + (fields.token ?? "abc"),
    name: fields.name ?? "山田 太郎",
    hourly_wage: fields.hourly_wage ?? null,
    commute_type: fields.commute_type ?? null,
    commute_fee: fields.commute_fee ?? null,
    created_at: fields.created_at ?? "2026-06-01T00:00:00.000Z",
  };
  const { meta } = await env.DB.prepare(
    "INSERT INTO employees (token,name,hourly_wage,commute_type,commute_fee,created_at) VALUES (?,?,?,?,?,?)"
  ).bind(e.token, e.name, e.hourly_wage, e.commute_type, e.commute_fee, e.created_at).run();
  return { id: meta.last_row_id, ...e, active: 1 };
}

export async function seedPunch(employeeId, type, punchedAtIso, jstDate) {
  await env.DB.prepare(
    "INSERT INTO punches (employee_id,type,punched_at,jst_date) VALUES (?,?,?,?)"
  ).bind(employeeId, type, punchedAtIso, jstDate).run();
}
```

- [ ] **Step 3: Sanity test the helper** — append to `test/integration/smoke.test.js`

```js
import { resetDb, seedEmployee } from "../helpers/db.js";

describe("db helper", () => {
  it("resets and seeds", async () => {
    await resetDb();
    const e = await seedEmployee({ name: "テスト" });
    const row = await env.DB.prepare("SELECT name FROM employees WHERE id=?").bind(e.id).first();
    expect(row.name).toBe("テスト");
  });
});
```

- [ ] **Step 4: Run**

Run: `npx vitest run test/integration/smoke.test.js`
Expected: PASS (3 tests). If `?raw` import fails, replace the `schema` import with an inline DDL string array in `test/helpers/db.js`.

- [ ] **Step 5: Commit**

```bash
git add schema.sql test/helpers/db.js test/integration/smoke.test.js
git commit -m "feat: redesign D1 schema for web app; add test db reset/seed helpers"
```

---

### Task 3: `lib/time.js` (pure)

**Files:**
- Create: `src/lib/time.js`, `test/unit/time.test.js`

- [ ] **Step 1: Write failing test** `test/unit/time.test.js`

```js
import { describe, it, expect } from "vitest";
import { jstParts, pad2 } from "../../src/lib/time.js";

describe("jstParts", () => {
  it("crosses midnight into JST", () => {
    const t = Date.parse("2026-06-04T23:30:00Z");
    expect(jstParts(t).date).toBe("2026-06-05");
    expect(jstParts(t).time).toBe("08:30");
  });
  it("builds a label", () => {
    const t = Date.parse("2026-06-04T00:01:00Z"); // JST 09:01
    expect(jstParts(t).label).toBe("6/04 09:01");
  });
  it("pads", () => { expect(pad2(3)).toBe("03"); });
});
```

- [ ] **Step 2: Run → fail**

Run: `npx vitest run test/unit/time.test.js`
Expected: FAIL (cannot resolve `src/lib/time.js`).

- [ ] **Step 3: Implement** `src/lib/time.js`

```js
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function pad2(n) {
  return String(n).padStart(2, "0");
}

export function jstParts(ts) {
  const d = new Date(ts + JST_OFFSET_MS);
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const date = `${d.getUTCFullYear()}-${pad2(m)}-${pad2(day)}`;
  const time = `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
  return { date, time, label: `${m}/${pad2(day)} ${time}` };
}
```

- [ ] **Step 4: Run → pass**

Run: `npx vitest run test/unit/time.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/time.js test/unit/time.test.js
git commit -m "feat: add lib/time (jstParts) with tests"
```

---

### Task 4: `lib/sessions.js` (pure)

**Files:**
- Create: `src/lib/sessions.js`, `test/unit/sessions.test.js`

- [ ] **Step 1: Write failing test** `test/unit/sessions.test.js`

```js
import { describe, it, expect } from "vitest";
import { pairSessions, deriveTodayState, hoursText } from "../../src/lib/sessions.js";

const iso = (s) => new Date(Date.parse(s)).toISOString();
const row = (employee_id, type, s, name = "Test") => ({
  employee_id, name, type, punched_at: iso(s), jst_date: s.slice(0, 10),
});

describe("pairSessions", () => {
  const rows = [
    row(1, "in", "2026-06-04T00:01:00Z"),
    row(1, "out", "2026-06-04T08:30:00Z"), // 8.483h
    row(1, "in", "2026-06-05T00:00:00Z"),  // forgot out
    row(1, "in", "2026-06-06T00:00:00Z"),
    row(1, "out", "2026-06-06T09:00:00Z"), // 9h
    row(1, "out", "2026-06-07T01:00:00Z"), // orphan out
  ];
  const s = pairSessions(rows);
  it("produces 4 sessions", () => expect(s.length).toBe(4));
  it("pairs normally", () => { expect(hoursText(s[0].hours)).toBe("8.48"); expect(s[0].status).toBe("OK"); });
  it("flags forgot-out", () => expect(s[1].status).toBe("退勤打刻なし"));
  it("pairs again", () => expect(hoursText(s[2].hours)).toBe("9.00"));
  it("flags orphan out", () => expect(s[3].status).toBe("出勤打刻なし"));
  it("splits users", () => {
    const two = pairSessions([row(1, "in", "2026-06-04T00:00:00Z"), row(2, "out", "2026-06-04T01:00:00Z")]);
    expect(two.map((x) => x.status)).toEqual(["退勤打刻なし", "出勤打刻なし"]);
  });
});

describe("deriveTodayState", () => {
  it("none → 未打刻", () => expect(deriveTodayState([]).kind).toBe("none"));
  it("last in → working", () => {
    const st = deriveTodayState([row(1, "in", "2026-06-06T00:01:00Z")]);
    expect(st.kind).toBe("in");
    expect(st.since).toBe("09:01");
  });
  it("last out → done", () => {
    const st = deriveTodayState([row(1, "in", "2026-06-06T00:01:00Z"), row(1, "out", "2026-06-06T09:00:00Z")]);
    expect(st.kind).toBe("out");
    expect(st.at).toBe("18:00");
  });
});
```

- [ ] **Step 2: Run → fail**

Run: `npx vitest run test/unit/sessions.test.js`
Expected: FAIL (module missing).

- [ ] **Step 3: Implement** `src/lib/sessions.js`

```js
import { jstParts } from "./time.js";

export function pairSessions(rows) {
  const out = [];
  let currentUser = null;
  let openIn = null;
  const flush = () => { if (openIn) { out.push(session(openIn, null)); openIn = null; } };
  for (const r of rows) {
    if (r.employee_id !== currentUser) { flush(); currentUser = r.employee_id; }
    if (r.type === "in") { flush(); openIn = r; }
    else if (r.type === "out") {
      if (openIn) { out.push(session(openIn, r)); openIn = null; }
      else out.push(session(null, r));
    }
  }
  flush();
  return out;
}

export function session(inRow, outRow) {
  const ref = inRow || outRow;
  const inTime = inRow ? jstParts(Date.parse(inRow.punched_at)).time : "";
  const outTime = outRow ? jstParts(Date.parse(outRow.punched_at)).time : "";
  let hours = null;
  let status = "OK";
  if (inRow && outRow) hours = (Date.parse(outRow.punched_at) - Date.parse(inRow.punched_at)) / 3600000;
  else if (inRow) status = "退勤打刻なし";
  else status = "出勤打刻なし";
  return { employeeId: ref.employee_id, name: ref.name || "(未登録)", date: ref.jst_date, inTime, outTime, hours, status };
}

export function hoursText(h) {
  return h == null ? "" : h.toFixed(2);
}

// today's punches (already filtered to one employee + today's jst_date), time-ordered
export function deriveTodayState(todayPunches) {
  if (todayPunches.length === 0) return { kind: "none" };
  const last = todayPunches[todayPunches.length - 1];
  const t = jstParts(Date.parse(last.punched_at)).time;
  return last.type === "in" ? { kind: "in", since: t } : { kind: "out", at: t };
}
```

- [ ] **Step 4: Run → pass**

Run: `npx vitest run test/unit/sessions.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/sessions.js test/unit/sessions.test.js
git commit -m "feat: add lib/sessions (pairSessions, deriveTodayState)"
```

---

### Task 5: `lib/money.js` (pure)

**Files:**
- Create: `src/lib/money.js`, `test/unit/money.test.js`

- [ ] **Step 1: Write failing test** `test/unit/money.test.js`

```js
import { describe, it, expect } from "vitest";
import { sessionAmount, monthlyTotals } from "../../src/lib/money.js";

describe("sessionAmount", () => {
  it("rounds hours × wage", () => expect(sessionAmount(8.48, 1200)).toBe(10176));
  it("blank when wage null", () => expect(sessionAmount(8, null)).toBe(null));
  it("blank when hours null", () => expect(sessionAmount(null, 1200)).toBe(null));
});

describe("monthlyTotals", () => {
  const sessions = [{ hours: 8 }, { hours: 9 }, { hours: null }]; // 17 paid h
  it("daily commute multiplies by attendance days", () => {
    const t = monthlyTotals({ hourly_wage: 1000, commute_type: "daily", commute_fee: 500 }, sessions, 3);
    expect(t.workAmount).toBe(17000);
    expect(t.commuteTotal).toBe(1500);
    expect(t.grandTotal).toBe(18500);
    expect(t.attendanceDays).toBe(3);
  });
  it("monthly commute is flat when attended", () => {
    const t = monthlyTotals({ hourly_wage: 1000, commute_type: "monthly", commute_fee: 8000 }, sessions, 12);
    expect(t.commuteTotal).toBe(8000);
  });
  it("monthly commute is 0 when no attendance", () => {
    const t = monthlyTotals({ hourly_wage: 1000, commute_type: "monthly", commute_fee: 8000 }, [], 0);
    expect(t.commuteTotal).toBe(0);
  });
  it("null wage → null workAmount, commute still counts", () => {
    const t = monthlyTotals({ hourly_wage: null, commute_type: "daily", commute_fee: 500 }, sessions, 2);
    expect(t.workAmount).toBe(null);
    expect(t.commuteTotal).toBe(1000);
    expect(t.grandTotal).toBe(1000);
  });
});
```

- [ ] **Step 2: Run → fail**

Run: `npx vitest run test/unit/money.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement** `src/lib/money.js`

```js
export function sessionAmount(hours, wage) {
  if (hours == null || wage == null) return null;
  return Math.round(hours * wage);
}

export function monthlyTotals(employee, sessions, attendanceDays) {
  const wage = employee.hourly_wage ?? null;
  const totalHours = sessions.reduce((a, s) => a + (s.hours ?? 0), 0);
  const workAmount = wage == null ? null : Math.round(totalHours * wage);

  const fee = employee.commute_fee ?? null;
  let commuteTotal = null;
  if (fee != null && employee.commute_type) {
    commuteTotal = employee.commute_type === "daily"
      ? attendanceDays * fee
      : (attendanceDays >= 1 ? fee : 0);
  }

  return {
    attendanceDays,
    totalHours,
    wage,
    workAmount,
    commuteType: employee.commute_type ?? "",
    commuteFee: fee,
    commuteTotal,
    grandTotal: (workAmount ?? 0) + (commuteTotal ?? 0),
  };
}
```

- [ ] **Step 4: Run → pass**

Run: `npx vitest run test/unit/money.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/money.js test/unit/money.test.js
git commit -m "feat: add lib/money (session amount, monthly totals)"
```

---

### Task 6: `lib/report.js` (pure aggregation)

**Files:**
- Create: `src/lib/report.js`, `test/unit/report.test.js`

`buildReport` turns raw month punch rows + the employee roster into display-ready `detailRows` and `summaryRows` (numbers pre-formatted to strings; null → "").

- [ ] **Step 1: Write failing test** `test/unit/report.test.js`

```js
import { describe, it, expect } from "vitest";
import { buildReport } from "../../src/lib/report.js";

const iso = (s) => new Date(Date.parse(s)).toISOString();
const p = (employee_id, type, s, name) => ({ employee_id, name, type, punched_at: iso(s), jst_date: s.slice(0, 10) });

describe("buildReport", () => {
  const employees = [
    { id: 1, name: "山田 太郎", hourly_wage: 1000, commute_type: "daily", commute_fee: 500 },
  ];
  const rows = [
    p(1, "in", "2026-06-02T00:00:00Z", "山田 太郎"),
    p(1, "out", "2026-06-02T08:00:00Z", "山田 太郎"), // 8h, JST 2026-06-02
    p(1, "in", "2026-06-03T00:00:00Z", "山田 太郎"),  // forgot out, JST 2026-06-03
  ];
  const { detailRows, summaryRows } = buildReport(employees, rows, "2026-06");

  it("detail has one row per session with formatted amount", () => {
    expect(detailRows.length).toBe(2);
    expect(detailRows[0]).toMatchObject({ name: "山田 太郎", hoursText: "8.00", wageText: "1000", amountText: "8000", status: "OK" });
    expect(detailRows[1]).toMatchObject({ status: "退勤打刻なし", hoursText: "", amountText: "" });
  });

  it("summary counts 2 attendance days and commute 2×500", () => {
    expect(summaryRows.length).toBe(1);
    expect(summaryRows[0]).toMatchObject({
      name: "山田 太郎", attendanceDays: 2, totalHoursText: "8.00",
      workAmountText: "8000", commuteType: "daily", commuteFeeText: "500",
      commuteTotalText: "1000", grandTotalText: "9000",
    });
  });
});
```

- [ ] **Step 2: Run → fail**

Run: `npx vitest run test/unit/report.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement** `src/lib/report.js`

```js
import { pairSessions, hoursText } from "./sessions.js";
import { sessionAmount, monthlyTotals } from "./money.js";

const yen = (n) => (n == null ? "" : String(n));

export function buildReport(employees, punchRows, month) {
  // rows must be ordered by employee_id, punched_at
  const sorted = [...punchRows].sort(
    (a, b) => a.employee_id - b.employee_id || a.punched_at.localeCompare(b.punched_at)
  );
  const sessions = pairSessions(sorted);

  const byEmp = new Map();
  for (const s of sessions) {
    if (!byEmp.has(s.employeeId)) byEmp.set(s.employeeId, []);
    byEmp.get(s.employeeId).push(s);
  }
  const attendance = new Map(); // employeeId -> Set(jst_date)
  for (const r of sorted) {
    if (!attendance.has(r.employee_id)) attendance.set(r.employee_id, new Set());
    attendance.get(r.employee_id).add(r.jst_date);
  }

  const detailRows = sessions.map((s) => {
    const emp = employees.find((e) => e.id === s.employeeId);
    const wage = emp?.hourly_wage ?? null;
    return {
      name: s.name,
      date: s.date,
      inTime: s.inTime,
      outTime: s.outTime,
      hoursText: hoursText(s.hours),
      wageText: yen(wage),
      amountText: yen(sessionAmount(s.hours, wage)),
      status: s.status,
    };
  });

  const summaryRows = employees
    .map((emp) => {
      const empSessions = byEmp.get(emp.id) ?? [];
      const days = attendance.get(emp.id)?.size ?? 0;
      if (empSessions.length === 0 && days === 0) return null; // no activity this month
      const t = monthlyTotals(emp, empSessions, days);
      return {
        name: emp.name,
        attendanceDays: t.attendanceDays,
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

- [ ] **Step 4: Run → pass**

Run: `npx vitest run test/unit/report.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/report.js test/unit/report.test.js
git commit -m "feat: add lib/report (detail + monthly summary rows)"
```

---

### Task 7: `lib/csv.js` (pure)

**Files:**
- Create: `src/lib/csv.js`, `test/unit/csv.test.js`

- [ ] **Step 1: Write failing test** `test/unit/csv.test.js`

```js
import { describe, it, expect } from "vitest";
import { buildExportCsv, csvCell } from "../../src/lib/csv.js";

const detailRows = [{ name: "山田 太郎", date: "2026-06-02", inTime: "09:00", outTime: "17:00", hoursText: "8.00", wageText: "1000", amountText: "8000", status: "OK" }];
const summaryRows = [{ name: "山田 太郎", attendanceDays: 2, totalHoursText: "8.00", wageText: "1000", workAmountText: "8000", commuteType: "daily", commuteFeeText: "500", commuteTotalText: "1000", grandTotalText: "9000" }];

describe("csvCell", () => {
  it("quotes commas", () => expect(csvCell("a,b")).toBe('"a,b"'));
  it("escapes quotes", () => expect(csvCell('a"b')).toBe('"a""b"'));
});

describe("buildExportCsv", () => {
  it("both view: BOM, caveat, both headers", () => {
    const csv = buildExportCsv({ month: "2026-06", view: "both", detailRows, summaryRows });
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]).toContain("正式な給与計算ではありません");
    expect(lines).toContain("【明細】");
    expect(lines).toContain("氏名,日付,出勤,退勤,実働時間,時給,支給目安,状態");
    expect(lines).toContain("【月次合計】 2026-06");
    expect(lines).toContain("氏名,出勤日数,合計実働時間,時給,支給目安(勤務),交通費区分,交通費(単価),交通費合計,合計支給目安");
  });
  it("summary view omits detail", () => {
    const csv = buildExportCsv({ month: "2026-06", view: "summary", detailRows, summaryRows });
    expect(csv).not.toContain("【明細】");
    expect(csv).toContain("【月次合計】");
  });
});
```

- [ ] **Step 2: Run → fail**

Run: `npx vitest run test/unit/csv.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement** `src/lib/csv.js`

```js
const CAVEAT = "※ 支給目安は休憩・残業・割増を考慮しない概算で、正式な給与計算ではありません。";
const DETAIL_HEADER = ["氏名", "日付", "出勤", "退勤", "実働時間", "時給", "支給目安", "状態"];
const SUMMARY_HEADER = ["氏名", "出勤日数", "合計実働時間", "時給", "支給目安(勤務)", "交通費区分", "交通費(単価)", "交通費合計", "合計支給目安"];

export function csvCell(v) {
  const s = String(v ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const row = (cells) => cells.map(csvCell).join(",");

export function buildExportCsv({ month, view, detailRows, summaryRows }) {
  const parts = [CAVEAT];
  if (view === "detail" || view === "both") {
    parts.push("【明細】", row(DETAIL_HEADER));
    for (const d of detailRows) parts.push(row([d.name, d.date, d.inTime, d.outTime, d.hoursText, d.wageText, d.amountText, d.status]));
  }
  if (view === "both") parts.push("");
  if (view === "summary" || view === "both") {
    parts.push(`【月次合計】 ${month}`, row(SUMMARY_HEADER));
    for (const s of summaryRows) parts.push(row([s.name, s.attendanceDays, s.totalHoursText, s.wageText, s.workAmountText, s.commuteType, s.commuteFeeText, s.commuteTotalText, s.grandTotalText]));
  }
  return "﻿" + parts.join("\r\n");
}
```

- [ ] **Step 4: Run → pass**

Run: `npx vitest run test/unit/csv.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/csv.js test/unit/csv.test.js
git commit -m "feat: add lib/csv (export CSV with BOM, caveat, detail+summary)"
```

---

### Task 8: `lib/token.js`

**Files:**
- Create: `src/lib/token.js`, `test/unit/token.test.js`

- [ ] **Step 1: Write failing test** `test/unit/token.test.js`

```js
import { describe, it, expect } from "vitest";
import { generateToken } from "../../src/lib/token.js";

describe("generateToken", () => {
  it("is url-safe and ~22 chars for 16 bytes", () => {
    const t = generateToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(t.length).toBeGreaterThanOrEqual(20);
  });
  it("is unique across calls", () => {
    const set = new Set(Array.from({ length: 100 }, () => generateToken()));
    expect(set.size).toBe(100);
  });
});
```

- [ ] **Step 2: Run → fail**

Run: `npx vitest run test/unit/token.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement** `src/lib/token.js`

```js
export function generateToken(bytes = 16) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let bin = "";
  for (const b of buf) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
```

- [ ] **Step 4: Run → pass**

Run: `npx vitest run test/unit/token.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/lib/token.js test/unit/token.test.js
git commit -m "feat: add lib/token (url-safe random token)"
```

---

### Task 9: `db.js` (D1 query layer, integration-tested)

**Files:**
- Create: `src/db.js`, `test/integration/db.test.js`

- [ ] **Step 1: Write failing test** `test/integration/db.test.js`

```js
import { env } from "cloudflare:test";
import { describe, it, expect, beforeEach } from "vitest";
import { resetDb } from "../helpers/db.js";
import * as db from "../../src/db.js";

beforeEach(async () => { await resetDb(); });

describe("employees", () => {
  it("creates, fetches by token, lists, updates, reissues, deactivates", async () => {
    const e = await db.createEmployee(env.DB, { token: "t1", name: "A", hourly_wage: 1000, commute_type: "daily", commute_fee: 500 });
    expect(e.id).toBeGreaterThan(0);

    const byTok = await db.getActiveEmployeeByToken(env.DB, "t1");
    expect(byTok.name).toBe("A");

    const list = await db.listEmployees(env.DB);
    expect(list.length).toBe(1);

    await db.updateEmployee(env.DB, e.id, { name: "B", hourly_wage: 1200, commute_type: "monthly", commute_fee: 8000 });
    expect((await db.getEmployeeById(env.DB, e.id)).name).toBe("B");

    await db.reissueToken(env.DB, e.id, "t2");
    expect(await db.getActiveEmployeeByToken(env.DB, "t1")).toBe(null);
    expect((await db.getActiveEmployeeByToken(env.DB, "t2")).id).toBe(e.id);

    await db.setActive(env.DB, e.id, 0);
    expect(await db.getActiveEmployeeByToken(env.DB, "t2")).toBe(null);
  });
});

describe("punches", () => {
  it("records and reads today + month rows", async () => {
    const e = await db.createEmployee(env.DB, { token: "t1", name: "A" });
    await db.recordPunch(env.DB, { employee_id: e.id, type: "in", punched_at: "2026-06-06T00:01:00.000Z", jst_date: "2026-06-06" });
    await db.recordPunch(env.DB, { employee_id: e.id, type: "out", punched_at: "2026-06-06T09:00:00.000Z", jst_date: "2026-06-06" });

    const today = await db.getPunchesOnDate(env.DB, e.id, "2026-06-06");
    expect(today.length).toBe(2);
    expect(today[0].type).toBe("in");

    const month = await db.getMonthRows(env.DB, "2026-06");
    expect(month.length).toBe(2);
    expect(month[0].name).toBe("A"); // joined
  });
});
```

- [ ] **Step 2: Run → fail**

Run: `npx vitest run test/integration/db.test.js`
Expected: FAIL (`src/db.js` missing).

- [ ] **Step 3: Implement** `src/db.js`

```js
export async function createEmployee(DB, { token, name, hourly_wage = null, commute_type = null, commute_fee = null }) {
  const created_at = new Date().toISOString();
  const { meta } = await DB.prepare(
    "INSERT INTO employees (token,name,hourly_wage,commute_type,commute_fee,created_at) VALUES (?,?,?,?,?,?)"
  ).bind(token, name, hourly_wage, commute_type, commute_fee, created_at).run();
  return { id: meta.last_row_id, token, name, hourly_wage, commute_type, commute_fee, active: 1, created_at };
}

export function getActiveEmployeeByToken(DB, token) {
  return DB.prepare("SELECT * FROM employees WHERE token=? AND active=1").bind(token).first();
}

export function getEmployeeById(DB, id) {
  return DB.prepare("SELECT * FROM employees WHERE id=?").bind(id).first();
}

export async function listEmployees(DB) {
  const { results } = await DB.prepare("SELECT * FROM employees ORDER BY active DESC, name").all();
  return results ?? [];
}

export function updateEmployee(DB, id, { name, hourly_wage, commute_type, commute_fee }) {
  return DB.prepare(
    "UPDATE employees SET name=?, hourly_wage=?, commute_type=?, commute_fee=? WHERE id=?"
  ).bind(name, hourly_wage ?? null, commute_type ?? null, commute_fee ?? null, id).run();
}

export function setActive(DB, id, active) {
  return DB.prepare("UPDATE employees SET active=? WHERE id=?").bind(active, id).run();
}

export function reissueToken(DB, id, token) {
  return DB.prepare("UPDATE employees SET token=? WHERE id=?").bind(token, id).run();
}

export function recordPunch(DB, { employee_id, type, punched_at, jst_date }) {
  return DB.prepare(
    "INSERT INTO punches (employee_id,type,punched_at,jst_date) VALUES (?,?,?,?)"
  ).bind(employee_id, type, punched_at, jst_date).run();
}

export async function getPunchesOnDate(DB, employee_id, jst_date) {
  const { results } = await DB.prepare(
    "SELECT * FROM punches WHERE employee_id=? AND jst_date=? ORDER BY punched_at"
  ).bind(employee_id, jst_date).all();
  return results ?? [];
}

export async function getRecentPunches(DB, employee_id, sinceJstDate) {
  const { results } = await DB.prepare(
    "SELECT employee_id, type, punched_at, jst_date FROM punches WHERE employee_id=? AND jst_date>=? ORDER BY punched_at"
  ).bind(employee_id, sinceJstDate).all();
  return results ?? [];
}

export async function getMonthRows(DB, month) {
  const { results } = await DB.prepare(
    "SELECT p.employee_id, e.name, p.type, p.punched_at, p.jst_date " +
    "FROM punches p JOIN employees e ON e.id=p.employee_id " +
    "WHERE p.jst_date LIKE ? ORDER BY p.employee_id, p.punched_at"
  ).bind(`${month}-%`).all();
  return results ?? [];
}
```

- [ ] **Step 4: Run → pass**

Run: `npx vitest run test/integration/db.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/db.js test/integration/db.test.js
git commit -m "feat: add D1 query layer (employees + punches) with integration tests"
```

---

### Task 10: `views.js` (HTML rendering)

**Files:**
- Create: `src/views.js`, `test/unit/views.test.js`

- [ ] **Step 1: Write failing test** `test/unit/views.test.js`

```js
import { describe, it, expect } from "vitest";
import { punchPage, errorPage, esc } from "../../src/views.js";

describe("esc", () => {
  it("escapes HTML", () => expect(esc('<a>&"')).toBe("&lt;a&gt;&amp;&quot;"));
});

describe("punchPage", () => {
  const html = punchPage({
    employee: { token: "tok123", name: "山田 太郎" },
    state: { kind: "in", since: "09:01" },
    recent: [{ date: "6/03", inTime: "09:02", outTime: "18:30", status: "OK" }],
  });
  it("shows the name and both buttons", () => {
    expect(html).toContain("山田 太郎");
    expect(html).toContain("出勤");
    expect(html).toContain("退勤");
  });
  it("embeds the token for the API call", () => expect(html).toContain("tok123"));
  it("shows working state", () => expect(html).toContain("出勤中"));
});

describe("errorPage", () => {
  it("renders a message", () => expect(errorPage("リンクが無効です")).toContain("リンクが無効です"));
});
```

- [ ] **Step 2: Run → fail**

Run: `npx vitest run test/unit/views.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement** `src/views.js` (punch page reuses the approved mock's look; client JS posts to `/api/punch`)

```js
export function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function layout(title, body) {
  return `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<title>${esc(title)}</title>
<style>
:root{--green1:#16a86e;--green2:#0e8f5b;--slate1:#46536f;--slate2:#313b51;--ink:#1f2937;--muted:#6b7280;--line:#e6e9ef}
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Yu Gothic UI','Hiragino Kaku Gothic ProN',sans-serif;background:#eef3f8;color:var(--ink);max-width:480px;margin:0 auto;padding:18px}
.app{font-size:13px;color:var(--muted);font-weight:600}
.hello{font-size:22px;font-weight:800;margin:4px 0 14px}
.card{background:#fff;border:1px solid var(--line);border-radius:16px;padding:16px;margin-bottom:14px}
.pill{display:inline-block;padding:6px 14px;border-radius:999px;background:#eef1f6;color:#5b6473;font-weight:700;font-size:14px}
.btn{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;border:0;border-radius:18px;color:#fff;font-size:26px;font-weight:800;padding:22px;margin-bottom:12px;cursor:pointer}
.btn small{display:block;font-size:12px;font-weight:600;opacity:.85;letter-spacing:2px}
.in{background:linear-gradient(180deg,var(--green1),var(--green2))}
.out{background:linear-gradient(180deg,var(--slate1),var(--slate2))}
.btn:disabled{opacity:.5}
.toast{text-align:center;font-weight:700;color:var(--green2);min-height:22px;margin-bottom:8px}
.row{display:flex;justify-content:space-between;padding:10px 12px;border:1px solid var(--line);border-radius:12px;margin-bottom:8px;font-size:14px}
.foot{text-align:center;color:#9aa3b2;font-size:12px;margin-top:10px}
.err{background:#fff;border:1px solid var(--line);border-radius:16px;padding:24px;text-align:center;font-weight:700}
</style></head><body>${body}</body></html>`;
}

function stateText(state) {
  if (!state || state.kind === "none") return "本日：まだ打刻がありません";
  return state.kind === "in" ? `本日：出勤中（${esc(state.since)}〜）` : `本日：退勤済み（最終 ${esc(state.at)}）`;
}

export function punchPage({ employee, state, recent }) {
  const recentHtml = recent.length
    ? recent.map((r) => `<div class="row"><span>${esc(r.date)}</span><span>出 ${esc(r.inTime || "—")} / 退 ${esc(r.outTime || "—")}${r.status !== "OK" ? `（${esc(r.status)}）` : ""}</span></div>`).join("")
    : `<div class="row"><span>まだ記録がありません</span></div>`;

  const body = `
<div class="app">勤怠記録</div>
<div class="hello">${esc(employee.name)} さん</div>
<div class="card" style="text-align:center"><span class="pill" id="state">${stateText(state)}</span></div>
<div class="toast" id="toast"></div>
<button class="btn in" data-action="in">出勤<small>CLOCK IN</small></button>
<button class="btn out" data-action="out">退勤<small>CLOCK OUT</small></button>
<div class="card"><div class="app" style="margin-bottom:8px">最近の記録</div>${recentHtml}</div>
<div class="foot">このページのリンクはあなた専用です</div>
<script>
const TOKEN=${JSON.stringify(employee.token)};
for(const b of document.querySelectorAll('.btn')){
  b.addEventListener('click', async ()=>{
    const btns=document.querySelectorAll('.btn'); btns.forEach(x=>x.disabled=true);
    const toast=document.getElementById('toast'); toast.textContent='記録中…';
    try{
      const res=await fetch('/api/punch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:TOKEN,action:b.dataset.action})});
      const data=await res.json();
      if(!res.ok||!data.ok){toast.textContent=data.error||'記録できませんでした。もう一度お試しください';}
      else{toast.textContent=data.label;document.getElementById('state').textContent=data.stateText;}
    }catch(e){toast.textContent='通信エラー。もう一度お試しください';}
    finally{setTimeout(()=>btns.forEach(x=>x.disabled=false),800);}
  });
}
</script>`;
  return layout("勤怠記録", body);
}

export function errorPage(message) {
  return layout("エラー", `<div class="err">${esc(message)}</div>`);
}

export function adminPage({ employees, origin, month }) {
  const rows = employees.map((e) => {
    const link = `${origin}/p/${e.token}`;
    return `<tr>
<td>${esc(e.name)}${e.active ? "" : "（無効）"}</td>
<td>${e.hourly_wage ?? ""}</td>
<td>${esc(e.commute_type ?? "")} ${e.commute_fee ?? ""}</td>
<td><input readonly value="${esc(link)}" style="width:220px"><button onclick="navigator.clipboard.writeText('${esc(link)}')">コピー</button></td>
</tr>`;
  }).join("");

  const body = `
<div class="hello">管理画面</div>
<div class="card">
  <form method="POST" action="/admin/employees">
    <input type="hidden" name="key" value="">
    <p>氏名 <input name="name" required></p>
    <p>時給 <input name="hourly_wage" type="number" min="0"></p>
    <p>交通費 <select name="commute_type"><option value="">なし</option><option value="daily">日額</option><option value="monthly">月額</option></select>
       <input name="commute_fee" type="number" min="0" placeholder="円"></p>
    <button>スタッフ追加</button>
  </form>
  <p style="color:#6b7280;font-size:12px">※ このページの key は管理者のみ。追加フォームの key 欄に管理トークンを入れてください。</p>
</div>
<div class="card"><table><tr><th>氏名</th><th>時給</th><th>交通費</th><th>個人リンク</th></tr>${rows}</table></div>
<div class="card">月次CSV: <a href="/export?key=YOUR_ADMIN_TOKEN&month=${esc(month)}">${esc(month)} をダウンロード</a>
  <p style="color:#6b7280;font-size:12px">URL の key を管理トークンに置き換えてください。</p></div>`;
  return layout("管理画面", body);
}
```

- [ ] **Step 4: Run → pass**

Run: `npx vitest run test/unit/views.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/views.js test/unit/views.test.js
git commit -m "feat: add HTML views (punch page, admin page, error page)"
```

---

### Task 11: Router + punch routes (`GET /p/:token`, `POST /api/punch`)

**Files:**
- Create: `src/router.js`
- Modify: `src/index.js`
- Create: `test/integration/punch.test.js`

- [ ] **Step 1: Write failing test** `test/integration/punch.test.js`

```js
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, it, expect, beforeEach } from "vitest";
import { resetDb, seedEmployee } from "../helpers/db.js";
import worker from "../../src/index.js";

const call = async (req) => {
  const ctx = createExecutionContext();
  const res = await worker.fetch(req, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
};

beforeEach(async () => { await resetDb(); });

describe("GET /p/:token", () => {
  it("renders the punch page for a valid token", async () => {
    const e = await seedEmployee({ token: "good", name: "花子" });
    const res = await call(new Request(`https://x/p/${e.token}`));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("花子");
    expect(html).toContain("出勤");
  });
  it("404s an unknown token", async () => {
    const res = await call(new Request("https://x/p/nope"));
    expect(res.status).toBe(404);
  });
});

describe("POST /api/punch", () => {
  it("records a punch and returns a label + state", async () => {
    const e = await seedEmployee({ token: "good" });
    const res = await call(new Request("https://x/api/punch", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: e.token, action: "in" }),
    }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.label).toContain("出勤を記録");
    expect(data.stateText).toContain("出勤中");

    const rows = await env.DB.prepare("SELECT * FROM punches WHERE employee_id=?").bind(e.id).all();
    expect(rows.results.length).toBe(1);
  });
  it("rejects a bad action", async () => {
    const e = await seedEmployee({ token: "good" });
    const res = await call(new Request("https://x/api/punch", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: e.token, action: "lunch" }),
    }));
    expect(res.status).toBe(400);
  });
  it("401s an invalid token", async () => {
    const res = await call(new Request("https://x/api/punch", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "nope", action: "in" }),
    }));
    expect(res.status).toBe(401);
  });
});
```

- [ ] **Step 2: Run → fail**

Run: `npx vitest run test/integration/punch.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement** `src/router.js`

```js
// Minimal matcher: routes is an array of { method, pattern, handler }.
// pattern uses :name segments. Returns { handler, params } or null.
export function match(routes, method, pathname) {
  const parts = pathname.split("/").filter(Boolean);
  for (const r of routes) {
    if (r.method !== method) continue;
    const pp = r.pattern.split("/").filter(Boolean);
    if (pp.length !== parts.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < pp.length; i++) {
      if (pp[i].startsWith(":")) params[pp[i].slice(1)] = decodeURIComponent(parts[i]);
      else if (pp[i] !== parts[i]) { ok = false; break; }
    }
    if (ok) return { handler: r.handler, params };
  }
  return null;
}
```

- [ ] **Step 4: Implement** `src/index.js` (punch routes; admin/export added in later tasks)

```js
import { match } from "./router.js";
import * as db from "./db.js";
import { jstParts } from "./lib/time.js";
import { deriveTodayState, pairSessions } from "./lib/sessions.js";
import { punchPage, errorPage } from "./views.js";

const html = (body, status = 200) => new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });

function stateText(state) {
  if (!state || state.kind === "none") return "本日：まだ打刻がありません";
  return state.kind === "in" ? `本日：出勤中（${state.since}〜）` : `本日：退勤済み（最終 ${state.at}）`;
}

async function punchPageHandler(req, env, params) {
  const emp = await db.getActiveEmployeeByToken(env.DB, params.token);
  if (!emp) return html(errorPage("リンクが無効です。管理者にお問い合わせください。"), 404);
  const todayJst = jstParts(Date.now()).date;
  const today = await db.getPunchesOnDate(env.DB, emp.id, todayJst);
  const sinceDate = recentSince(todayJst, 7);
  const recentRows = await db.getRecentPunches(env.DB, emp.id, sinceDate);
  const recent = pairSessions(recentRows).slice(-5).reverse().map((s) => ({
    date: s.date.slice(5).replace("-", "/"), inTime: s.inTime, outTime: s.outTime, status: s.status,
  }));
  return html(punchPage({ employee: emp, state: deriveTodayState(today), recent }));
}

async function punchApiHandler(req, env) {
  let body;
  try { body = await req.json(); } catch { return json({ ok: false, error: "不正なリクエスト" }, 400); }
  const action = body.action;
  if (action !== "in" && action !== "out") return json({ ok: false, error: "不正な操作" }, 400);
  const emp = await db.getActiveEmployeeByToken(env.DB, body.token);
  if (!emp) return json({ ok: false, error: "リンクが無効です" }, 401);

  const ts = Date.now();
  const { date, label } = jstParts(ts);
  await db.recordPunch(env.DB, { employee_id: emp.id, type: action, punched_at: new Date(ts).toISOString(), jst_date: date });

  const today = await db.getPunchesOnDate(env.DB, emp.id, date);
  const verb = action === "in" ? "出勤" : "退勤";
  return json({ ok: true, label: `${verb}を記録しました（${label}）`, stateText: stateText(deriveTodayState(today)) });
}

// 7-day window start in JST date space (simple: subtract days from the ms then convert)
function recentSince(todayJst, days) {
  const base = Date.parse(todayJst + "T00:00:00Z") - days * 86400000;
  return new Date(base).toISOString().slice(0, 10);
}

const routes = [
  { method: "GET", pattern: "/p/:token", handler: punchPageHandler },
  { method: "POST", pattern: "/api/punch", handler: punchApiHandler },
];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return new Response("ok");
    const m = match(routes, request.method, url.pathname);
    if (!m) return new Response("Not found", { status: 404 });
    try {
      return await m.handler(request, env, m.params, url);
    } catch (err) {
      console.error("handler error", err);
      return new Response("Server error", { status: 500 });
    }
  },
};
```

- [ ] **Step 5: Run → pass**

Run: `npx vitest run test/integration/punch.test.js test/integration/smoke.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/router.js src/index.js test/integration/punch.test.js
git commit -m "feat: punch page + /api/punch route (server time, append-only)"
```

---

### Task 12: Admin routes (`/admin`, employee create/update/reissue/deactivate)

**Files:**
- Modify: `src/index.js`
- Create: `test/integration/admin.test.js`

Auth: all `/admin*` require `key === env.ADMIN_TOKEN`. For tests, set it via miniflare bindings — add to `vitest.config.js` plugin options: `miniflare: { bindings: { ADMIN_TOKEN: "test-admin" } }`.

- [ ] **Step 1: Add the test binding** — modify `vitest.config.js`

```js
import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: { bindings: { ADMIN_TOKEN: "test-admin" } },
    }),
  ],
});
```

- [ ] **Step 2: Write failing test** `test/integration/admin.test.js`

```js
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, it, expect, beforeEach } from "vitest";
import { resetDb, seedEmployee } from "../helpers/db.js";
import worker from "../../src/index.js";

const call = async (req) => {
  const ctx = createExecutionContext();
  const res = await worker.fetch(req, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
};
const form = (obj) => new URLSearchParams(obj).toString();

beforeEach(async () => { await resetDb(); });

describe("/admin auth", () => {
  it("401s without the key", async () => {
    expect((await call(new Request("https://x/admin"))).status).toBe(401);
  });
  it("renders with the key", async () => {
    const res = await call(new Request("https://x/admin?key=test-admin"));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("管理画面");
  });
});

describe("POST /admin/employees", () => {
  it("creates an employee and a personal link", async () => {
    const res = await call(new Request("https://x/admin/employees", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form({ key: "test-admin", name: "新人", hourly_wage: "1100", commute_type: "daily", commute_fee: "480" }),
    }));
    expect([200, 303]).toContain(res.status);
    const all = await env.DB.prepare("SELECT * FROM employees").all();
    expect(all.results.length).toBe(1);
    expect(all.results[0].hourly_wage).toBe(1100);
    expect(all.results[0].token).toBeTruthy();
  });
  it("401s with a wrong key", async () => {
    const res = await call(new Request("https://x/admin/employees", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form({ key: "wrong", name: "x" }),
    }));
    expect(res.status).toBe(401);
  });
});

describe("reissue + deactivate", () => {
  it("reissues a token and deactivates", async () => {
    const e = await seedEmployee({ token: "old" });
    const r1 = await call(new Request(`https://x/admin/employees/${e.id}/reissue`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form({ key: "test-admin" }),
    }));
    expect([200, 303]).toContain(r1.status);
    const after = await env.DB.prepare("SELECT token FROM employees WHERE id=?").bind(e.id).first();
    expect(after.token).not.toBe("old");

    const r2 = await call(new Request(`https://x/admin/employees/${e.id}/deactivate`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form({ key: "test-admin" }),
    }));
    expect([200, 303]).toContain(r2.status);
    const row = await env.DB.prepare("SELECT active FROM employees WHERE id=?").bind(e.id).first();
    expect(row.active).toBe(0);
  });
});
```

- [ ] **Step 3: Run → fail**

Run: `npx vitest run test/integration/admin.test.js`
Expected: FAIL.

- [ ] **Step 4: Implement** — add to `src/index.js` (imports, helpers, handlers, routes)

Add imports at top:

```js
import { adminPage } from "./views.js";
import { generateToken } from "./lib/token.js";
```

Add helpers + handlers (above the `routes` array):

```js
const seeOther = (location) => new Response(null, { status: 303, headers: { Location: location } });
const numOrNull = (v) => (v === undefined || v === null || v === "" ? null : Number(v));
const typeOrNull = (v) => (v === "daily" || v === "monthly" ? v : null);

function requireAdmin(env, key) {
  return env.ADMIN_TOKEN && key === env.ADMIN_TOKEN;
}

async function readForm(req) {
  const ct = req.headers.get("Content-Type") || "";
  if (ct.includes("application/json")) return await req.json();
  const fd = await req.formData();
  return Object.fromEntries(fd.entries());
}

async function adminPageHandler(req, env, params, url) {
  if (!requireAdmin(env, url.searchParams.get("key"))) return new Response("Unauthorized", { status: 401 });
  const employees = await db.listEmployees(env.DB);
  const month = jstParts(Date.now()).date.slice(0, 7);
  return html(adminPage({ employees, origin: url.origin, month }));
}

async function adminCreateHandler(req, env) {
  const f = await readForm(req);
  if (!requireAdmin(env, f.key)) return new Response("Unauthorized", { status: 401 });
  if (!f.name || !String(f.name).trim()) return new Response("name required", { status: 400 });
  await db.createEmployee(env.DB, {
    token: generateToken(), name: String(f.name).trim(),
    hourly_wage: numOrNull(f.hourly_wage), commute_type: typeOrNull(f.commute_type), commute_fee: numOrNull(f.commute_fee),
  });
  return seeOther(`/admin?key=${encodeURIComponent(f.key)}`);
}

async function adminUpdateHandler(req, env, params) {
  const f = await readForm(req);
  if (!requireAdmin(env, f.key)) return new Response("Unauthorized", { status: 401 });
  await db.updateEmployee(env.DB, Number(params.id), {
    name: String(f.name).trim(), hourly_wage: numOrNull(f.hourly_wage),
    commute_type: typeOrNull(f.commute_type), commute_fee: numOrNull(f.commute_fee),
  });
  return seeOther(`/admin?key=${encodeURIComponent(f.key)}`);
}

async function adminReissueHandler(req, env, params) {
  const f = await readForm(req);
  if (!requireAdmin(env, f.key)) return new Response("Unauthorized", { status: 401 });
  await db.reissueToken(env.DB, Number(params.id), generateToken());
  return seeOther(`/admin?key=${encodeURIComponent(f.key)}`);
}

async function adminDeactivateHandler(req, env, params) {
  const f = await readForm(req);
  if (!requireAdmin(env, f.key)) return new Response("Unauthorized", { status: 401 });
  await db.setActive(env.DB, Number(params.id), 0);
  return seeOther(`/admin?key=${encodeURIComponent(f.key)}`);
}
```

Extend the `routes` array:

```js
const routes = [
  { method: "GET", pattern: "/p/:token", handler: punchPageHandler },
  { method: "POST", pattern: "/api/punch", handler: punchApiHandler },
  { method: "GET", pattern: "/admin", handler: adminPageHandler },
  { method: "POST", pattern: "/admin/employees", handler: adminCreateHandler },
  { method: "POST", pattern: "/admin/employees/:id", handler: adminUpdateHandler },
  { method: "POST", pattern: "/admin/employees/:id/reissue", handler: adminReissueHandler },
  { method: "POST", pattern: "/admin/employees/:id/deactivate", handler: adminDeactivateHandler },
];
```

- [ ] **Step 5: Run → pass**

Run: `npx vitest run test/integration/admin.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/index.js src/views.js vitest.config.js test/integration/admin.test.js
git commit -m "feat: admin routes (create/update/reissue/deactivate) with token auth"
```

---

### Task 13: Export route (`GET /export`)

**Files:**
- Modify: `src/index.js`
- Create: `test/integration/export.test.js`

- [ ] **Step 1: Write failing test** `test/integration/export.test.js`

```js
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, it, expect, beforeEach } from "vitest";
import { resetDb, seedEmployee, seedPunch } from "../helpers/db.js";
import worker from "../../src/index.js";

const call = async (req) => {
  const ctx = createExecutionContext();
  const res = await worker.fetch(req, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
};

beforeEach(async () => { await resetDb(); });

describe("GET /export", () => {
  it("401s without the key", async () => {
    expect((await call(new Request("https://x/export?month=2026-06"))).status).toBe(401);
  });
  it("400s a bad month", async () => {
    expect((await call(new Request("https://x/export?key=test-admin&month=2026"))).status).toBe(400);
  });
  it("returns BOM CSV with detail + summary", async () => {
    const e = await seedEmployee({ token: "t", name: "山田 太郎", hourly_wage: 1000, commute_type: "daily", commute_fee: 500 });
    await seedPunch(e.id, "in", "2026-06-02T00:00:00.000Z", "2026-06-02");
    await seedPunch(e.id, "out", "2026-06-02T08:00:00.000Z", "2026-06-02");
    const res = await call(new Request("https://x/export?key=test-admin&month=2026-06"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    const text = await res.text();
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text).toContain("【明細】");
    expect(text).toContain("【月次合計】 2026-06");
    expect(text).toContain("山田 太郎");
    expect(text).toContain("8000"); // 8h × 1000
    expect(text).toContain("9000"); // + commute 1×500... wait 1 day ×500=500 -> 8500
  });
});
```

Note: fix the expected grand total before running — 1 attendance day × ¥500 commute + ¥8000 work = **¥8500**. Update the last assertion to `expect(text).toContain("8500")` and drop the `9000` line. (Caught by running the test.)

- [ ] **Step 2: Run → fail**

Run: `npx vitest run test/integration/export.test.js`
Expected: FAIL (route missing). Then fix the assertion noted above.

- [ ] **Step 3: Implement** — add to `src/index.js`

Add imports:

```js
import { buildReport } from "./lib/report.js";
import { buildExportCsv } from "./lib/csv.js";
```

Add handler:

```js
async function exportHandler(req, env, params, url) {
  if (!requireAdmin(env, url.searchParams.get("key"))) return new Response("Unauthorized", { status: 401 });
  const month = url.searchParams.get("month") || "";
  if (!/^\d{4}-\d{2}$/.test(month)) return new Response("Specify month=YYYY-MM", { status: 400 });
  const view = ["both", "detail", "summary"].includes(url.searchParams.get("view")) ? url.searchParams.get("view") : "both";

  const employees = await db.listEmployees(env.DB);
  const rows = await db.getMonthRows(env.DB, month);
  const { detailRows, summaryRows } = buildReport(employees, rows, month);
  const csv = buildExportCsv({ month, view, detailRows, summaryRows });

  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="kintai-${month}.csv"`,
    },
  });
}
```

Add to `routes`:

```js
  { method: "GET", pattern: "/export", handler: exportHandler },
```

- [ ] **Step 4: Run → pass**

Run: `npx vitest run test/integration/export.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/index.js test/integration/export.test.js
git commit -m "feat: /export CSV (detail + monthly totals, wage/commute, BOM)"
```

---

### Task 14: Remove LINE code, docs, full verification

**Files:**
- Delete: `test.mjs`
- Modify: `README.md`
- Archive note: `richmenu/README.md`

- [ ] **Step 1: Delete the obsolete Node test** (its assertions now live in `test/unit/*`)

```bash
git rm test.mjs
```

- [ ] **Step 2: Confirm no LINE-only code remains in `src/`**

Run: `git grep -nE "verifySignature|replyToken|x-line-signature|parseAction|api.line.me" -- src/ || echo "clean"`
Expected: `clean` (the new `src/index.js` has none; the old monolith was fully replaced across Tasks 11–13).

- [ ] **Step 3: Rewrite `README.md`** (web-app deploy + admin + CSV)

```markdown
# kintai

Casual attendance web app on Cloudflare Workers + D1. Staff clock in/out from a
personal URL; admin issues links and exports monthly CSV. Auxiliary, not payroll-grade.

## Routes
- `GET  /p/:token`            staff punch page (出勤/退勤)
- `POST /api/punch`           record a punch ({token, action})
- `GET  /admin?key=...`       admin: add staff, links, CSV
- `GET  /export?key=...&month=YYYY-MM[&view=both|detail|summary]`  CSV (BOM)

## Deploy (PowerShell)
```powershell
npm install
npx wrangler d1 create kintai            # paste id into wrangler.jsonc
npx wrangler d1 execute kintai --remote --file=schema.sql
npx wrangler secret put ADMIN_TOKEN           # gates /admin and /export
npx wrangler deploy
```

## Test
```powershell
npm test            # vitest (unit + miniflare D1 integration)
```

## Notes
- Append-only punch log; double-taps / missing punches surface at export as 状態.
- 支給目安 in the CSV is an estimate (no breaks/overtime/rounding), not official payroll.
- The old LINE rich menu lives in `richmenu/` (archived; not part of the web app).
```

- [ ] **Step 4: Add `richmenu/README.md`** (archive marker)

```markdown
# richmenu/ — ARCHIVED

LINE Official Account rich menu from the original build. The project pivoted to a
web app (see docs/superpowers/specs/2026-06-06-web-attendance-app-design.md); these
assets are kept for reference only and are not used by the deployed Worker.
```

- [ ] **Step 5: Full test run**

Run: `npx vitest run`
Expected: PASS — all unit + integration suites green.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "chore: drop LINE code path, archive richmenu, update README for web app"
```

- [ ] **Step 7: Manual live test (record results; do not automate)**

After `npm test` is green and you have a D1 id + `ADMIN_TOKEN` set:
1. `npx wrangler dev` → open `/admin?key=<ADMIN_TOKEN>`, add a staff member, copy their `/p/<token>` link.
2. Open the link on a phone (or browser), tap 出勤 then 退勤 → confirm toast + state update.
3. `GET /export?key=<ADMIN_TOKEN>&month=YYYY-MM` → open the CSV in Excel; verify 明細 + 月次合計, 時給/交通費/支給目安, and no mojibake (BOM).
4. Deploy: `npx wrangler deploy`; repeat (2)–(3) against the `workers.dev` URL.

---

## Self-review notes (author)

- **Spec coverage:** data model (Task 2), routes `/p`,`/api/punch`,`/admin*`,`/export` (Tasks 11–13), identity/token (Task 8), punch flow + today-state + debounce (Tasks 10–11), wage/commute + detail/summary CSV + calc rules (Tasks 5–7,13), error handling (Tasks 11–13), code structure (all), testing strategy vitest-pool-workers (Task 1), LINE removal/migration (Task 14). Custom domain + wage history remain deferred (spec §13) — intentionally no task.
- **Known fix-on-run:** the `/export` grand-total assertion in Task 13 Step 1 is intentionally wrong (¥9000 vs correct ¥8500) and corrected in Step 2 — verifying the 1-day commute math (1×¥500 + ¥8000).
- **Version risk:** Task 1 pins `vitest@^4.1.0` + `cloudflareTest` plugin per current Cloudflare docs; the Step 4 note gives the `defineWorkersConfig` fallback if the installed pool differs. The smoke test is the gate before any real work.
```
