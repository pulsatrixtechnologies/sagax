// The per-attempt pairing id must stay unguessable even where
// crypto.randomUUID is missing (non-secure contexts): its fallback must not
// lean on Math.random, which is predictable and seeded from the clock.
import { afterEach, describe, expect, it, vi } from "vitest";
import { newAttemptId } from "@/lib/session";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("newAttemptId", () => {
  it("uses crypto.randomUUID when the runtime has it", () => {
    vi.stubGlobal("crypto", { randomUUID: () => "fixed-uuid" });
    expect(newAttemptId()).toBe("fixed-uuid");
  });

  it("falls back to crypto.getRandomValues, never Math.random, without randomUUID", () => {
    const getRandomValues = vi.fn((buf: Uint8Array) => {
      for (let i = 0; i < buf.length; i++) buf[i] = (i * 7 + 3) % 256;
      return buf;
    });
    vi.stubGlobal("crypto", { getRandomValues });
    const mathRandom = vi.spyOn(Math, "random");
    const id = newAttemptId();
    expect(getRandomValues).toHaveBeenCalled();
    expect(mathRandom).not.toHaveBeenCalled();
    expect(id.length).toBeGreaterThanOrEqual(32);
  });
});