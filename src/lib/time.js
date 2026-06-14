const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function pad2(n) {
  return String(n).padStart(2, "0");
}

export function jstParts(ts) {
  const d = new Date(ts + JST_OFFSET_MS);
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const date = `${d.getUTCFullYear()}-${pad2(m)}-${pad2(day)}`;
  const time = `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
  return { date, time, label: `${m}/${pad2(day)} ${time}` };
}
