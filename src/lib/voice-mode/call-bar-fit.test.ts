import { afterEach, describe, expect, it } from "vitest";
import { callBarFitsHeader, resetCallBarColumnPx, setCallBarColumnPx, callBarColumnPx } from "./call-bar-fit";

afterEach(() => {
  resetCallBarColumnPx();
});

describe("callBarFitsHeader", () => {
  it("keeps an unknown width in the header", () => {
    expect(callBarFitsHeader(0, false)).toBe(true);
    expect(callBarFitsHeader(0, true)).toBe(true);
  });

  it("fits a wide column, including push-to-talk", () => {
    expect(callBarFitsHeader(1000, true)).toBe(true);
    expect(callBarFitsHeader(1000, false)).toBe(true);
  });

  it("fits 424px without push-to-talk and drops below with it", () => {
    expect(callBarFitsHeader(424, false)).toBe(true);
    expect(callBarFitsHeader(424, true)).toBe(false);
  });

  it("drops a 360px column below the bar when push-to-talk is on", () => {
    expect(callBarFitsHeader(360, true)).toBe(false);
    expect(callBarFitsHeader(360, false)).toBe(false);
  });

  it("fits exactly when the leftover equals the content floor", () => {
    expect(callBarFitsHeader(418, false)).toBe(true);
    expect(callBarFitsHeader(417, false)).toBe(false);
  });

  it("publishes a measured column width", () => {
    setCallBarColumnPx(360);
    expect(callBarColumnPx()).toBe(360);
    setCallBarColumnPx(360);
    expect(callBarColumnPx()).toBe(360);
    resetCallBarColumnPx();
    expect(callBarColumnPx()).toBe(0);
  });
});
