import { expect, it } from "vitest";

import { openAtLoginSupported } from "./open-at-login";

it("the sign-in choice is offered on macOS and Windows, and nowhere else", () => {
  expect(openAtLoginSupported("darwin")).toBe(true);
  expect(openAtLoginSupported("win32")).toBe(true);
  expect(openAtLoginSupported("linux")).toBe(false);
  expect(openAtLoginSupported("")).toBe(false);
});
