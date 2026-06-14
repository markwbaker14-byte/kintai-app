import { describe, it, expect } from "vitest";
import { jstParts, pad2 } from "../../src/lib/time.js";

describe("jstParts", () => {
  it("crosses midnight into JST", () => {
    const t = Date.parse("2026-06-04T23:30:00Z");
    expect(jstParts(t).date).toBe("2026-06-05");
    expect(jstParts(t).time).toBe("08:30");
  });
  it("builds a label", () => {
    const t = Date.parse("2026-06-04T00:01:00Z"); // JST 09:01
    expect(jstParts(t).label).toBe("6/04 09:01");
  });
  it("pads", () => { expect(pad2(3)).toBe("03"); });
});
