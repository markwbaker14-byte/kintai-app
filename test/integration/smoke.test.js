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

import { resetDb, seedEmployee } from "../helpers/db.js";

describe("db helper", () => {
  it("resets and seeds", async () => {
    await resetDb();
    const e = await seedEmployee({ name: "テスト" });
    const row = await env.DB.prepare("SELECT name FROM employees WHERE id=?").bind(e.id).first();
    expect(row.name).toBe("テスト");
  });
});
