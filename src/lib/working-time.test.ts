import { describe, expect, it } from "vitest";
import { formatElapsed } from "./working-time";

describe("formatElapsed", () => {
  it("counts whole seconds below a minute", () => {
    expect(formatElapsed(0)).toBe("0 s");
    expect(formatElapsed(999)).toBe("0 s");
    expect(formatElapsed(42_000)).toBe("42 s");
    expect(formatElapsed(59_999)).toBe("59 s");
  });

  it("switches to zero-padded minutes at 60s", () => {
    expect(formatElapsed(60_000)).toBe("1 m 00 s");
    expect(formatElapsed(125_000)).toBe("2 m 05 s");
    expect(formatElapsed(3_600_000)).toBe("60 m 00 s");
  });

  it("clamps clock skew to zero instead of going negative", () => {
    expect(formatElapsed(-5_000)).toBe("0 s");
  });
});
