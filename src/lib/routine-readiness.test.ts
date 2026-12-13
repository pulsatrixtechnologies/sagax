import { afterEach, describe, expect, it, vi } from "vitest";
import { setLocale } from "./i18n";
import { routineReadinessLine } from "./routine-readiness";

const previousZone = process.env.TZ;
afterEach(() => {
  vi.useRealTimers();
  setLocale("en");
  if (previousZone === undefined) delete process.env.TZ;
  else process.env.TZ = previousZone;
});
describe("readiness timestamps in the viewer's time zone (#1945)", () => {
  it.each(["en", "fr"])("renders Flow failures and skipped live plans in %s (#1991)", locale => {
    setLocale(locale);
    const line = routineReadinessLine({ kind: "flow", code: "flow_plan", ok: false, line: "Wire failure", params: { step: "plan", error: "missing_reads Read first." } });
    expect(line).toContain("plan");
    expect(line).toContain("missing_reads Read first.");
    expect(line).not.toContain("Wire failure");
    const live = routineReadinessLine({ kind: "flow", code: "ready", ok: true, line: "", params: { live: "true" } });
    expect(live).toContain(locale === "fr" ? "n’a pas été vérifié" : "not checked");
  });
  it.each(["en", "fr"])("says in plain words when a solo routine's trigger cannot reach the server in %s (#4360)", locale => {
    setLocale(locale);
    const line = routineReadinessLine({ kind: "triggers", code: "trigger_unreachable", ok: false, line: "Wire line", params: { trigger: "Product watch", source: "Perspicax" } });
    expect(line).toContain("Product watch");
    expect(line).toContain(locale === "fr" ? "serveur d’organisation" : "organization server");
    expect(line).not.toContain("Wire line");
    const ready = routineReadinessLine({ kind: "triggers", code: "ready", ok: true, line: "Wire line", params: { kind: "triggers" } });
    expect(ready).toContain(locale === "fr" ? "déclencheurs" : "triggers");
    expect(ready).not.toMatch(/Perspicax|organi[sz]ation/i);
  });
  it("renders an unknown server code without throwing (#1991)", () => {
    expect(routineReadinessLine({ kind: "flow", code: "future_code", ok: false, line: "Server detail", params: { step: "plan" } } as never)).toBe("Server detail");
  });
  it.each(["en", "fr"])("uses short local times today and includes the date on other days in %s", (locale) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-04T16:00:00.000Z"));
    setLocale(locale);
    const check = { kind: "engine", ok: false, code: "engine_credits", line: "Server UTC line.", params: { engine: "Grok", at: "2026-11-04T14:30:00.000Z" } } as const;
    process.env.TZ = "America/Toronto";
    const toronto = routineReadinessLine(check);
    expect(toronto).toContain(locale === "en" ? "9:30 AM" : "9:30");
    expect(toronto).not.toMatch(/Nov|nov|2026|14:30|UTC|T14/);
    process.env.TZ = "Asia/Tokyo";
    const tokyo = routineReadinessLine(check);
    expect(tokyo).toContain(locale === "en" ? "Nov 4" : "4 nov.");
    expect(tokyo).toContain(locale === "en" ? "11:30 PM" : "23:30");
    process.env.TZ = "America/Toronto";
    const tomorrow = routineReadinessLine({ ...check, code: "engine_limit", params: { engine: "Grok", until: "2026-11-05T07:15:00.000Z" } });
    expect(tomorrow).toContain(locale === "en" ? "Nov 5" : "5 nov.");
    expect(tomorrow).toContain(locale === "en" ? "2:15 AM" : "2:15");
    expect(check.params.at).toBe("2026-11-04T14:30:00.000Z");
  });
  it("preserves labels in older runs and malformed timestamps", () => {
    for (const until of ["06:00 UTC", "2026-invalid"]) {
      expect(routineReadinessLine({ kind: "engine", ok: false, code: "engine_limit", line: "", params: { engine: "Grok", until } })).toContain(until);
    }
  });
});

import { checkSavedConnections } from "./routine-readiness";

it("checks the saved routine immediately and asks to reconnect only missing accounts", async () => {
  const request = vi.fn().mockResolvedValue({ checks: [
    { ok: false, code: "engine_signed_out", params: { engine: "Luna" } },
    { ok: false, code: "mcp_missing", params: { server: "Dawn" } },
    { ok: false, code: "computer_offline", line: "Offline" },
  ] });
  const notify = vi.fn();
  await checkSavedConnections("morning", request, notify);
  expect(request).toHaveBeenCalledWith("/api/routines/morning/check", { method: "POST" });
  expect(notify).toHaveBeenCalledOnce();
  expect(notify.mock.calls[0]![0]).toMatch(/Luna.*Dawn/s);
  expect(notify.mock.calls[0]![0]).not.toContain("Offline");
  await checkSavedConnections("morning", async () => ({ checks: [] }), notify);
  expect(notify).toHaveBeenCalledOnce();
  await checkSavedConnections("morning", async () => { throw new Error("unavailable"); }, notify);
  expect(notify).toHaveBeenCalledTimes(2);
});
