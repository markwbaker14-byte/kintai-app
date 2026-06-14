export async function createEmployee(DB, { token, name, hourly_wage = null, commute_type = null, commute_fee = null }) {
  const created_at = new Date().toISOString();
  const { meta } = await DB.prepare(
    "INSERT INTO employees (token,name,hourly_wage,commute_type,commute_fee,created_at) VALUES (?,?,?,?,?,?)"
  ).bind(token, name, hourly_wage, commute_type, commute_fee, created_at).run();
  return { id: meta.last_row_id, token, name, hourly_wage, commute_type, commute_fee, active: 1, created_at };
}

export function getActiveEmployeeByToken(DB, token) {
  return DB.prepare("SELECT * FROM employees WHERE token=? AND active=1").bind(token).first();
}

export function getEmployeeById(DB, id) {
  return DB.prepare("SELECT * FROM employees WHERE id=?").bind(id).first();
}

export async function listEmployees(DB) {
  const { results } = await DB.prepare("SELECT * FROM employees ORDER BY active DESC, name").all();
  return results ?? [];
}

export function updateEmployee(DB, id, { name, hourly_wage, commute_type, commute_fee }) {
  return DB.prepare(
    "UPDATE employees SET name=?, hourly_wage=?, commute_type=?, commute_fee=? WHERE id=?"
  ).bind(name, hourly_wage ?? null, commute_type ?? null, commute_fee ?? null, id).run();
}

export function setActive(DB, id, active) {
  return DB.prepare("UPDATE employees SET active=? WHERE id=?").bind(active, id).run();
}

export function reissueToken(DB, id, token) {
  return DB.prepare("UPDATE employees SET token=? WHERE id=?").bind(token, id).run();
}

export function recordPunch(DB, { employee_id, type, punched_at, jst_date }) {
  return DB.prepare(
    "INSERT INTO punches (employee_id,type,punched_at,jst_date) VALUES (?,?,?,?)"
  ).bind(employee_id, type, punched_at, jst_date).run();
}

export async function getPunchesOnDate(DB, employee_id, jst_date) {
  const { results } = await DB.prepare(
    "SELECT * FROM punches WHERE employee_id=? AND jst_date=? ORDER BY punched_at"
  ).bind(employee_id, jst_date).all();
  return results ?? [];
}

export async function getRecentPunches(DB, employee_id, sinceJstDate) {
  const { results } = await DB.prepare(
    "SELECT employee_id, type, punched_at, jst_date FROM punches WHERE employee_id=? AND jst_date>=? ORDER BY punched_at"
  ).bind(employee_id, sinceJstDate).all();
  return results ?? [];
}

export function getSetting(DB, key) {
  return DB.prepare("SELECT value FROM settings WHERE key=?").bind(key).first("value");
}

export function setSetting(DB, key, value) {
  return DB.prepare(
    "INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value"
  ).bind(key, value).run();
}

export async function getMonthRows(DB, month) {
  const { results } = await DB.prepare(
    "SELECT p.employee_id, e.name, p.type, p.punched_at, p.jst_date " +
    "FROM punches p JOIN employees e ON e.id=p.employee_id " +
    "WHERE p.jst_date LIKE ? ORDER BY p.employee_id, p.punched_at"
  ).bind(`${month}-%`).all();
  return results ?? [];
}
