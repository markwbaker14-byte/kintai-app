import { jstParts } from "./time.js";
import { netBreakMinutes } from "./breaks.js";

export function pairSessions(rows) {
  const out = [];
  let currentUser = null;
  let openIn = null;
  const flush = () => { if (openIn) { out.push(session(openIn, null)); openIn = null; } };
  for (const r of rows) {
    if (r.employee_id !== currentUser) { flush(); currentUser = r.employee_id; }
    if (r.type === "in") { flush(); openIn = r; }
    else if (r.type === "out") {
      if (openIn) { out.push(session(openIn, r)); openIn = null; }
      else out.push(session(null, r));
    }
  }
  flush();
  return out;
}

export function session(inRow, outRow) {
  const ref = inRow || outRow;
  const inTime = inRow ? jstParts(Date.parse(inRow.punched_at)).time : "";
  const outTime = outRow ? jstParts(Date.parse(outRow.punched_at)).time : "";
  let hours = null;
  let status = "OK";
  if (inRow && outRow) hours = (Date.parse(outRow.punched_at) - Date.parse(inRow.punched_at)) / 3600000;
  else if (inRow) status = "退勤打刻なし";
  else status = "出勤打刻なし";
  return { employeeId: ref.employee_id, name: ref.name || "(未登録)", date: ref.jst_date, inTime, outTime, hours, status };
}

export function hoursText(h) {
  return h == null ? "" : h.toFixed(2);
}

// todayPunches: one employee's punches for one jst_date, time-ordered (all types).
export function deriveTodayState(todayPunches) {
  const io = todayPunches.filter((p) => p.type === "in" || p.type === "out");
  const breakMin = netBreakMinutes(todayPunches);
  const breakCount = breakMin / 30;
  let base;
  if (io.length === 0) base = { kind: "none" };
  else {
    const last = io[io.length - 1];
    const t = jstParts(Date.parse(last.punched_at)).time;
    base = last.type === "in" ? { kind: "in", since: t } : { kind: "out", at: t };
  }
  return { ...base, breakMin, breakCount };
}
