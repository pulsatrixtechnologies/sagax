import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { codexHoldRelease, limitHoldOptions, SERVER_LIMIT_SCOPE } from "./limit-reset-host.ts";

function deps(kind: string | undefined, moved: number) {
  return {
    driverKind: vi.fn(() => kind),
    recoverHold: vi.fn(() => moved),
    tick: vi.fn(() => Promise.resolve()),
    report: vi.fn(),
  };
}

describe("codexHoldRelease", () => {
  it("pulls a Codex engine's waiting conversations forward when rows went back", () => {
    const d = deps("codex", 2);
    codexHoldRelease(d)("codex-main", 1_000);
    expect(d.recoverHold).toHaveBeenCalledWith("codex-main", 1_000);
    expect(d.tick).toHaveBeenCalledTimes(1);
  });

  it("does not tick when no row went back", () => {
    const d = deps("codex", 0);
    codexHoldRelease(d)("codex-main", 1_000);
    expect(d.tick).not.toHaveBeenCalled();
  });

  it("leaves other engines on their own clock", () => {
    const d = deps("claude", 3);
    codexHoldRelease(d)("claude-main", 1_000);
    expect(d.recoverHold).not.toHaveBeenCalled();
    expect(d.tick).not.toHaveBeenCalled();
  });

  it("reports a failed tick instead of throwing", async () => {
    const error = new Error("tick failed");
    const d = { ...deps("codex", 1), tick: vi.fn(() => Promise.reject(error)) };
    codexHoldRelease(d)("codex-main", 1_000);
    await vi.waitFor(() => expect(d.report).toHaveBeenCalledWith(error));
  });
});

it("keeps person and server hold files separate while recovering only Codex turns", () => {
  const store = { recoverHold: vi.fn(() => 1) };
  const failover = { tick: vi.fn(async () => {}) };
  const registry = new Map([["codex-main", { driverKind: "codex" }], ["claude-main", { driverKind: "claude" }]]);
  const dataDir = "fixture-data";
  const options = limitHoldOptions(dataDir, registry, store, failover);

  expect(options.holdsFile(SERVER_LIMIT_SCOPE)).toBe(join(dataDir, "limit-holds.json"));
  const ada = options.holdsFile("person:ada");
  const nimbus = options.holdsFile("person:nimbus");
  expect(ada).toMatch(/limit-holds-[0-9a-f]{16}\.json$/);
  expect(nimbus).toMatch(/limit-holds-[0-9a-f]{16}\.json$/);
  expect(ada).not.toBe(nimbus);
  expect(options.holdsFile("person:ada")).toBe(ada);

  options.onHoldReleased("claude-main", 1_000);
  options.onHoldReleased("codex-main", 2_000);
  expect(store.recoverHold).toHaveBeenCalledExactlyOnceWith("codex-main", 2_000);
  expect(failover.tick).toHaveBeenCalledTimes(1);
});
