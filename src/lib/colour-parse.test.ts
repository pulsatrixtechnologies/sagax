import { describe, expect, it } from "vitest";
import { contrastRatio } from "./color-contrast";
import { chipForWhite, colourReadout, formatRatio, hexToHsv, hsvToHex, parseColourInput } from "./colour-parse";

describe("parseColourInput", () => {
  it("reads a 6-digit hex, a 3-digit hex and rgb()", () => {
    expect(parseColourInput("#01A492")).toBe("#01a492");
    expect(parseColourInput("01a492")).toBe("#01a492");
    expect(parseColourInput("#abc")).toBe("#aabbcc");
    expect(parseColourInput("abc")).toBe("#aabbcc");
    expect(parseColourInput("rgb(1, 164, 146)")).toBe("#01a492");
    expect(parseColourInput("rgb(1 164 146)")).toBe("#01a492");
    expect(parseColourInput("rgba(1, 164, 146, 0.4)")).toBe("#01a492");
    expect(parseColourInput("nope")).toBeNull();
    expect(parseColourInput("rgb(1, 300, 1)")).toBeNull();
    expect(parseColourInput("")).toBeNull();
  });

  it("round-trips red and a grey", () => {
    expect(hsvToHex(0, 1, 1)).toBe("#ff0000");
    const red = hexToHsv("#ff0000");
    expect(red.h).toBe(0);
    expect(red.s).toBe(1);
    expect(red.v).toBe(1);
    const grey = hexToHsv("#808080");
    expect(grey.s).toBe(0);
    expect(hsvToHex(grey.h, grey.s, grey.v)).toBe("#808080");
  });

  it("formats a ratio with a comma in French", () => {
    expect(formatRatio(4.54, "en")).toBe("4.5");
    expect(formatRatio(4.54, "fr-CA")).toBe("4,5");
  });

  it("warns when a colour is under 4.5:1", () => {
    const yellow = colourReadout("#eab308", "#ffffff");
    expect(yellow.surfaceWarns).toBe(true);
    expect(yellow.whiteWarns).toBe(true);
    const black = colourReadout("#000000", "#121212");
    expect(black.surfaceWarns).toBe(true);
    expect(black.whiteWarns).toBe(false);
    expect(contrastRatio("#ffffff", "#000000")).toBeGreaterThan(4.5);
    // Yellow is too light for white text, so the chip is deepened to 4.5:1. Black already clears it.
    expect(contrastRatio("#ffffff", yellow.chip)).toBeGreaterThanOrEqual(4.5);
    expect(yellow.chip).not.toBe("#eab308");
    expect(chipForWhite("#000000")).toBe("#000000");
    expect(black.chip).toBe("#000000");
  });
});
