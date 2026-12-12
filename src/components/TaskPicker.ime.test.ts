// @vitest-environment happy-dom
// The thread picker with an input method open (#4810, adapted to our picker):
// the Enter or Escape that picks a candidate is the candidate, not the
// shortcut. The search field switches no thread and closes nothing, the
// rename field saves nothing and cancels nothing. An input method shows
// itself two ways: the standard isComposing flag, or the keyCode 229 WebKit
// puts on the Enter that confirms a candidate (src/lib/send-key.ts).
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "@/lib/i18n";
import { REDUCED_FADE_MS } from "./MenuMotion";
import type { Group } from "@/state/store";

const fixture = vi.hoisted(() => ({
  showThreads: true,
  botThreads: false,
  personWorkThreads: false,
  location: "header" as "header" | "sidebar",
  dispatch: vi.fn(),
}));
vi.mock("@/lib/sidebar-bot-threads", () => ({ useSidebarBotThreads: () => fixture.botThreads }));
vi.mock("@/lib/person-work-threads", () => ({ usePersonWorkThreads: () => fixture.personWorkThreads }));
vi.mock("@/lib/thread-preferences", () => ({
  useShowThreads: () => fixture.showThreads,
  useThreadsLocationChoice: () => fixture.location,
  useThreadsMode: () => ((fixture.showThreads) ? fixture.location : "one") as "one" | "header" | "sidebar",
}));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  useStore: () => ({ state: { bots: [], groups: [] }, dispatch: fixture.dispatch }),
}));

const { GroupTaskPicker } = await import("./TaskPicker");

const group: Group = {
  id: "team", name: "Team", threadId: "current", memberIds: [], defaultResponder: { kind: "everyone" },
  bulletin: "", createdAt: 1, unread: false, messages: [],
  tasks: [{ threadId: "current", title: "Current chat", createdAt: 1 }, { threadId: "other", title: "Other chat", createdAt: 2 }],
};
const composing = [{ isComposing: true }, { keyCode: 229 }];

let host: HTMLDivElement;
let root: Root;

// the menu draws through a portal on <body> (AnchoredPopover)
const field = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
const search = () => field(t("task.search"));
const rename = () => field(t("task.renameAria"));

function press(target: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  flushSync(() => target.dispatchEvent(event));
  return event;
}

function type(target: HTMLInputElement, value: string): void {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  flushSync(() => {
    setValue.call(target, value);
    target.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** A rename starts where it does for a person: a double-click on the row. */
function startRename(): void {
  const row = document.querySelector<HTMLButtonElement>('[data-sidebar-thread-row="current"]')!;
  flushSync(() => row.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true })));
  type(rename()!, "新しい名前");
}

beforeEach(() => {
  fixture.showThreads = true;
  fixture.location = "header";
  fixture.dispatch.mockClear();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  document.documentElement.dataset.reducedMotion = "true";
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(GroupTaskPicker, { group })));
  flushSync(() => host.querySelector<HTMLButtonElement>("button")!.click());
});

afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  delete document.documentElement.dataset.reducedMotion;
});

function expectDismissed(): void {
  // Reduced motion keeps an inert picture until the fade ends, even
  // without animation events in happy-dom. [D-20261206-089]
  const input = search()!;
  expect(input.closest('[inert][aria-hidden="true"]')).not.toBeNull();
  expect(document.activeElement).not.toBe(input);
  flushSync(() => vi.advanceTimersByTime(REDUCED_FADE_MS));
  expect(search()).toBeNull();
}

describe("the thread picker with an input method open", () => {
  it.each(composing)("a composing search Enter picks no thread and closes nothing: %j", (init) => {
    search()!.focus();
    type(search()!, "Other");
    expect(press(search()!, "Enter", init).defaultPrevented).toBe(false);
    expect(search()?.value).toBe("Other");
    expect(search()!.closest("[inert]")).toBeNull();
    expect(fixture.dispatch).not.toHaveBeenCalled();
    // the same key without the input method still works
    expect(press(search()!, "Enter").defaultPrevented).toBe(true);
    expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith({ type: "switchGroupTask", groupId: "team", threadId: "other" });
    expectDismissed();
  });

  describe.each(["", "Other"])("with the search query %j open", (query) => {
    it.each(composing)("a composing search Escape clears nothing and dismisses nothing: %j", (init) => {
      search()!.focus();
      type(search()!, query);
      expect(press(search()!, "Escape", init).defaultPrevented).toBe(false);
      expect(search()?.value).toBe(query);
      // the picker's own window-level Escape listener never sees the key
      expect(search()!.closest("[inert]")).toBeNull();
      expect(fixture.dispatch).not.toHaveBeenCalled();
      expect(press(search()!, "Escape").defaultPrevented).toBe(true);
      if (query) {
        expect(search()?.value).toBe("");
        expect(search()!.closest("[inert]")).toBeNull();
        press(search()!, "Escape");
      }
      expectDismissed();
    });
  });

  it.each(composing)("a composing Enter saves no rename: %j", (init) => {
    startRename();
    expect(press(rename()!, "Enter", init).defaultPrevented).toBe(false);
    expect(rename()?.value).toBe("新しい名前");
    expect(fixture.dispatch).not.toHaveBeenCalled();
    expect(press(rename()!, "Enter").defaultPrevented).toBe(true);
    expect(fixture.dispatch).toHaveBeenCalledExactlyOnceWith({ type: "renameGroupTask", groupId: "team", threadId: "current", title: "新しい名前" });
    expect(rename()).toBeNull();
    expect(search()).not.toBeNull();
  });

  it.each(composing)("a composing Escape cancels no rename: %j", (init) => {
    startRename();
    expect(press(rename()!, "Escape", init).defaultPrevented).toBe(false);
    expect(rename()?.value).toBe("新しい名前");
    expect(rename()).not.toBeNull();
    expect(press(rename()!, "Escape").defaultPrevented).toBe(true);
    expect(rename()).toBeNull();
    expect(search()).not.toBeNull();
    // a cancelled rename writes nothing either way
    expect(fixture.dispatch).not.toHaveBeenCalled();
  });
});
