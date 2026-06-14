const CAVEAT = "※ 支給目安は申告された休憩のみ反映した概算で、残業・割増・時間まるめは考慮しません。正式な給与計算ではありません。";
const DETAIL_HEADER = ["氏名", "日付", "出勤", "退勤", "休憩(分)", "実働時間", "時給", "支給目安", "状態"];
const SUMMARY_HEADER = ["氏名", "出勤日数", "休憩合計(分)", "合計実働時間", "時給", "支給目安(勤務)", "交通費区分", "交通費(単価)", "交通費合計", "合計支給目安"];

export function csvCell(v) {
  const s = String(v ?? "");
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const row = (cells) => cells.map(csvCell).join(",");

export function buildExportCsv({ month, view, detailRows, summaryRows }) {
  const parts = [CAVEAT];
  if (view === "detail" || view === "both") {
    parts.push("【明細】", row(DETAIL_HEADER));
    for (const d of detailRows) parts.push(row([d.name, d.date, d.inTime, d.outTime, d.breakText, d.hoursText, d.wageText, d.amountText, d.status]));
  }
  if (view === "both") parts.push("");
  if (view === "summary" || view === "both") {
    parts.push(`【月次合計】 ${month}`, row(SUMMARY_HEADER));
    for (const s of summaryRows) parts.push(row([s.name, s.attendanceDays, s.breakText, s.totalHoursText, s.wageText, s.workAmountText, s.commuteType, s.commuteFeeText, s.commuteTotalText, s.grandTotalText]));
  }
  return "﻿" + parts.join("\r\n");
}
