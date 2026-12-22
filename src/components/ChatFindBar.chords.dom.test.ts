// @vitest-environment happy-dom
// #8717: with the find bar open, Cmd/Ctrl+G goes to the next match and
// Cmd/Ctrl+Shift+G to the previous one in the dots layout, as the list
// published for the app that hosts that conversation says. Every other
// layout leaves those keys alone; Enter and the arrows work in all of them.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY, interfaceLayoutChoice, type InterfaceLayoutId } from "@/lib/interface-layout";

const fixture = vi.hoisted(() => ({ landed: [] as string[] }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(async () => ({ hits: [{ id: "a", at: 3 }, { id: "b", at: 2 }, { id: "c", at: 1 }] })),
}));
vi.mock("@/lib/focus-message", () => ({ landOnSearchHit: vi.fn(async (hit: { id: string }) => { fixture.landed.push(hit.id); }) }));

const { ChatFindBar } = await import("./ChatFindBar");
const { StoreProvider } = await import("@/state/store");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

async function mount(layout: InterfaceLayoutId) {
  interfaceLayoutChoice.set(layout);
  (window as unknown as { ogb?: unknown }).ogb = { platform: "darwin" };
  await act(async () => { root.render(createElement(StoreProvider, null, createElement(ChatFindBar, { threadId: "t1", onClose: () => {} }))); });
  const input = container.querySelector("input")!;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => { set.call(input, "room"); input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  fixture.landed.length = 0;
}

async function press(shiftKey: boolean) {
  const event = new KeyboardEvent("keydown", { key: shiftKey ? "G" : "g", metaKey: true, shiftKey, bubbles: true, cancelable: true });
  await act(async () => { document.body.dispatchEvent(event); });
  return event.defaultPrevented;
}

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  container.remove();
  vi.useRealTimers();
  delete (window as unknown as { ogb?: unknown }).ogb;
  interfaceLayoutChoice.set("sagax");
  localStorage.removeItem(INTERFACE_LAYOUT_KEY);
  vi.clearAllMocks();
});

describe("Cmd+G and Cmd+Shift+G with the find bar open", () => {
  it("go to the next and the previous match in the dots layout", async () => {
    await mount("dots");
    expect(await press(false)).toBe(true);
    expect(await press(false)).toBe(true);
    expect(await press(true)).toBe(true);
    expect(fixture.landed).toEqual(["b", "c", "b"]);
  });

  it.each(INTERFACE_LAYOUT_IDS.filter((id) => id !== "dots"))("are left alone in the %s layout", async (layout) => {
    await mount(layout);
    expect(await press(false)).toBe(false);
    expect(await press(true)).toBe(false);
    expect(fixture.landed).toEqual([]);
  });

  it("the real bar carries the field Cmd/Ctrl+L answers from anywhere (#8717)", async () => {
    await mount("dots");
    // the product's go-to-line chord takes this field (useDotsChords.ts)
    expect(document.querySelector("[data-chat-find] input")).toBe(container.querySelector("input"));
  });
});
