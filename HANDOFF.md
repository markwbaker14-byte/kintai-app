# LINE Attendance Bot — Handoff for Claude Code

Read this first, then `README.md` and `src/index.js`. This document is the context
transfer for continuing the build in Claude Code.

## Working style

The maintainer architects and reviews; the agent implements. Move fast on obvious next steps,
prefer root-cause fixes over workarounds, and report what changed rather than asking
permission for settled decisions. The "Design decisions" section below records choices
that are intentional — do not "fix" them. the maintainer's standing conventions
(direct/critical feedback, honest pushback) apply on top of this.

## What this project is

A LINE Official Account attendance bot for casual / auxiliary time tracking. One-tap
clock-in and clock-out from a LINE rich menu. It is explicitly **not** payroll-grade:
the data is self-reported taps, not an objective labor-time record, and there is no
legal-compliance, overtime, or break handling. If it ever becomes the basis for payroll
or overtime pay the premise changes and it must be redesigned — that is out of current
scope.

## Stack

- Cloudflare Workers — serverless webhook plus a CSV export endpoint. Vanilla JS, ESM,
  zero dependencies.
- Cloudflare D1 (SQLite) — storage.
- LINE Messaging API — rich menu postbacks in, reply messages out.
- Dev environment: Windows / PowerShell. Wrangler via `npx wrangler`.

## Current state

Done and in the repo:

- `src/index.js` — webhook with HMAC-SHA256 signature verification, follow/enrollment
  flow, postback punch recording, reply confirmation; plus `GET /export` CSV endpoint.
  Helper functions are exported at the bottom for unit testing (harmless at runtime).
- `schema.sql` — `employees` and `punches` tables with indexes.
- `wrangler.jsonc` — config with D1 binding `DB`. `database_id` is a placeholder to fill
  in after `wrangler d1 create`.
- `test.mjs` — Node test harness for the pure logic. 14 checks pass: JST boundary,
  signature (valid / tampered / wrong-secret), session pairing (normal, overnight,
  forgot-out, orphan-out), CSV header.
- `README.md` — deploy steps and gotchas.

Not built yet: the rich menu (the immediate next step), and any live end-to-end punch
test against a real channel.

## Repo layout

- `src/index.js` — the Worker (routing, webhook, export).
- `schema.sql` — D1 schema.
- `wrangler.jsonc` — Wrangler config / D1 binding.
- `test.mjs` — pure-logic tests, run with `node test.mjs`.
- `README.md` — deploy and operations notes.
- `HANDOFF.md` — this file.

## Design decisions (intentional — do not revert)

- **Append-only punch log, no current-state column.** `punches` is insert-only. There is
  deliberately no `is_clocked_in` flag. Double-taps and forgotten clock-outs cannot
  corrupt any state; they surface at export time as session statuses. Do not add a state
  column or mutate existing punches.
- **JST date as the grouping key.** Workers run in UTC. Each punch stores `punched_at`
  (UTC ISO8601) and `jst_date` (YYYY-MM-DD in JST, i.e. UTC+9). All grouping and reporting
  is by `jst_date`. `jstParts(ts)` is the single source of truth for conversion — reuse
  it, don't reimplement date math inline.
- **Reply-only, no push.** Every confirmation uses the reply token. LINE does not count
  reply messages toward the message quota, so the free Communication plan costs nothing.
  No push or reminder messages are sent. Adding reminders later consumes the push quota
  and changes the cost profile — flag it before implementing.
- **Name-based enrollment, no anti-spoofing.** On follow or first text message, the user
  sends their name and it is written to `employees`. There is no identity verification;
  acceptable for the auxiliary use case. Don't add location or anti-spoofing controls
  unless scope changes.
- **Static rich menu + server-side validation.** The menu shows both 出勤 and 退勤 at all
  times; the server records whatever is tapped. No per-user menu swapping. Simpler and
  sufficient for v1.
- **Session pairing happens at export time.** `pairSessions` walks each user's punches in
  time order, pairs in→out, attributes a session to the clock-in's date (so overnight
  pairs stay intact across midnight), and emits unmatched punches with status 退勤打刻なし
  or 出勤打刻なし rather than dropping them.
- **CSV ships with a UTF-8 BOM** so Excel opens it without mojibake. Keep the BOM.
- **Export token in the query string** is a known tradeoff: it lands in access logs. Fine
  for casual internal use. Move it to an Authorization header if the export becomes more
  exposed.
- **Always 200 on the webhook after a valid signature.** Per-event errors are logged and
  swallowed so LINE does not retry the whole batch. Invalid signature returns 401.

## Out of scope (do not build without the maintainer's go-ahead)

Breaks / 休憩 punching, payroll or legal-compliance features, overtime calculation, a
correction UI, a manager dashboard or LIFF app, push reminders, anti-spoofing, and
multi-tenant support. The minimal scope is clock-in/out, enrollment, and CSV export.

## Immediate next step: the rich menu

The webhook cannot be exercised end-to-end until the rich menu exists. Build three things:

1. A menu image — a single PNG (2500×843 for one row, or 2500×1686 for taller), visually
   split into two tap areas labelled 出勤 and 退勤.
2. A `richmenu.json` defining two `postback` areas, with data `action=in` for 出勤 and
   `action=out` for 退勤, matching what `parseAction` expects in `src/index.js`.
3. A script runnable from PowerShell (Node or curl) that creates the rich menu, uploads
   the image, and sets it as the default menu via the Messaging API. It needs
   `LINE_CHANNEL_ACCESS_TOKEN`.

Then run a live test: friend-add → send a name → tap 出勤 then 退勤 → confirm rows land in
`punches` → call `/export?token=...&month=YYYY-MM` and check the CSV.

## Runbook (PowerShell)

```powershell
# 1. Create the D1 database, then paste the returned id into wrangler.jsonc
npx wrangler d1 create line-kintai

# 2. Apply the schema to the remote DB
npx wrangler d1 execute line-kintai --remote --file=schema.sql

# 3. Set secrets (never commit these)
npx wrangler secret put LINE_CHANNEL_SECRET
npx wrangler secret put LINE_CHANNEL_ACCESS_TOKEN
npx wrangler secret put EXPORT_TOKEN

# 4. Deploy
npx wrangler deploy
```

In the LINE Developers console, set the webhook URL to
`https://<worker>.workers.dev/webhook` and enable "Use webhook". In LINE Official Account
Manager, turn **off** 応答メッセージ (auto-reply) and あいさつメッセージ — otherwise LINE's
default responses fire alongside the bot's replies.

## Secrets and env

`LINE_CHANNEL_SECRET`, `LINE_CHANNEL_ACCESS_TOKEN`, `EXPORT_TOKEN` are Worker secrets set
via `wrangler secret put`. D1 is bound as `DB`. Nothing sensitive is committed.

## Testing

`node test.mjs` covers the pure logic (JST conversion, signature, session pairing, CSV).
Worker-runtime testing — D1 queries, the reply fetch, end-to-end signature over a real
request body — needs `wrangler dev` / miniflare, which is not set up yet. Standing it up
is a reasonable early task before the live channel test.

## Open questions for the maintainer

- Name change: once a user is enrolled, the text path no longer updates their name. Add a
  command (e.g. a keyword) if name correction is needed.
- CSV: session-grain rows are the current output. A per-person monthly totals view could
  be added if the client wants a summary rather than raw sessions.
- Reminders: deferred. Revisit only if the auxiliary use case needs nudges, and price the
  push-quota cost at that point.
