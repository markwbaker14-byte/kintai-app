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
    // The response body must carry a UTF-8 BOM (EF BB BF) so Excel reads the
    // Japanese as UTF-8. Read the raw bytes, because Response.text()'s UTF-8
    // decoder transparently strips a single leading BOM.
    const bytes = new Uint8Array(await res.clone().arrayBuffer());
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);
    // Decode with ignoreBOM so the leading U+FEFF survives for the assertion.
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
    expect(text.charCodeAt(0)).toBe(0xfeff);
    expect(text).toContain("【明細】");
    expect(text).toContain("【月次合計】 2026-06");
    expect(text).toContain("山田 太郎");
    expect(text).toContain("8000"); // 8h × 1000 work amount
    expect(text).toContain("8500"); // work 8000 + commute 1 day × 500
  });
});
