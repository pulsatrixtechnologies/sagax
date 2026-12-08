// @vitest-environment happy-dom
import { act, createElement, useRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { accountHoldGate, accountHoldKey } from "@/lib/account-hold-ui";
import { useModelPickerHold } from "./useModelPickerHold";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("opens the model menu only when a send calls the published hold gate", () => {
  const botId = "demo-bot";
  const threadId = "demo-thread";
  const key = accountHoldKey(botId, threadId);
  const toggleMenu = vi.fn();
  const host = document.createElement("div");
  const root = createRoot(host);
  function ComposerHold() {
    const triggerRef = useRef<HTMLButtonElement>(null);
    useModelPickerHold({
      inComposer: true, choose: undefined, botId, threadId, heldKind: "disconnected",
      menuOpen: false, toggleMenu, triggerRef,
    });
    return createElement("button", { ref: triggerRef });
  }
  try {
    act(() => root.render(createElement(ComposerHold)));
    expect(toggleMenu).not.toHaveBeenCalled();
    expect(accountHoldGate(key)?.held).toBe(true);
    accountHoldGate(key)?.open();
    expect(toggleMenu).toHaveBeenCalledExactlyOnceWith(host.firstElementChild);
  } finally {
    act(() => root.unmount());
  }
  expect(accountHoldGate(key)).toBeUndefined();
});
