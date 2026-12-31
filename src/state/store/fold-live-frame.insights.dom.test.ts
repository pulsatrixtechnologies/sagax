// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ChatNotice } from "@/components/ChatErrorBanner";
import { foldLiveFrame, type FoldLiveFrameCtx } from "./fold-live-frame";
import { initialState, type Action } from "./model";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => vi.unstubAllGlobals());

function receive() {
  const dispatch = vi.fn<(action: Action) => void>();
  foldLiveFrame({
    kind: "notify", insightsNotice: true,
    notification: { kind: "notice", botId: "", botName: "", threadId: "", title: "Insights", body: "Usage is recorded." },
  }, { dispatch, stateRef: { current: initialState } } as unknown as FoldLiveFrameCtx);
  return dispatch;
}

it("waits for the system show event before confirming", () => {
  const post = vi.fn().mockResolvedValue({});
  vi.stubGlobal("fetch", post);
  let show!: () => void;
  vi.stubGlobal("Notification", class {
    static permission = "granted";
    set onshow(fn: () => void) { show = fn; }
  });
  expect(receive()).not.toHaveBeenCalled();
  expect(post).not.toHaveBeenCalled();
  show();
  expect(post).toHaveBeenCalledWith("/api/insights/notice-shown", { method: "POST" });
});

it("with permission denied, waits for the existing chat notice to enter the viewport", () => {
  const post = vi.fn().mockResolvedValue({});
  vi.stubGlobal("fetch", post);
  vi.stubGlobal("Notification", { permission: "denied" });
  let visible!: (value: boolean) => void;
  vi.stubGlobal("IntersectionObserver", class {
    constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
      visible = (value) => cb([{ isIntersecting: value }]);
    }
    observe() {}
    disconnect() {}
  });
  const action = receive().mock.calls[0]?.[0];
  if (action?.type !== "notice") throw new Error("No in-app notice");
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    act(() => root.render(createElement(ChatNotice, { notice: action.notice })));
    expect(host.querySelector('[role="status"]')?.textContent).toContain("Usage is recorded.");
    visible(false);
    expect(post).not.toHaveBeenCalled();
    visible(true);
    expect(post).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
