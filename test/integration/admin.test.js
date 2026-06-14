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
  it("prefills the admin key into the form and CSV link", async () => {
    await seedEmployee({ token: "t", name: "A" });
    const res = await call(new Request("https://x/admin?key=test-admin"));
    const html = await res.text();
    expect(html).toContain('name="key" value="test-admin"');
    expect(html).toContain("/export?key=test-admin&month=");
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

describe("update + activate", () => {
  it("updates name/wage/commute via POST /admin/employees/:id", async () => {
    const e = await seedEmployee({ token: "u" });
    const res = await call(new Request(`https://x/admin/employees/${e.id}`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form({ key: "test-admin", name: "新名", hourly_wage: "1500", commute_type: "daily", commute_fee: "600" }),
    }));
    expect(res.status).toBe(303);
    const row = await env.DB.prepare("SELECT * FROM employees WHERE id=?").bind(e.id).first();
    expect(row.name).toBe("新名");
    expect(row.hourly_wage).toBe(1500);
    expect(row.commute_type).toBe("daily");
    expect(row.commute_fee).toBe(600);
  });

  it("reactivates via POST /admin/employees/:id/activate", async () => {
    const e = await seedEmployee({ token: "a" });
    await env.DB.prepare("UPDATE employees SET active=0 WHERE id=?").bind(e.id).run();
    const res = await call(new Request(`https://x/admin/employees/${e.id}/activate`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form({ key: "test-admin" }),
    }));
    expect(res.status).toBe(303);
    const row = await env.DB.prepare("SELECT active FROM employees WHERE id=?").bind(e.id).first();
    expect(row.active).toBe(1);
  });

  it("401s on activate with a wrong/missing key", async () => {
    const e = await seedEmployee({ token: "a2" });
    const wrong = await call(new Request(`https://x/admin/employees/${e.id}/activate`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: form({ key: "nope" }),
    }));
    expect(wrong.status).toBe(401);
    const missing = await call(new Request(`https://x/admin/employees/${e.id}/activate`, { method: "POST" }));
    expect(missing.status).toBe(401);
  });
});

describe("admin robustness", () => {
  it("malformed/empty body does not yield an unauthenticated 500", async () => {
    // no body, no content-type
    const r1 = await call(new Request("https://x/admin/employees", { method: "POST" }));
    expect(r1.status).toBe(401);
    // malformed JSON
    const r2 = await call(new Request("https://x/admin/employees", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{not json",
    }));
    expect(r2.status).toBe(401);
  });
  it("update with valid key but missing name → 400", async () => {
    const e = await seedEmployee({ token: "t" });
    const res = await call(new Request(`https://x/admin/employees/${e.id}`, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form({ key: "test-admin" }), // no name
    }));
    expect(res.status).toBe(400);
  });
});
