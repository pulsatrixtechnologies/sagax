// @vitest-environment happy-dom
import { act, createElement, startTransition, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useTranscriptViewport } from "./use-transcript-viewport";

vi.mock("@/lib/focus-message", () => ({ useFocusMessage: () => {} }));
vi.mock("@/state/store-selector", () => ({
  useStoreSelector: (read: (state: unknown) => unknown) => read({ focusMessage: null, loadingOlder: {} }),
  useStoreDispatch: () => vi.fn(),
  useStreamSelector: (read: (state: unknown) => unknown) => read({ streaming: {} }),
}));

it("retains the same rows when React retries a suspended prepend (#11721)", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  let resume!: () => void;
  const pending = new Promise<void>(resolve => { resume = resolve; });
  let waiting = true;
  let load!: () => void;
  let view!: ReturnType<typeof useTranscriptViewport>;
  function Child() {
    if (waiting) throw pending;
    return null;
  }
  function Pane() {
    const [start, setStart] = useState(150);
    load = () => setStart(0);
    const messages = Array.from({ length: 300 - start }, (_, i) => ({ id: String(start + i) }));
    view = useTranscriptViewport({ ownerId: "bot", threadId: "thread", messages, pinOn: [], hasMore: true });
    return createElement("div", { ref: view.scrollRef }, !start && createElement(Child));
  }
  try {
    await act(async () => root.render(createElement(Pane)));
    const pane = view.scrollRef.current!;
    Object.defineProperties(pane, { scrollHeight: { value: 5000 }, clientHeight: { value: 500 } });
    pane.scrollTop = 2000;
    await act(async () => view.stopFollowing());
    const before = view.windowedMessages.map(row => row.id);
    await act(async () => startTransition(load));
    waiting = false;
    await act(async () => { resume(); await pending; });
    expect(view.windowedMessages.map(row => row.id)).toEqual(before);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
