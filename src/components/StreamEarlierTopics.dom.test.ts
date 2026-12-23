// @vitest-environment happy-dom
// The one conversation scrolls to a topic's start only once every topic down
// to it has its page: one arriving later, above the live topic, would move
// the view off the topic just scrolled to.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const pages = vi.hoisted(() => ({ loaded: new Set<string>() }));
vi.mock("@/lib/use-segment-transcript", () => ({
  useSegmentTranscript: (threadId: string) => ({ messages: [], hasMore: false, reached: false, failed: false, loaded: pages.loaded.has(threadId), loadOlder: () => {} }),
}));
vi.mock("./ChatView.tsx-parts/MessagesList", () => ({ MessagesList: () => null }));
const store = vi.hoisted(() => {
  const state = { focusMessage: { threadId: "first", messageId: "", segment: true, nonce: 1, consumed: false } };
  // stable, as the store's is; the focus is consumed by the first ask
  return { state, dispatch: () => { state.focusMessage = { ...state.focusMessage, consumed: true }; } };
});
vi.mock("@/state/store-selector", () => ({
  useStoreSelector: (select: (state: unknown) => unknown) => select(store.state),
  useStoreDispatch: () => store.dispatch,
}));
vi.mock("@/lib/focus-message", () => ({ useFocusMessage: () => {} }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const { StreamEarlierTopics } = await import("./ChatView.tsx-parts/stream");
const { useStreamAnchor } = await import("./ChatView.tsx-parts/useStreamAnchor");
afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

it("scrolls once every topic down to the one asked for is in and measured", async () => {
  let frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) => frames.push(frame));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  const nextFrame = () => act(async () => { for (const frame of frames.splice(0)) frame(0); });
  const scrolled: string[] = [];
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) { scrolled.push(this.dataset.streamSegment!); });
  const tasks = ["first", "second", "live"].map((threadId, index) => ({ threadId, title: threadId, createdAt: index + 1 }));
  const bot = { id: "ada", threadId: "live", tasks };
  const onReached = () => {};
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  const draw = () => act(async () => {
    root.render(createElement(StreamEarlierTopics, { bot, rows: {}, place: {}, engine: undefined, scrollRef: { current: null }, followRef: { current: false }, reach: null, onReached, onQuote: () => {} } as never));
  });
  pages.loaded = new Set(["first"]);
  await draw();
  await nextFrame();
  await nextFrame();
  expect(scrolled).toEqual([]);
  pages.loaded = new Set(["first", "second"]);
  await draw();
  // the first frame is the one that measures and anchors the new rows
  await nextFrame();
  expect(scrolled).toEqual([]);
  await nextFrame();
  expect(scrolled).toEqual(["first"]);
  await act(async () => { root.unmount(); });
});

it("holds the reader still when a topic is drawn above already filled", async () => {
  let deliver: ResizeObserverCallback = () => {};
  const observed: Element[] = [];
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: ResizeObserverCallback) { deliver = callback; }
    observe(node: Element) { observed.push(node); }
    unobserve() {}
    disconnect() {}
  });
  const scroller = document.body.appendChild(document.createElement("div"));
  const wrapper = scroller.appendChild(document.createElement("div"));
  scroller.scrollTop = 100;
  function Anchored() {
    useStreamAnchor({ current: scroller }, { current: wrapper }, { current: false }, true);
    return null;
  }
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => { root.render(createElement(Anchored)); });
  const topic = document.createElement("section");
  topic.dataset.streamSegment = "older";
  vi.spyOn(topic, "getBoundingClientRect").mockReturnValue({ top: -100 } as DOMRect);
  await act(async () => { wrapper.prepend(topic); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(observed).toEqual([topic]);
  // its first measurement already has the whole page
  deliver([{ target: topic, borderBoxSize: [{ blockSize: 900 }] } as unknown as ResizeObserverEntry], {} as ResizeObserver);
  expect(scroller.scrollTop).toBe(1000);
  await act(async () => { root.unmount(); });
});
