// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { registerSettingsLeaveGuard, runAfterSettingsLeave } from "@/lib/settings-leave-guard";
import { SettingsSubPage } from "./SettingsSubPage";

it("does not pass the Escape that opened a discard prompt to its cancel listener", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const cancel = vi.fn();
  const unregister = registerSettingsLeaveGuard(async () => {
    window.addEventListener("keydown", cancel);
    return false;
  });
  const back = vi.fn(() => runAfterSettingsLeave(vi.fn()));
  try {
    await act(async () => root.render(createElement(SettingsSubPage, {
      pageId: "general.advanced", sectionLabel: "General", title: "Advanced", onBack: back,
      children: createElement("input"),
    })));
    host.querySelector("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(back).toHaveBeenCalledOnce();
    expect(cancel).not.toHaveBeenCalled();
  } finally {
    unregister();
    window.removeEventListener("keydown", cancel);
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
