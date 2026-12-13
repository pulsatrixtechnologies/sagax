// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { commitDraftText, getDraft } from "../lib/drafts";
import { lazyScreen } from "./lazy-screen";

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

it("saves the last keystroke before one reload and falls back on a second failure", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  let saved = "";
  const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {
    saved = getDraft({ getItem: key => localStorage.getItem(key), setItem: () => {} }, "leaf");
  });
  const root = createRoot(document.createElement("div"));
  try {
    commitDraftText("leaf", "unsent");
    for (const key of ["one", "two"]) {
      const Screen = lazyScreen("Garden", async (): Promise<() => null> => {
        throw new TypeError("Failed to fetch dynamically imported module");
      });
      flushSync(() => root.render(createElement(Screen, { key })));
      await vi.waitFor(() => expect(document.querySelector("[data-screen-unavailable]")).toBeTruthy());
      expect(reload).toHaveBeenCalledTimes(1);
      expect(saved).toBe("unsent");
    }
  } finally {
    root.unmount();
  }
});

it("keeps unsaved text and the manual fallback when storage refuses a write", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});
  const root = createRoot(document.createElement("div"));
  const Screen = lazyScreen("Garden", async (): Promise<() => null> => {
    throw new TypeError("Failed to fetch dynamically imported module");
  });
  const write = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new Error("full"); });
  try {
    commitDraftText("sprout", "still typing");
    root.render(createElement(Screen, {}));
    await vi.waitFor(() => expect(document.querySelector("[data-screen-unavailable]")).toBeTruthy());
    expect(write).toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(getDraft(localStorage, "sprout")).toBe("still typing");
  } finally {
    write.mockRestore();
    window.dispatchEvent(new Event("blur"));
    root.unmount();
  }
});
