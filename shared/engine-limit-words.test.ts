import { describe, expect, it } from "vitest";
import { isEngineLimitWords } from "./engine-limit-words.ts";

describe("isEngineLimitWords (#6173)", () => {
  it("recognizes a usage limit", () => {
    expect(isEngineLimitWords("You have reached your weekly limit")).toBe(true);
    expect(isEngineLimitWords("usage limit reached")).toBe(true);
  });

  it("recognizes an out-of-credit refusal", () => {
    expect(isEngineLimitWords("Payment required")).toBe(true);
    expect(isEngineLimitWords("insufficient credits")).toBe(true);
  });

  it("recognizes the extra-usage credits sentence", () => {
    expect(isEngineLimitWords("This model runs on extra usage for your account, and those credits are used up")).toBe(true);
  });

  it("leaves other causes alone", () => {
    expect(isEngineLimitWords("Unexpected token in JSON")).toBe(false);
    expect(isEngineLimitWords("")).toBe(false);
  });
});