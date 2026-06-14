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
