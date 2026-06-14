import { describe, it, expect } from "vitest";
import { sessionAmount, monthlyTotals } from "../../src/lib/money.js";

describe("sessionAmount", () => {
  it("rounds hours × wage", () => expect(sessionAmount(8.48, 1200)).toBe(10176));
  it("blank when wage null", () => expect(sessionAmount(8, null)).toBe(null));
  it("blank when hours null", () => expect(sessionAmount(null, 1200)).toBe(null));
});

describe("monthlyTotals", () => {
  const sessions = [{ hours: 8 }, { hours: 9 }, { hours: null }]; // 17 paid h
  it("daily commute multiplies by attendance days", () => {
    const t = monthlyTotals({ hourly_wage: 1000, commute_type: "daily", commute_fee: 500 }, sessions, 3);
    expect(t.workAmount).toBe(17000);
    expect(t.commuteTotal).toBe(1500);
    expect(t.grandTotal).toBe(18500);
    expect(t.attendanceDays).toBe(3);
  });
  it("monthly commute is flat when attended", () => {
    const t = monthlyTotals({ hourly_wage: 1000, commute_type: "monthly", commute_fee: 8000 }, sessions, 12);
    expect(t.commuteTotal).toBe(8000);
  });
  it("monthly commute is 0 when no attendance", () => {
    const t = monthlyTotals({ hourly_wage: 1000, commute_type: "monthly", commute_fee: 8000 }, [], 0);
    expect(t.commuteTotal).toBe(0);
  });
  it("null wage → null workAmount, commute still counts", () => {
    const t = monthlyTotals({ hourly_wage: null, commute_type: "daily", commute_fee: 500 }, sessions, 2);
    expect(t.workAmount).toBe(null);
    expect(t.commuteTotal).toBe(1000);
    expect(t.grandTotal).toBe(1000);
  });
});
