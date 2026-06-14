import { describe, it, expect } from "vitest";
import { pairSessions, deriveTodayState, hoursText } from "../../src/lib/sessions.js";

const iso = (s) => new Date(Date.parse(s)).toISOString();
const row = (employee_id, type, s, name = "Test") => ({
  employee_id, name, type, punched_at: iso(s), jst_date: s.slice(0, 10),
});

describe("pairSessions", () => {
  const rows = [
    row(1, "in", "2026-06-04T00:01:00Z"),
    row(1, "out", "2026-06-04T08:30:00Z"), // 8.483h
    row(1, "in", "2026-06-05T00:00:00Z"),  // forgot out
    row(1, "in", "2026-06-06T00:00:00Z"),
    row(1, "out", "2026-06-06T09:00:00Z"), // 9h
    row(1, "out", "2026-06-07T01:00:00Z"), // orphan out
  ];
  const s = pairSessions(rows);
  it("produces 4 sessions", () => expect(s.length).toBe(4));
  it("pairs normally", () => { expect(hoursText(s[0].hours)).toBe("8.48"); expect(s[0].status).toBe("OK"); });
  it("flags forgot-out", () => expect(s[1].status).toBe("退勤打刻なし"));
  it("pairs again", () => expect(hoursText(s[2].hours)).toBe("9.00"));
  it("flags orphan out", () => expect(s[3].status).toBe("出勤打刻なし"));
  it("splits users", () => {
    const two = pairSessions([row(1, "in", "2026-06-04T00:00:00Z"), row(2, "out", "2026-06-04T01:00:00Z")]);
    expect(two.map((x) => x.status)).toEqual(["退勤打刻なし", "出勤打刻なし"]);
  });
});

describe("deriveTodayState", () => {
  it("none → 未打刻", () => expect(deriveTodayState([]).kind).toBe("none"));
  it("last in → working", () => {
    const st = deriveTodayState([row(1, "in", "2026-06-06T00:01:00Z")]);
    expect(st.kind).toBe("in");
    expect(st.since).toBe("09:01");
  });
  it("last out → done", () => {
    const st = deriveTodayState([row(1, "in", "2026-06-06T00:01:00Z"), row(1, "out", "2026-06-06T09:00:00Z")]);
    expect(st.kind).toBe("out");
    expect(st.at).toBe("18:00");
  });
});

describe("deriveTodayState with breaks", () => {
  const iso = (s) => new Date(Date.parse(s)).toISOString();
  const row = (type, s) => ({ employee_id: 1, name: "X", type, punched_at: iso(s), jst_date: s.slice(0,10) });
  it("derives kind from the last in/out, not a later break", () => {
    const st = deriveTodayState([row("in","2026-06-06T00:01:00Z"), row("break","2026-06-06T03:00:00Z")]);
    expect(st.kind).toBe("in");
    expect(st.since).toBe("09:01");
    expect(st.breakMin).toBe(30);
    expect(st.breakCount).toBe(1);
  });
  it("reports zero breaks when none", () => {
    const st = deriveTodayState([row("in","2026-06-06T00:01:00Z")]);
    expect(st.breakMin).toBe(0);
    expect(st.breakCount).toBe(0);
  });
});
