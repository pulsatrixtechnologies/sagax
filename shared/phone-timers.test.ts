import { expect, it } from "vitest";
import { checkPhoneToolResult, parsePhoneToolArgs, phoneToolAccess, phoneToolGrantKey } from "./phone-tools.ts";

const timerId = "96bcaf37-a30c-477b-b07a-a5631a71a6f6";
const start = { action: "start_timer", durationSeconds: 90 };
const cancel = { action: "cancel_timer", timerId };

for (const args of [start, cancel]) {
  it(`validates ${args.action} as an independent write`, () => {
    expect(parsePhoneToolArgs("alarms", args).ok).toBe(true);
    expect(phoneToolAccess("alarms", args)).toBe("write");
    expect(phoneToolGrantKey("alarms", args)).toBe(`alarms:write:${args.action}`);
  });
}
it("rejects malformed timer arguments", () => {
  for (const durationSeconds of [0, -1, 1.5, Infinity, "90", undefined]) {
    expect(parsePhoneToolArgs("alarms", { ...start, durationSeconds }).ok).toBe(false);
  }
  expect(parsePhoneToolArgs("alarms", { ...cancel, timerId: "unknown" }).ok).toBe(false);
});
it("requires a timer response matching the operation and ID, including on older phones", () => {
  const running = { timerId, status: "countdown" };
  const stopped = { timerId, status: "cancelled" };
  expect(checkPhoneToolResult("alarms", start, running)).toEqual({ ok: true, result: running });
  expect(checkPhoneToolResult("alarms", cancel, stopped)).toEqual({ ok: true, result: stopped });
  expect(checkPhoneToolResult("alarms", start, { alarms: [] }).ok).toBe(false);
  expect(checkPhoneToolResult("alarms", cancel, running).ok).toBe(false);
  expect(checkPhoneToolResult("alarms", cancel, { ...stopped, timerId: crypto.randomUUID() }).ok).toBe(false);
});

// The phone must be able to name the target and receive its ID through the server.
it("accepts a named day timer and rejects longer durations", () => {
  expect(parsePhoneToolArgs("alarms", { ...start, label: "Tea", durationSeconds: 86400 }).ok).toBe(true);
  expect(parsePhoneToolArgs("alarms", { ...start, durationSeconds: 86401 }).ok).toBe(false);
});
it("keeps the cancellation ID of a created alarm", () => {
  const args = { action: "create", label: "Tea", hour: 7, minute: 0 };
  const created = { label: "Tea", hour: 7, minute: 0, enabled: true, timerId };
  expect(checkPhoneToolResult("alarms", args, { created })).toEqual({ ok: true, result: { created } });
});
