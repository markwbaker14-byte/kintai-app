# Admin URL Reissue Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the admin rotate the admin URL from the admin page itself; the old URL stops working immediately, with a documented one-command recovery path.

**Architecture:** The effective admin key moves from the `ADMIN_TOKEN` Workers secret into a D1 `settings` table (single row `key='admin_key'`). `requireAdmin` becomes async: if the D1 row exists it is the only valid key; if absent, `env.ADMIN_TOKEN` authenticates (bootstrap/recovery). A new `POST /admin/reissue-admin-key` route generates a fresh token, upserts it, and redirects to the new URL with a copy-me banner.

**Tech Stack:** Cloudflare Workers + D1, zero-dependency server-rendered HTML, vitest with `@cloudflare/vitest-pool-workers` (miniflare D1, `ADMIN_TOKEN: "test-admin"` binding from `vitest.config.js`).

**Spec:** `docs/superpowers/specs/2026-06-11-admin-key-reissue-design.md`

**Branch note:** Work continues on the current branch. `test/unit/csv.test.js` has unrelated uncommitted changes from the breaks work — never `git add` it in this plan's commits.

## File structure

- Modify: `schema.sql` — add `settings` table
- Create: `migrations/002-settings.sql` — same table for the deployed DB
- Modify: `test/helpers/db.js` — drop `settings` in `resetDb()`
- Modify: `src/db.js` — `getSetting` / `setSetting`
- Modify: `src/index.js` — async `requireAdmin(env, DB, key)`, 7 call sites awaited, new route + handler, pass `rotated` to the view
- Modify: `src/views.js` — `adminPage` gains `rotated`; reissue card + post-rotation banner
- Create: `test/integration/admin-key.test.js` — all new tests live here
- Modify: `README.md` — migration step + recovery procedure

---

### Task 1: `settings` table + db helpers

**Files:**
- Modify: `schema.sql`
- Create: `migrations/002-settings.sql`
- Modify: `test/helpers/db.js:11-12`
- Modify: `src/db.js` (append)
- Test: `test/integration/admin-key.test.js` (create)

- [ ] **Step 1: Write the failing test**

Create `test/integration/admin-key.test.js`:

```js
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, it, expect, beforeEach } from "vitest";
import { resetDb } from "../helpers/db.js";
import * as db from "../../src/db.js";
import worker from "../../src/index.js";

const call = async (req) => {
  const ctx = createExecutionContext();
  const res = await worker.fetch(req, env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
};
const form = (obj) => new URLSearchParams(obj).toString();

beforeEach(async () => { await resetDb(); });

describe("settings store", () => {
  it("getSetting returns null when the row is absent", async () => {
    expect(await db.getSetting(env.DB, "admin_key")).toBeNull();
  });
  it("setSetting inserts then updates", async () => {
    await db.setSetting(env.DB, "admin_key", "k1");
    expect(await db.getSetting(env.DB, "admin_key")).toBe("k1");
    await db.setSetting(env.DB, "admin_key", "k2");
    expect(await db.getSetting(env.DB, "admin_key")).toBe("k2");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/integration/admin-key.test.js`
Expected: FAIL — `db.getSetting is not a function`

- [ ] **Step 3: Implement schema, migration, helper, db functions**

Append to `schema.sql`:

```sql
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL                              -- admin_key: current admin URL key
);
```

Create `migrations/002-settings.sql`:

```sql
-- Key/value settings; row key='admin_key' holds the rotatable admin URL key.
-- While the row is absent, env.ADMIN_TOKEN authenticates (bootstrap/recovery).
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
```

In `test/helpers/db.js`, `resetDb()` — add the settings drop so each test starts without an `admin_key` row:

```js
export async function resetDb() {
  await env.DB.exec("DROP TABLE IF EXISTS punches");
  await env.DB.exec("DROP TABLE IF EXISTS employees");
  await env.DB.exec("DROP TABLE IF EXISTS settings");
  for (const s of statements) {
    await env.DB.prepare(s).run();
  }
}
```

Append to `src/db.js`:

```js
export function getSetting(DB, key) {
  return DB.prepare("SELECT value FROM settings WHERE key=?").bind(key).first("value");
}

export function setSetting(DB, key, value) {
  return DB.prepare(
    "INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value"
  ).bind(key, value).run();
}
```

(`first("value")` returns the column value of the first row, or `null` when there is no row.)

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run test/integration/admin-key.test.js`
Expected: PASS (2 tests)

- [ ] **Step 5: Commit**

```powershell
git add schema.sql migrations/002-settings.sql test/helpers/db.js src/db.js test/integration/admin-key.test.js
git commit -m "feat: settings table + getSetting/setSetting for rotatable admin key"
```

---

### Task 2: async `requireAdmin` with D1 precedence

**Files:**
- Modify: `src/index.js:57-59` (function) and the 7 call sites at lines 73, 81, 92, 103, 110, 117, 123
- Test: `test/integration/admin-key.test.js` (append)

- [ ] **Step 1: Write the failing test**

Append to `test/integration/admin-key.test.js`:

```js
describe("admin auth precedence", () => {
  it("env ADMIN_TOKEN authenticates while no settings row exists", async () => {
    expect((await call(new Request("https://x/admin?key=test-admin"))).status).toBe(200);
  });
  it("once a D1 key exists it is the only valid key", async () => {
    await db.setSetting(env.DB, "admin_key", "db-key");
    expect((await call(new Request("https://x/admin?key=test-admin"))).status).toBe(401);
    expect((await call(new Request("https://x/admin?key=db-key"))).status).toBe(200);
  });
  it("/export honors the same precedence", async () => {
    await db.setSetting(env.DB, "admin_key", "db-key");
    expect((await call(new Request("https://x/export?key=test-admin&month=2026-06"))).status).toBe(401);
    expect((await call(new Request("https://x/export?key=db-key&month=2026-06"))).status).toBe(200);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/integration/admin-key.test.js`
Expected: FAIL — the two D1-precedence tests get 200/401 inverted (env key still accepted, db-key rejected). The bootstrap test already passes.

- [ ] **Step 3: Implement**

In `src/index.js`, replace the `requireAdmin` function:

```js
async function requireAdmin(env, DB, key) {
  if (!key) return false;
  const stored = await db.getSetting(DB, "admin_key");
  if (stored !== null) return key === stored;
  return Boolean(env.ADMIN_TOKEN) && key === env.ADMIN_TOKEN;
}
```

Update all 7 call sites (same mechanical change):

| Handler | Before | After |
|---|---|---|
| `adminPageHandler` | `if (!requireAdmin(env, url.searchParams.get("key")))` | `if (!(await requireAdmin(env, env.DB, url.searchParams.get("key"))))` |
| `adminCreateHandler` | `if (!requireAdmin(env, f.key))` | `if (!(await requireAdmin(env, env.DB, f.key)))` |
| `adminUpdateHandler` | `if (!requireAdmin(env, f.key))` | `if (!(await requireAdmin(env, env.DB, f.key)))` |
| `adminReissueHandler` | `if (!requireAdmin(env, f.key))` | `if (!(await requireAdmin(env, env.DB, f.key)))` |
| `adminDeactivateHandler` | `if (!requireAdmin(env, f.key))` | `if (!(await requireAdmin(env, env.DB, f.key)))` |
| `adminActivateHandler` | `if (!requireAdmin(env, f.key))` | `if (!(await requireAdmin(env, env.DB, f.key)))` |
| `exportHandler` | `if (!requireAdmin(env, url.searchParams.get("key")))` | `if (!(await requireAdmin(env, env.DB, url.searchParams.get("key"))))` |

- [ ] **Step 4: Run the full suite to verify it passes**

Run: `npx vitest run`
Expected: all tests PASS (existing admin tests still authenticate via the bootstrap path; no settings row is seeded by default)

- [ ] **Step 5: Commit**

```powershell
git add src/index.js test/integration/admin-key.test.js
git commit -m "feat: requireAdmin reads admin key from D1; env ADMIN_TOKEN is bootstrap-only"
```

---

### Task 3: rotation route `POST /admin/reissue-admin-key`

**Files:**
- Modify: `src/index.js` (new handler + route table entry)
- Test: `test/integration/admin-key.test.js` (append)

- [ ] **Step 1: Write the failing test**

Append to `test/integration/admin-key.test.js`:

```js
const rotate = (key) => call(new Request("https://x/admin/reissue-admin-key", {
  method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: form({ key }),
}));
const keyFromLocation = (res) =>
  new URLSearchParams(res.headers.get("Location").split("?")[1]).get("key");

describe("POST /admin/reissue-admin-key", () => {
  it("rotates from the env key: redirects to a new key URL, old key dies", async () => {
    const res = await rotate("test-admin");
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toMatch(/^\/admin\?key=.+&rotated=1$/);
    const newKey = keyFromLocation(res);
    expect(newKey).not.toBe("test-admin");
    expect((await call(new Request(`https://x/admin?key=${newKey}`))).status).toBe(200);
    expect((await call(new Request("https://x/admin?key=test-admin"))).status).toBe(401);
  });

  it("rotates again with the D1 key; the prior D1 key dies", async () => {
    const key1 = keyFromLocation(await rotate("test-admin"));
    const res2 = await rotate(key1);
    expect(res2.status).toBe(303);
    const key2 = keyFromLocation(res2);
    expect(key2).not.toBe(key1);
    expect((await call(new Request(`https://x/admin?key=${key1}`))).status).toBe(401);
    expect((await call(new Request(`https://x/admin?key=${key2}`))).status).toBe(200);
  });

  it("401s with a stale key and leaves the current key untouched", async () => {
    await db.setSetting(env.DB, "admin_key", "current");
    expect((await rotate("test-admin")).status).toBe(401);
    expect(await db.getSetting(env.DB, "admin_key")).toBe("current");
  });

  it("deleting the settings row restores env-key access (recovery)", async () => {
    await rotate("test-admin");
    expect((await call(new Request("https://x/admin?key=test-admin"))).status).toBe(401);
    await env.DB.prepare("DELETE FROM settings WHERE key='admin_key'").run();
    expect((await call(new Request("https://x/admin?key=test-admin"))).status).toBe(200);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/integration/admin-key.test.js`
Expected: FAIL — rotation requests return 404 (route does not exist)

- [ ] **Step 3: Implement**

In `src/index.js`, add the handler (next to `adminReissueHandler`):

```js
async function adminReissueKeyHandler(req, env) {
  const f = await readForm(req);
  if (!(await requireAdmin(env, env.DB, f.key))) return new Response("Unauthorized", { status: 401 });
  const newKey = generateToken();
  await db.setSetting(env.DB, "admin_key", newKey);
  return seeOther(`/admin?key=${encodeURIComponent(newKey)}&rotated=1`);
}
```

Add to the `routes` array (before the `/admin/employees/:id` patterns is not required — the router matches exact segments — but keep admin routes grouped):

```js
{ method: "POST", pattern: "/admin/reissue-admin-key", handler: adminReissueKeyHandler },
```

- [ ] **Step 4: Run the full suite to verify it passes**

Run: `npx vitest run`
Expected: all tests PASS

- [ ] **Step 5: Commit**

```powershell
git add src/index.js test/integration/admin-key.test.js
git commit -m "feat: POST /admin/reissue-admin-key rotates the admin URL"
```

---

### Task 4: admin page UI — reissue card + post-rotation banner

**Files:**
- Modify: `src/views.js:88-132` (`adminPage`)
- Modify: `src/index.js:72-77` (`adminPageHandler` passes `rotated`)
- Test: `test/integration/admin-key.test.js` (append)

- [ ] **Step 1: Write the failing test**

Append to `test/integration/admin-key.test.js`:

```js
describe("admin page reissue UI", () => {
  it("shows the reissue form with a confirm guard", async () => {
    const html = await (await call(new Request("https://x/admin?key=test-admin"))).text();
    expect(html).toContain('action="/admin/reissue-admin-key"');
    expect(html).toContain("管理者URLを再発行");
    expect(html).toContain("現在の管理者URLは使えなくなります");
  });
  it("shows the banner with the new URL only when rotated=1", async () => {
    await db.setSetting(env.DB, "admin_key", "nk");
    const html = await (await call(new Request("https://x/admin?key=nk&rotated=1"))).text();
    expect(html).toContain("新しい管理者URLが発行されました");
    expect(html).toContain("https://x/admin?key=nk");
    const plain = await (await call(new Request("https://x/admin?key=nk"))).text();
    expect(plain).not.toContain("新しい管理者URLが発行されました");
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run test/integration/admin-key.test.js`
Expected: FAIL — neither the form action nor the banner text is in the HTML

- [ ] **Step 3: Implement**

In `src/views.js`, change the `adminPage` signature and add the two blocks:

```js
export function adminPage({ employees, origin, month, adminKey = "", rotated = false }) {
  const keyInput = `<input type="hidden" name="key" value="${esc(adminKey)}">`;
  const adminUrl = `${origin}/admin?key=${encodeURIComponent(adminKey)}`;

  const banner = rotated
    ? `<div class="card">
  <div class="app" style="margin-bottom:8px">新しい管理者URLが発行されました。ブックマークを更新してください。</div>
  <div style="display:flex;gap:6px"><input readonly style="flex:1;min-width:0" value="${esc(adminUrl)}"><button class="copy" data-link="${esc(adminUrl)}">コピー</button></div>
</div>`
    : "";
```

(`.emp .link` flex styles are scoped to employee cards, hence the inline flex styles here.)

In the `body` template, render `${banner}` directly under `<div class="hello">管理画面</div>`, and add a reissue card after the CSV card:

```js
  const body = `
<div class="hello">管理画面</div>
${banner}
<div class="card">
  ...existing add-staff form, unchanged...
</div>
<div class="card">${cards || "<p>スタッフがいません</p>"}</div>
<div class="card">月次CSV: <a href="/export?key=${encodeURIComponent(adminKey)}&month=${esc(month)}">${esc(month)} をダウンロード</a></div>
<div class="card">
  <form method="POST" action="/admin/reissue-admin-key" onsubmit="return confirm('管理者URLを再発行します。現在の管理者URLは使えなくなります。よろしいですか？')">
    ${keyInput}
    <button>管理者URLを再発行</button>
  </form>
</div>
<script>
...existing copy script, unchanged...
</script>`;
```

In `src/index.js`, `adminPageHandler` — pass the flag:

```js
  return html(adminPage({
    employees, origin: url.origin, month,
    adminKey: url.searchParams.get("key"),
    rotated: url.searchParams.get("rotated") === "1",
  }));
```

- [ ] **Step 4: Run the full suite to verify it passes**

Run: `npx vitest run`
Expected: all tests PASS (the existing copy-button script already wires up `.copy` buttons, including the banner's)

- [ ] **Step 5: Commit**

```powershell
git add src/views.js src/index.js test/integration/admin-key.test.js
git commit -m "feat: admin page reissue button + post-rotation banner with copy"
```

---

### Task 5: README — migration step + recovery procedure

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Update README**

In the Deploy section, after the `schema.sql` execute line, add:

```powershell
npx wrangler d1 execute kintai --remote --file=migrations/002-settings.sql   # existing deployments only
```

Change the `ADMIN_TOKEN` comment and add a new section after Deploy:

```markdown
npx wrangler secret put ADMIN_TOKEN           # bootstrap/recovery key for /admin and /export
```

```markdown
## Admin URL rotation
- 管理画面の「管理者URLを再発行」で新しい管理者URLを発行（旧URLは即時無効）。
- 以後は D1 に保存されたキーだけが有効。`ADMIN_TOKEN` は初回と復旧時のみ使われる。
- 新URLを紛失したら:
  `npx wrangler d1 execute kintai --remote --command "DELETE FROM settings WHERE key='admin_key'"`
  で `ADMIN_TOKEN` が復活するので、そこから入って再発行し直す。
```

- [ ] **Step 2: Run the full suite one last time**

Run: `npx vitest run`
Expected: all tests PASS

- [ ] **Step 3: Commit**

```powershell
git add README.md
git commit -m "docs: admin URL rotation + recovery procedure"
```
