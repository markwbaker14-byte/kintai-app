import { describe, it, expect } from "vitest";
import { generateToken } from "../../src/lib/token.js";

describe("generateToken", () => {
  it("is url-safe and ~22 chars for 16 bytes", () => {
    const t = generateToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(t.length).toBeGreaterThanOrEqual(20);
  });
  it("is unique across calls", () => {
    const set = new Set(Array.from({ length: 100 }, () => generateToken()));
    expect(set.size).toBe(100);
  });
});
