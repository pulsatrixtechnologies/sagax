// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { selectLayoutForViewport } from "@/testing/layout-viewport";
import { ComposerNotices } from "./Composer.tsx-parts/ComposerNotices";
import { ChatStaleBanner } from "./ChatErrorBanner";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("groups queued sends once, keeps retry and reserves danger for a failure", async () => {
  selectLayoutForViewport("duet");
  vi.stubGlobal("navigator", { onLine: false });
  const host = document.createElement("div");
  const root = createRoot(host);
  const retry = vi.fn();
  const queued = { id: "a", sendId: "a", requestText: "Hello", text: "Hello", threadId: "one", offline: true };
  try {
    await act(async () => root.render([
      createElement(ChatStaleBanner, { key: "banner" }),
      createElement(ComposerNotices, {
        key: "composer", draftId: "one", onRetryFailed: retry,
        failedSends: [queued, { ...queued, id: "b" }, { ...queued, id: "c", offline: false }],
      }),
    ]));
    expect(host.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(host.querySelectorAll(".text-danger")).toHaveLength(1);
    const buttons = host.querySelectorAll<HTMLButtonElement>('[role="status"] button');
    expect(buttons).toHaveLength(4);
    buttons[0]!.click();
    expect(retry).toHaveBeenCalledWith(queued);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
