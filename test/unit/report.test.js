import { describe, it, expect } from "vitest";
import { buildReport } from "../../src/lib/report.js";

const iso = (s) => new Date(Date.parse(s)).toISOString();
const p = (employee_id, type, s, name) => ({ employee_id, name, type, punched_at: iso(s), jst_date: s.slice(0, 10) });

describe("buildReport", () => {
  const employees = [
    { id: 1, name: "山田 太郎", hourly_wage: 1000, commute_type: "daily", commute_fee: 500 },
  ];
  const rows = [
    p(1, "in", "2026-06-02T00:00:00Z", "山田 太郎"),
    p(1, "out", "2026-06-02T08:00:00Z", "山田 太郎"), // 8h, JST 2026-06-02
    p(1, "in", "2026-06-03T00:00:00Z", "山田 太郎"),  // forgot out, JST 2026-06-03
  ];
  const { detailRows, summaryRows } = buildReport(employees, rows, "2026-06");

  it("detail has one row per session with formatted amount", () => {
    expect(detailRows.length).toBe(2);
    expect(detailRows[0]).toMatchObject({ name: "山田 太郎", hoursText: "8.00", wageText: "1000", amountText: "8000", status: "OK" });
    expect(detailRows[1]).toMatchObject({ status: "退勤打刻なし", hoursText: "", amountText: "" });
  });

  it("summary counts 2 attendance days and commute 2×500", () => {
    expect(summaryRows.length).toBe(1);
    expect(summaryRows[0]).toMatchObject({
      name: "山田 太郎", attendanceDays: 2, totalHoursText: "8.00",
      workAmountText: "8000", commuteType: "daily", commuteFeeText: "500",
      commuteTotalText: "1000", grandTotalText: "9000",
    });
  });
});

describe("buildReport with breaks", () => {
  const iso = (s) => new Date(Date.parse(s)).toISOString();
  const pr = (employee_id, type, s, name) => ({ employee_id, name, type, punched_at: iso(s), jst_date: s.slice(0,10) });
  const employees = [{ id: 1, name: "山田 太郎", hourly_wage: 1000, commute_type: "daily", commute_fee: 500 }];
  const rows = [
    pr(1, "in",  "2026-06-02T00:00:00Z", "山田 太郎"), // 09:00
    pr(1, "break", "2026-06-02T03:00:00Z", "山田 太郎"),
    pr(1, "break", "2026-06-02T04:00:00Z", "山田 太郎"), // 60 min break
    pr(1, "out", "2026-06-02T08:00:00Z", "山田 太郎"), // 17:00 -> 8h raw, 7h worked
  ];
  const { detailRows, summaryRows } = buildReport(employees, rows, "2026-06");
  it("detail: worked hours net of break + break column", () => {
    expect(detailRows[0]).toMatchObject({ breakText: "60", hoursText: "7.00", amountText: "7000", status: "OK" });
  });
  it("summary: break total, net worked, amount, commute", () => {
    expect(summaryRows[0]).toMatchObject({
      attendanceDays: 1, breakText: "60", totalHoursText: "7.00",
      workAmountText: "7000", commuteTotalText: "500", grandTotalText: "7500",
    });
  });
  it("break-only day does not count as attendance", () => {
    const r2 = buildReport(employees, [pr(1, "break", "2026-06-03T03:00:00Z", "山田 太郎")], "2026-06");
    expect(r2.summaryRows).toEqual([]); // no in/out, no session, no attendance
  });
});
