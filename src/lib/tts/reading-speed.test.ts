// @vitest-environment happy-dom
import { expect, it } from "vitest";
import { readingSpeed } from "./reading-speed";

it("remembers the reader speed across messages of just one bot and resets at normal speed", () => {
  readingSpeed("finch", 1.5);
  expect(readingSpeed("lark")).toBe(1);
  expect(readingSpeed("finch")).toBe(1.5);
  readingSpeed("finch", 1);
  expect(readingSpeed("finch")).toBe(1);
});
