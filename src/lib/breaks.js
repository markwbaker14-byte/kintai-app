const UNIT_MIN = 30;

export function netBreakMinutes(dayPunches) {
  let n = 0;
  for (const p of dayPunches) {
    if (p.type === "break") n++;
    else if (p.type === "break_cancel") n--;
  }
  return Math.max(0, n) * UNIT_MIN;
}

// Deduct `breakMin` from complete sessions (hours != null) in order, cascading the
// remainder. Returns a parallel array of { workedHours, breakMinutes } aligned to `sessions`.
export function deductBreaks(sessions, breakMin) {
  let remaining = breakMin;
  return sessions.map((s) => {
    if (s.hours == null) return { workedHours: null, breakMinutes: 0 };
    const rawMin = Math.round(s.hours * 60);
    const deduct = Math.min(rawMin, remaining);
    remaining -= deduct;
    return { workedHours: (rawMin - deduct) / 60, breakMinutes: deduct };
  });
}
