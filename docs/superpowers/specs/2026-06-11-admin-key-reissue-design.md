# Admin URL Reissue — Design Spec

Date: 2026-06-11
Status: Approved (design), pending spec review → implementation plan
Extends the web attendance app (see `2026-06-06-web-attendance-app-design.md`).

## 1. Purpose & context

The admin page and CSV export are gated by `/admin?key=<ADMIN_TOKEN>` where `ADMIN_TOKEN`
is a Cloudflare Workers secret. If that URL leaks (forwarded message, shoulder-surfed
bookmark), the only remedy today is `npx wrangler secret put ADMIN_TOKEN` from a developer
machine. The client should be able to **reissue the admin URL from the admin page itself**,
immediately invalidating the old one.

A Worker cannot rewrite its own secrets at runtime, so the effective admin key moves to D1.
The `ADMIN_TOKEN` secret remains, but its role changes to **bootstrap + recovery**.

## 2. Goals / non-goals

**Goals**
- One button on the admin page that rotates the admin key; old URL stops working instantly.
- After rotation the browser lands on the new URL with a banner + copy button, so the
  client can update their bookmark without retyping anything.
- A documented recovery path when the new URL is lost (one wrangler command).

**Non-goals**
- Multiple admin accounts, sessions/cookies, passwords, or audit logging.
- Rotating the Workers secret itself via the Cloudflare API (needs a stronger API token
  inside the Worker and a redeploy per rotation — rejected).
- Scheduled/automatic rotation.

## 3. Authentication model

Decision (confirmed with user): **once a D1 key exists, it is the only valid key.**

| State of `settings.admin_key` | Valid key |
|---|---|
| row absent (fresh install / after recovery delete) | `env.ADMIN_TOKEN` |
| row present | the D1 value only — `env.ADMIN_TOKEN` is rejected |

`requireAdmin(env, key)` becomes `async requireAdmin(env, DB, key)`:
1. Read `settings` row `admin_key`.
2. If present → compare against its value.
3. If absent → compare against `env.ADMIN_TOKEN` (and `env.ADMIN_TOKEN` must be set).
4. Empty/missing `key` is always rejected.

All admin handlers (`adminPage`, `create`, `update`, `reissue`, `deactivate`, `activate`,
`export`, and the new rotation handler) switch to `await requireAdmin(...)`. One D1 read
per admin request is acceptable at this traffic level.

## 4. Data model (D1)

New table, added to `schema.sql` and as migration `migrations/002-settings.sql`:

```sql
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
```

The admin key lives in the single row `key='admin_key'`. No seed row is inserted —
absence of the row is what enables the `env.ADMIN_TOKEN` bootstrap/recovery path.

`src/db.js` gains:
- `getSetting(DB, key)` → value string or null
- `setSetting(DB, key, value)` → `INSERT ... ON CONFLICT(key) DO UPDATE SET value=excluded.value`

## 5. Rotation flow

New route: `POST /admin/reissue-admin-key` (form body carries the current `key`, matching
the existing admin form pattern).

1. `await requireAdmin` with the submitted key; 401 on failure.
2. `newKey = generateToken()` (the existing 16-byte base64url generator in `lib/token.js`).
3. `setSetting(DB, 'admin_key', newKey)`.
4. `303 See Other` → `/admin?key=<newKey>&rotated=1`.

The old key fails authentication from the next request onward. There is no grace period —
that is the point of the feature.

## 6. UI (admin page)

- New card at the bottom of the admin page: a form posting to `/admin/reissue-admin-key`
  with `onsubmit="return confirm('管理者URLを再発行します。現在の管理者URLは使えなくなります。よろしいですか？')"`
  and a button labeled 「管理者URLを再発行」.
- When the page is rendered with `rotated=1`, show a banner card at the top:
  「新しい管理者URLが発行されました。ブックマークを更新してください。」 plus a readonly
  input containing `origin + /admin?key=<newKey>` and a copy button (same copy-button
  pattern/script as the staff link rows). The banner only appears on the
  post-rotation redirect; the admin URL is not otherwise displayed.
- `adminPage(...)` view gains a `rotated` boolean parameter; the URL is built from the
  existing `origin` and `adminKey` parameters it already receives.

## 7. Recovery (lost new URL)

Documented in README:

```powershell
npx wrangler d1 execute kintai --remote --command "DELETE FROM settings WHERE key='admin_key'"
```

Deleting the row reverts authentication to `env.ADMIN_TOKEN`. The operator opens
`/admin?key=<ADMIN_TOKEN>` and reissues again, which re-creates the D1 row and
re-invalidates the secret-based URL.

README also gets: the `settings` migration step for existing deployments
(`npx wrangler d1 execute kintai --remote --file=migrations/002-settings.sql`),
and a note that `ADMIN_TOKEN` is bootstrap/recovery-only once a rotation has happened.

## 8. Error handling

- Unauthorized rotation attempt (stale/wrong key): 401, same as every other admin route.
- D1 errors propagate to the existing top-level try/catch (500 "Server error"); the key is
  only replaced if the UPDATE succeeds, so a failed rotation leaves the old key valid.
- `rotated=1` with a non-rotated session is harmless: the banner just shows the
  currently-authenticated key's URL, which the viewer already knows.

## 9. Testing

Unit (vitest): none needed beyond existing token tests — `generateToken` is reused as-is.

Integration (miniflare D1, existing harness):
1. No `settings` row → `env.ADMIN_TOKEN` authenticates `/admin`; a wrong key does not.
2. `POST /admin/reissue-admin-key` with the env key → 303 to `/admin?key=<new>&rotated=1`;
   the Location key differs from the old key.
3. After rotation: old env key → 401 on `/admin` and `/export`; new key → 200.
4. Rotating again with the D1 key works; the prior D1 key → 401.
5. Deleting the `settings` row restores env-key access (recovery path).
6. `rotated=1` page contains the banner text and the new URL.
