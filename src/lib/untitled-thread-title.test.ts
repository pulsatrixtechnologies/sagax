import { describe, expect, it } from "vitest";

import { setLocale } from "./i18n";
import { threadTitleForDisplay } from "./untitled-thread-title";

describe("threadTitleForDisplay", () => {
  it("reads the untitled sentinel in the app language (#10231)", () => {
    setLocale("fr");
    expect(threadTitleForDisplay("New thread")).toBe("Nouveau fil");
    setLocale("en");
    expect(threadTitleForDisplay("New thread")).toBe("New thread");
  });
  it("passes a named title through untouched", () => {
    expect(threadTitleForDisplay("Deploy the app")).toBe("Deploy the app");
  });
  it("keeps an empty or missing title as is", () => {
    expect(threadTitleForDisplay(undefined)).toBe("");
  });
});
it("reads old topic links even when the destination was cut short", () => {
  expect(threadTitleForDisplay("Voir [Plan.pdf](/api/threads/topic…")).toBe("Voir Plan.pdf");
  expect(threadTitleForDisplay("Voir /api/threads/topic/files/doc")).toBe("Voir");
});

it("preserves unrelated paths alongside document links", () => {
  expect(threadTitleForDisplay("Check /api/orders [Plan.pdf](/api/threads/t/files/f)")).toBe("Check /api/orders Plan.pdf");
});
