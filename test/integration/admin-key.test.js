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
