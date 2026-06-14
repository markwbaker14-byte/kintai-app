import { pairSessions, hoursText } from "./sessions.js";
import { monthlyTotals } from "./money.js";
import { sessionAmount } from "./money.js";
import { netBreakMinutes, deductBreaks } from "./breaks.js";

const yen = (n) => (n == null ? "" : String(n));

export function buildReport(employees, punchRows, month) {
  const sorted = [...punchRows].sort(
    (a, b) => a.employee_id - b.employee_id || a.punched_at.localeCompare(b.punched_at)
  );
  const sessions = pairSessions(sorted);

  // group punches and sessions by employee+date
  const dayPunches = new Map();
  for (const r of sorted) {
    const k = `${r.employee_id}|${r.jst_date}`;
    (dayPunches.get(k) ?? dayPunches.set(k, []).get(k)).push(r);
  }
  const daySessions = new Map();
  for (const s of sessions) {
    const k = `${s.employeeId}|${s.date}`;
    (daySessions.get(k) ?? daySessions.set(k, []).get(k)).push(s);
  }

  // per-session worked/break via cascade deduction
  const result = new Map(); // session obj -> { workedHours, breakMinutes }
  for (const [k, daySess] of daySessions) {
    const brk = netBreakMinutes(dayPunches.get(k) ?? []);
    deductBreaks(daySess, brk).forEach((res, i) => result.set(daySess[i], res));
  }

  const empById = new Map(employees.map((e) => [e.id, e]));

  const detailRows = sessions.map((s) => {
    const emp = empById.get(s.employeeId);
    const wage = emp?.hourly_wage ?? null;
    const r = result.get(s) ?? { workedHours: s.hours, breakMinutes: 0 };
    return {
      name: s.name,
      date: s.date,
      inTime: s.inTime,
      outTime: s.outTime,
      breakText: r.breakMinutes ? String(r.breakMinutes) : "",
      hoursText: hoursText(r.workedHours),
      wageText: yen(wage),
      amountText: yen(sessionAmount(r.workedHours, wage)),
      status: s.status,
    };
  });

  // attendance = distinct dates with >=1 in/out punch (break-only excluded)
  const attendance = new Map();
  for (const r of sorted) {
    if (r.type !== "in" && r.type !== "out") continue;
    (attendance.get(r.employee_id) ?? attendance.set(r.employee_id, new Set()).get(r.employee_id)).add(r.jst_date);
  }

  const summaryRows = employees
    .map((emp) => {
      const empSessions = sessions.filter((s) => s.employeeId === emp.id);
      const days = attendance.get(emp.id)?.size ?? 0;
      if (empSessions.length === 0 && days === 0) return null;
      const adjusted = empSessions.map((s) => ({ hours: result.get(s)?.workedHours ?? s.hours }));
      const totalBreakMin = empSessions.reduce((a, s) => a + (result.get(s)?.breakMinutes ?? 0), 0);
      const t = monthlyTotals(emp, adjusted, days);
      return {
        name: emp.name,
        attendanceDays: t.attendanceDays,
        breakText: totalBreakMin ? String(totalBreakMin) : "",
        totalHoursText: t.totalHours ? t.totalHours.toFixed(2) : "0.00",
        wageText: yen(t.wage),
        workAmountText: yen(t.workAmount),
        commuteType: t.commuteType,
        commuteFeeText: yen(t.commuteFee),
        commuteTotalText: yen(t.commuteTotal),
        grandTotalText: yen(t.grandTotal),
      };
    })
    .filter(Boolean);

  return { detailRows, summaryRows };
}
