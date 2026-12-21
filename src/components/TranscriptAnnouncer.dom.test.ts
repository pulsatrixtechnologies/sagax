// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { setLocale } from "@/lib/i18n";
import type { TranscriptSnapshot } from "@/lib/transcript-announcer";
import { TranscriptAnnouncer } from "./TranscriptAnnouncer";

it.each(["before", "at"])("announces a failure once when it arrives %s turn end", async (timing) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  setLocale("en");
  const host = document.createElement("div");
  const root = createRoot(host);
  const render = async (snapshot: TranscriptSnapshot) => {
    await act(() => root.render(createElement(TranscriptAnnouncer, { threadKey: "chat", snapshot })));
    return host.querySelector('[role="status"]')!;
  };
  const failure = { id: "first", name: "Nimbus", cause: "The model timed out." };
  try {
    await render({ busy: false });
    await render({ busy: true });
    if (timing === "before") {
      expect((await render({ busy: true, failure })).textContent).toBe("");
    }
    const region = await render({ busy: false, failure });
    expect(region.textContent).toBe("Nimbus failed: The model timed out.");
    const first = region.firstChild;
    await render({ busy: false, failure: { ...failure } });
    expect(region.firstChild).toBe(first);
    await render({ busy: true, failure });
    await render({ busy: false, failure: { ...failure, id: "second" } });
    expect(region.firstChild).not.toBe(first);
    expect(region.textContent).toBe("Nimbus failed: The model timed out.");
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
