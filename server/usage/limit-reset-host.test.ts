import { describe, expect, it, vi } from "vitest";

import { codexHoldRelease } from "./limit-reset-host.ts";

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
