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

describe("break punches", () => {
  it("accepts break and break_cancel types", async () => {
    const e = await db.createEmployee(env.DB, { token: "tb", name: "B" });
    await db.recordPunch(env.DB, { employee_id: e.id, type: "break", punched_at: "2026-06-06T01:00:00.000Z", jst_date: "2026-06-06" });
    await db.recordPunch(env.DB, { employee_id: e.id, type: "break_cancel", punched_at: "2026-06-06T01:05:00.000Z", jst_date: "2026-06-06" });
    const rows = await db.getPunchesOnDate(env.DB, e.id, "2026-06-06");
    expect(rows.map((r) => r.type)).toEqual(["break", "break_cancel"]);
  });
});
