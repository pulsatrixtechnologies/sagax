// @vitest-environment happy-dom
// #10176: closing the find bar (X or Escape) puts the caret back in the
// composer; before, the focus was left on the page body and the next
// keystroke went nowhere.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(async () => ({ hits: [] })),
}));
vi.mock("@/lib/focus-message", () => ({ landOnSearchHit: vi.fn(async () => {}) }));

const { ChatFindBar } = await import("./ChatFindBar");
const { StoreProvider } = await import("@/state/store");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  root.unmount();
  container.remove();
});

async function mount() {
  await act(async () => {
    root.render(createElement(StoreProvider, null, createElement(
      "div",
      null,
      createElement("div", { "data-tour": "composer" }, createElement("textarea")),
      createElement(ChatFindBar, { threadId: "t1", onClose: () => {} }),
    )));
  });
  return {
    findInput: container.querySelector("input") as HTMLInputElement,
    composerInput: container.querySelector("textarea") as HTMLTextAreaElement,
    // the bar's own buttons, in order: previous, next, close
    buttons: [...container.querySelectorAll("button")],
  };
}

describe("ChatFindBar close focus (#10176)", () => {
  it("keeps the full accessible name alongside a short placeholder (#11363)", async () => {
    const { findInput } = await mount();
    expect(findInput.placeholder).toBe("Search");
    expect(findInput.getAttribute("aria-label")).toBe("Find in this conversation");
  });

  it("gives the query its own row in a narrow conversation pane", async () => {
    const { findInput, buttons } = await mount();
    const bar = findInput.closest("[data-chat-find]")!;
    expect(bar.classList).toContain("@container");
    expect(findInput.parentElement!.className).toMatch(/@max-\[.+?\]:grid/);
    expect(findInput.className).toMatch(/@max-\[.+?\]:col-span-4/);
    expect(buttons).toHaveLength(3);
  });

  it("puts the focus back in the composer when the X closes the bar", async () => {
    const { findInput, composerInput, buttons } = await mount();
    expect(document.activeElement).toBe(findInput);
    await act(async () => { buttons[buttons.length - 1].click(); });
    expect(document.activeElement).toBe(composerInput);
  });

  it("puts the focus back in the composer on Escape", async () => {
    const { findInput, composerInput } = await mount();
    expect(document.activeElement).toBe(findInput);
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(async () => { findInput.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(composerInput);
  });
});
