import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { limitHoldOptions, limitHoldRelease, SERVER_LIMIT_SCOPE } from "./limit-reset-host.ts";

function deps(moved: number) {
  return {
    recoverHold: vi.fn(() => moved),
    tick: vi.fn(() => Promise.resolve()),
    report: vi.fn(),
  };
}

describe("limitHoldRelease", () => {
  it("pulls waiting conversations forward when rows went back", () => {
    const d = deps(2);
    limitHoldRelease(d)("codex-main", 1_000);
    expect(d.recoverHold).toHaveBeenCalledWith("codex-main", 1_000);
    expect(d.tick).toHaveBeenCalledTimes(1);
  });

  it("does not tick when no row went back", () => {
    const d = deps(0);
    limitHoldRelease(d)("codex-main", 1_000);
    expect(d.tick).not.toHaveBeenCalled();
  });

  // The old assertion recovered only Codex and left every other engine on
  // the backup until the announced time. A window emptied early is over for
  // every engine. This does not change which backup is chosen.
  it("brings a conversation back when any engine's hold ends early", () => {
    const d = deps(2);
    limitHoldRelease(d)("claude-main", 1_000);
    expect(d.recoverHold).toHaveBeenCalledWith("claude-main", 1_000);
    expect(d.tick).toHaveBeenCalledTimes(1);
  });

  it("reports a failed tick instead of throwing", async () => {
    const error = new Error("tick failed");
    const d = { ...deps(1), tick: vi.fn(() => Promise.reject(error)) };
    limitHoldRelease(d)("codex-main", 1_000);
    await vi.waitFor(() => expect(d.report).toHaveBeenCalledWith(error));
  });
});

it("keeps person and server hold files separate, and an early end brings every engine back", () => {
  const store = { recoverHold: vi.fn(() => 1) };
  const failover = { tick: vi.fn(async () => {}) };
  const dataDir = "fixture-data";
  const options = limitHoldOptions(dataDir, store, failover);

  expect(options.holdsFile(SERVER_LIMIT_SCOPE)).toBe(join(dataDir, "limit-holds.json"));
  const ada = options.holdsFile("person:ada");
  const nimbus = options.holdsFile("person:nimbus");
  expect(ada).toMatch(/limit-holds-[0-9a-f]{16}\.json$/);
  expect(nimbus).toMatch(/limit-holds-[0-9a-f]{16}\.json$/);
  expect(ada).not.toBe(nimbus);
  expect(options.holdsFile("person:ada")).toBe(ada);

  // Same reason as above: Claude was left waiting until the announced time.
  options.onHoldReleased("claude-main", 1_000);
  options.onHoldReleased("codex-main", 2_000);
  expect(store.recoverHold).toHaveBeenCalledWith("claude-main", 1_000);
  expect(store.recoverHold).toHaveBeenCalledWith("codex-main", 2_000);
  expect(failover.tick).toHaveBeenCalledTimes(2);
});
