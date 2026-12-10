import { describe, expect, it, vi } from "vitest";
import { createParseArchiveOutcome } from "./parseArchiveOutcome.ts";

// Unit tests for the leaf server/index-leaves/parseArchiveOutcome.ts.
// The function is pure: it reads only the LAST line of the extraction
// command's stdout and returns { extracted, reason? } or null. All it
// reaches out for is getHost(), which it must call on every invocation.

function setup() {
  const getHost = vi.fn(() => ({}));
  const parseArchiveOutcome = createParseArchiveOutcome(getHost);
  return { getHost, parseArchiveOutcome };
}

describe("parseArchiveOutcome: reading the last line of stdout", () => {
  it("returns { extracted: true } from a single JSON line", () => {
    const { parseArchiveOutcome } = setup();
    expect(parseArchiveOutcome('{"extracted":true}')).toEqual({ extracted: true });
  });

  it("returns { extracted: false, reason } with the reason carried through", () => {
    const { parseArchiveOutcome } = setup();
    expect(parseArchiveOutcome('{"extracted":false,"reason":"too big"}')).toEqual({
      extracted: false,
      reason: "too big",
    });
  });

  it("ignores noise lines and reads only the final JSON line", () => {
    const { parseArchiveOutcome } = setup();
    const stdout = [
      "unpacking bundle...",
      "warning: skipping entry",
      '{"extracted":false,"reason":"checksum mismatch"}',
    ].join("\n");
    expect(parseArchiveOutcome(stdout)).toEqual({ extracted: false, reason: "checksum mismatch" });
  });

  it("trims surrounding whitespace around the last line", () => {
    const { parseArchiveOutcome } = setup();
    expect(parseArchiveOutcome('  {"extracted":true}  \n')).toEqual({ extracted: true });
  });
});

describe("parseArchiveOutcome: the extracted flag and reason field", () => {
  it("treats any value other than the literal true as not extracted", () => {
    const { parseArchiveOutcome } = setup();
    expect(parseArchiveOutcome('{"extracted":"yes"}')).toEqual({ extracted: false });
    expect(parseArchiveOutcome('{"extracted":1}')).toEqual({ extracted: false });
    expect(parseArchiveOutcome("{}")).toEqual({ extracted: false });
  });

  it("keeps a string reason and omits a reason of any other type", () => {
    const { parseArchiveOutcome } = setup();
    expect(parseArchiveOutcome('{"extracted":false,"reason":42}')).toEqual({ extracted: false });
    expect(parseArchiveOutcome('{"extracted":false,"reason":null}')).toEqual({ extracted: false });
    expect(parseArchiveOutcome('{"extracted":false,"reason":{"code":"X"}}')).toEqual({ extracted: false });
    expect(parseArchiveOutcome('{"extracted":true,"reason":""}')).toEqual({ extracted: true, reason: "" });
  });
});

describe("parseArchiveOutcome: unparseable output yields null", () => {
  it("returns null on empty output", () => {
    const { parseArchiveOutcome } = setup();
    expect(parseArchiveOutcome("")).toBe(null);
  });

  it("returns null when the last line is not JSON", () => {
    const { parseArchiveOutcome } = setup();
    expect(parseArchiveOutcome('{"extracted":true}\nprocess exited with code 1')).toBe(null);
  });

  it("returns null when the last line is JSON null (reading .extracted of null throws)", () => {
    const { parseArchiveOutcome } = setup();
    // JSON.parse("null") parses fine, but value.extracted throws a
    // TypeError on null, which the leaf's catch turns into null.
    expect(parseArchiveOutcome("null")).toBe(null);
  });
});

describe("parseArchiveOutcome: host usage", () => {
  it("calls getHost once per invocation, passing it nothing", () => {
    const { getHost, parseArchiveOutcome } = setup();
    expect(parseArchiveOutcome('{"extracted":true}')).toEqual({ extracted: true });
    expect(parseArchiveOutcome("not json")).toBe(null);
    expect(getHost).toHaveBeenCalledTimes(2);
    expect(getHost).toHaveBeenCalledWith();
  });
});