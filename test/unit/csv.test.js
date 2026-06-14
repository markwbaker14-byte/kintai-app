import { describe, it, expect } from "vitest";
import { buildExportCsv, csvCell } from "../../src/lib/csv.js";

const detailRows = [{ name: "山田 太郎", date: "2026-06-02", inTime: "09:00", outTime: "17:00", breakText: "60", hoursText: "7.00", wageText: "1000", amountText: "7000", status: "OK" }];
const summaryRows = [{ name: "山田 太郎", attendanceDays: 2, breakText: "60", totalHoursText: "7.00", wageText: "1000", workAmountText: "7000", commuteType: "daily", commuteFeeText: "500", commuteTotalText: "1000", grandTotalText: "8000" }];

describe("csvCell", () => {
  it("quotes commas", () => expect(csvCell("a,b")).toBe('"a,b"'));
  it("escapes quotes", () => expect(csvCell('a"b')).toBe('"a""b"'));
});

describe("buildExportCsv", () => {
  it("both view: BOM, caveat, both headers", () => {
    const csv = buildExportCsv({ month: "2026-06", view: "both", detailRows, summaryRows });
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).split("\r\n");
    expect(lines[0]).toContain("正式な給与計算ではありません");
    expect(lines).toContain("【明細】");
    expect(lines).toContain("氏名,日付,出勤,退勤,休憩(分),実働時間,時給,支給目安,状態");
    expect(lines).toContain("【月次合計】 2026-06");
    expect(lines).toContain("氏名,出勤日数,休憩合計(分),合計実働時間,時給,支給目安(勤務),交通費区分,交通費(単価),交通費合計,合計支給目安");
  });
  it("summary view omits detail", () => {
    const csv = buildExportCsv({ month: "2026-06", view: "summary", detailRows, summaryRows });
    expect(csv).not.toContain("【明細】");
    expect(csv).toContain("【月次合計】");
  });
});
