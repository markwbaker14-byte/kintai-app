export function sessionAmount(hours, wage) {
  if (hours == null || wage == null) return null;
  return Math.round(hours * wage);
}

export function monthlyTotals(employee, sessions, attendanceDays) {
  const wage = employee.hourly_wage ?? null;
  const totalHours = sessions.reduce((a, s) => a + (s.hours ?? 0), 0);
  const workAmount = wage == null ? null : Math.round(totalHours * wage);

  const fee = employee.commute_fee ?? null;
  let commuteTotal = null;
  if (fee != null && employee.commute_type) {
    commuteTotal = employee.commute_type === "daily"
      ? attendanceDays * fee
      : (attendanceDays >= 1 ? fee : 0);
  }

  return {
    attendanceDays,
    totalHours,
    wage,
    workAmount,
    commuteType: employee.commute_type ?? "",
    commuteFee: fee,
    commuteTotal,
    grandTotal: (workAmount ?? 0) + (commuteTotal ?? 0),
  };
}
