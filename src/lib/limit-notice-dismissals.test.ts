// @vitest-environment happy-dom
// #8516: closings belong to the person who closed them (an account switch on this device), and the checks read
// the storage once per render.
import { beforeEach, expect, it } from "vitest";
import { dismissLimitNotice, dismissNotice, forgetNotice, readDismissals } from "./limit-notice-dismissals";

const LIMIT = { engine: "claude", window: "weekly" as const, resetsAt: Date.now() + 3_600_000 };

beforeEach(() => { window.localStorage.clear(); });

it("keeps each person's closing on one device: one person's dismissal never hides another's notice", () => {
  dismissLimitNotice("pr_a", LIMIT);
  dismissNotice("pr_a", "account:e1");
  expect(readDismissals("pr_a").limit(LIMIT)).toBe(true);
  expect(readDismissals("pr_a").notice("account:e1")).toBe(true);
  expect(readDismissals("pr_b").limit(LIMIT)).toBe(false);
  expect(readDismissals("pr_b").notice("account:e1")).toBe(false);
  // an unknown viewer (no principalId yet) is its own bucket, never pr_a's
  expect(readDismissals(null).limit(LIMIT)).toBe(false);
  expect(readDismissals(null).notice("account:e1")).toBe(false);
});

it("forgets only that person's notice", () => {
  dismissNotice("pr_a", "account:e1");
  dismissNotice("pr_b", "account:e1");
  forgetNotice("pr_a", "account:e1");
  expect(readDismissals("pr_a").notice("account:e1")).toBe(false);
  expect(readDismissals("pr_b").notice("account:e1")).toBe(true);
});

it("still matches the same window and the same account, as before the per-person key", () => {
  dismissLimitNotice("pr_a", LIMIT);
  const reader = readDismissals("pr_a");
  expect(reader.limit({ ...LIMIT, resetsAt: LIMIT.resetsAt! + 60_000 })).toBe(true); // a slightly different reading
  expect(reader.limit({ ...LIMIT, window: "5-hour" })).toBe(false); // a different window is a new notice
  expect(reader.limit({ ...LIMIT, engine: "codex" })).toBe(false); // another account
});