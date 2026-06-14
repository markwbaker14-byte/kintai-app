import { match } from "./router.js";
import * as db from "./db.js";
import { jstParts } from "./lib/time.js";
import { deriveTodayState, pairSessions } from "./lib/sessions.js";
import { netBreakMinutes } from "./lib/breaks.js";
import { punchPage, errorPage, stateText, adminPage, breakText } from "./views.js";
import { generateToken } from "./lib/token.js";
import { buildReport } from "./lib/report.js";
import { buildExportCsv } from "./lib/csv.js";

const html = (body, status = 200) => new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "Content-Type": "application/json; charset=utf-8" } });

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

// 7-day window start in JST date space (simple: subtract days from the ms then convert)
function recentSince(todayJst, days) {
  const base = Date.parse(todayJst + "T00:00:00Z") - days * 86400000;
  return new Date(base).toISOString().slice(0, 10);
}

const seeOther = (location) => new Response(null, { status: 303, headers: { Location: location } });
const numOrNull = (v) => {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const typeOrNull = (v) => (v === "daily" || v === "monthly" ? v : null);

async function requireAdmin(env, DB, key) {
  if (!key) return false;
  const stored = await db.getSetting(DB, "admin_key");
  if (stored !== null) return key === stored;
  return Boolean(env.ADMIN_TOKEN) && key === env.ADMIN_TOKEN;
}

async function readForm(req) {
  try {
    const ct = req.headers.get("Content-Type") || "";
    if (ct.includes("application/json")) return await req.json();
    const fd = await req.formData();
    return Object.fromEntries(fd.entries());
  } catch {
    return {};
  }
}

async function adminPageHandler(req, env, params, url) {
  if (!(await requireAdmin(env, env.DB, url.searchParams.get("key")))) return new Response("Unauthorized", { status: 401 });
  const employees = await db.listEmployees(env.DB);
  const month = jstParts(Date.now()).date.slice(0, 7);
  return html(adminPage({
    employees, origin: url.origin, month,
    adminKey: url.searchParams.get("key"),
    rotated: url.searchParams.get("rotated") === "1",
  }));
}

async function adminCreateHandler(req, env) {
  const f = await readForm(req);
  if (!(await requireAdmin(env, env.DB, f.key))) return new Response("Unauthorized", { status: 401 });
  if (!f.name || !String(f.name).trim()) return new Response("name required", { status: 400 });
  await db.createEmployee(env.DB, {
    token: generateToken(), name: String(f.name).trim(),
    hourly_wage: numOrNull(f.hourly_wage), commute_type: typeOrNull(f.commute_type), commute_fee: numOrNull(f.commute_fee),
  });
  return seeOther(`/admin?key=${encodeURIComponent(f.key)}`);
}

async function adminUpdateHandler(req, env, params) {
  const f = await readForm(req);
  if (!(await requireAdmin(env, env.DB, f.key))) return new Response("Unauthorized", { status: 401 });
  if (!f.name || !String(f.name).trim()) return new Response("name required", { status: 400 });
  await db.updateEmployee(env.DB, Number(params.id), {
    name: String(f.name).trim(), hourly_wage: numOrNull(f.hourly_wage),
    commute_type: typeOrNull(f.commute_type), commute_fee: numOrNull(f.commute_fee),
  });
  return seeOther(`/admin?key=${encodeURIComponent(f.key)}`);
}

async function adminReissueHandler(req, env, params) {
  const f = await readForm(req);
  if (!(await requireAdmin(env, env.DB, f.key))) return new Response("Unauthorized", { status: 401 });
  await db.reissueToken(env.DB, Number(params.id), generateToken());
  return seeOther(`/admin?key=${encodeURIComponent(f.key)}`);
}

async function adminReissueKeyHandler(req, env) {
  const f = await readForm(req);
  if (!(await requireAdmin(env, env.DB, f.key))) return new Response("Unauthorized", { status: 401 });
  const newKey = generateToken();
  await db.setSetting(env.DB, "admin_key", newKey);
  return seeOther(`/admin?key=${encodeURIComponent(newKey)}&rotated=1`);
}

async function adminDeactivateHandler(req, env, params) {
  const f = await readForm(req);
  if (!(await requireAdmin(env, env.DB, f.key))) return new Response("Unauthorized", { status: 401 });
  await db.setActive(env.DB, Number(params.id), 0);
  return seeOther(`/admin?key=${encodeURIComponent(f.key)}`);
}

async function adminActivateHandler(req, env, params) {
  const f = await readForm(req);
  if (!(await requireAdmin(env, env.DB, f.key))) return new Response("Unauthorized", { status: 401 });
  await db.setActive(env.DB, Number(params.id), 1);
  return seeOther(`/admin?key=${encodeURIComponent(f.key)}`);
}

async function exportHandler(req, env, params, url) {
  if (!(await requireAdmin(env, env.DB, url.searchParams.get("key")))) return new Response("Unauthorized", { status: 401 });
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

const routes = [
  { method: "GET", pattern: "/p/:token", handler: punchPageHandler },
  { method: "POST", pattern: "/api/punch", handler: punchApiHandler },
  { method: "GET", pattern: "/admin", handler: adminPageHandler },
  { method: "POST", pattern: "/admin/employees", handler: adminCreateHandler },
  { method: "POST", pattern: "/admin/employees/:id", handler: adminUpdateHandler },
  { method: "POST", pattern: "/admin/employees/:id/reissue", handler: adminReissueHandler },
  { method: "POST", pattern: "/admin/employees/:id/deactivate", handler: adminDeactivateHandler },
  { method: "POST", pattern: "/admin/employees/:id/activate", handler: adminActivateHandler },
  { method: "POST", pattern: "/admin/reissue-admin-key", handler: adminReissueKeyHandler },
  { method: "GET", pattern: "/export", handler: exportHandler },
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
