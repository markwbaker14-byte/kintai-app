import { describe, it, expect } from "vitest";
import { punchPage, errorPage, esc, adminPage, breakText } from "../../src/views.js";

describe("esc", () => {
  it("escapes HTML", () => expect(esc('<a>&"')).toBe("&lt;a&gt;&amp;&quot;"));
});

describe("punchPage", () => {
  const html = punchPage({
    employee: { token: "tok123", name: "山田 太郎" },
    state: { kind: "in", since: "09:01" },
    recent: [{ date: "6/03", inTime: "09:02", outTime: "18:30", status: "OK" }],
  });
  it("shows the name and both buttons", () => {
    expect(html).toContain("山田 太郎");
    expect(html).toContain("出勤");
    expect(html).toContain("退勤");
  });
  it("embeds the token for the API call", () => expect(html).toContain("tok123"));
  it("shows working state", () => expect(html).toContain("出勤中"));
});

describe("errorPage", () => {
  it("renders a message", () => expect(errorPage("リンクが無効です")).toContain("リンクが無効です"));
});

describe("escaping hardening", () => {
  it("escapes < in the embedded token (no </script> breakout)", () => {
    const html = punchPage({ employee: { token: "a</script>b", name: "x" }, state: { kind: "none" }, recent: [] });
    expect(html).toContain("a\\u003c/script>b");      // token's < was escaped
    expect(html).not.toContain("a</script>b");          // raw breakout sequence absent
  });
  it("adminPage escapes a malicious staff name", () => {
    const html = adminPage({ employees: [{ name: "<script>alert(1)</script>", token: "tok", hourly_wage: null, commute_type: null, commute_fee: null, active: 1 }], origin: "https://h", month: "2026-06" });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });
  it("admin copy button uses a data-link attribute, not inline onclick", () => {
    const html = adminPage({ employees: [{ name: "A", token: "tok", hourly_wage: null, commute_type: null, commute_fee: null, active: 1 }], origin: "https://h", month: "2026-06" });
    expect(html).toContain('data-link="https://h/p/tok"');
    expect(html).not.toContain("onclick=");
  });
});

describe("break UI", () => {
  it("breakText shows minutes and count, or なし", () => {
    expect(breakText({ breakMin: 60, breakCount: 2 })).toContain("60分");
    expect(breakText({ breakMin: 0, breakCount: 0 })).toContain("なし");
  });
  it("punch page renders both break buttons and the break display", () => {
    const html = punchPage({ employee: { token: "t", name: "X" }, state: { kind: "none", breakMin: 0, breakCount: 0 }, recent: [] });
    expect(html).toContain('data-action="break"');
    expect(html).toContain('data-action="break_cancel"');
    expect(html).toContain("休憩30分");
    expect(html).toContain('id="break"');
  });
});

describe("adminPage management controls", () => {
  const active = adminPage({
    employees: [{ id: 7, name: "<b>太郎</b>", token: "tok", hourly_wage: 1200, commute_type: "monthly", commute_fee: 8000, active: 1 }],
    origin: "https://h", month: "2026-06", adminKey: "KEY",
  });

  it("renders edit, reissue, and deactivate forms with the employee id", () => {
    expect(active).toContain('action="/admin/employees/7"');
    expect(active).toContain('action="/admin/employees/7/reissue"');
    expect(active).toContain('action="/admin/employees/7/deactivate"');
  });

  it("prefills the edit name input escaped, not raw", () => {
    expect(active).toContain('value="&lt;b&gt;太郎&lt;/b&gt;"');
    expect(active).not.toContain('value="<b>太郎</b>"');
  });

  it("carries the admin key in every form (add + edit + reissue/deactivate)", () => {
    const count = (active.match(/name="key" value="KEY"/g) || []).length;
    expect(count).toBeGreaterThanOrEqual(3);
  });

  it("marks the current commute_type as selected", () => {
    expect(active).toContain('value="monthly" selected');
  });

  it("renders the activate form and 無効 badge for an inactive employee", () => {
    const inactive = adminPage({
      employees: [{ id: 7, name: "太郎", token: "tok", hourly_wage: 1200, commute_type: "monthly", commute_fee: 8000, active: 0 }],
      origin: "https://h", month: "2026-06", adminKey: "KEY",
    });
    expect(inactive).toContain('action="/admin/employees/7/activate"');
    expect(inactive).toContain("（無効）");
  });
});
