import { describe, it, expect } from "vitest";
import { netBreakMinutes, deductBreaks } from "../../src/lib/breaks.js";

const p = (type) => ({ type });

describe("netBreakMinutes", () => {
  it("counts 30 min per break", () => expect(netBreakMinutes([p("break"), p("break")])).toBe(60));
  it("subtracts cancels", () => expect(netBreakMinutes([p("break"), p("break"), p("break_cancel")])).toBe(30));
  it("floors at 0", () => expect(netBreakMinutes([p("break_cancel")])).toBe(0));
  it("ignores in/out", () => expect(netBreakMinutes([p("in"), p("out"), p("break")])).toBe(30));
});

describe("deductBreaks", () => {
  it("deducts from a single session", () => {
    const r = deductBreaks([{ hours: 8 }], 60); // 480min - 60 = 420 = 7h
    expect(r).toEqual([{ workedHours: 7, breakMinutes: 60 }]);
  });
  it("cascades across sessions in order", () => {
    const r = deductBreaks([{ hours: 0.5 }, { hours: 8 }], 60); // 30 + 30 from next
    expect(r[0]).toEqual({ workedHours: 0, breakMinutes: 30 });
    expect(r[1]).toEqual({ workedHours: 7.5, breakMinutes: 30 });
  });
  it("floors worked at 0 when breaks exceed worked", () => {
    const r = deductBreaks([{ hours: 0.25 }], 60); // 15min worked, 60 break -> 0, only 15 deducted
    expect(r).toEqual([{ workedHours: 0, breakMinutes: 15 }]);
  });
  it("leaves incomplete sessions (null hours) untouched", () => {
    const r = deductBreaks([{ hours: null }], 30);
    expect(r).toEqual([{ workedHours: null, breakMinutes: 0 }]);
  });
});
