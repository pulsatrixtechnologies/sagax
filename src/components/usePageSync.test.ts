import { expect, it, vi } from "vitest";
import { failure } from "./usePageSync";

vi.mock("@/state/store", () => ({}));

it("only promises another attempt for an automatically synchronized page", () => {
  expect(failure("rate_limited")).toBe("GitHub asks you to wait.");
  expect(failure("rate_limited", true)).toBe("GitHub asks you to wait. Sagax will try again.");
  expect(failure("access_denied", true)).toMatch(/Access denied/);
});
