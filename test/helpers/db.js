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
  await env.DB.exec("DROP TABLE IF EXISTS settings");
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
