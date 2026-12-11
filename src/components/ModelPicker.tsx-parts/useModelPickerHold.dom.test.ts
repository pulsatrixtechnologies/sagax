// @vitest-environment happy-dom
import { act, createElement, useRef } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { accountHoldGate, accountHoldKey } from "@/lib/account-hold-ui";
import type { InstanceInfo } from "@/state/store";
import type { AccountHoldKind } from "../../../shared/account-hold";
import { modelPickerHoldKind, useModelPickerHold } from "./useModelPickerHold";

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

// [M-20261210-005] a model of a computer listed under an engine whose account
// is held or signed out: no hold, so a send is never stopped for that account
const LOCAL = "deskab12cd::demo-local-7b";
const CLOUD = "demo-cloud";
function engine(signedIn: boolean): InstanceInfo {
  return {
    instanceId: "demo-claude", driverKind: "claudeAgent", displayName: "Demo engine", enabled: true,
    snapshot: { state: "available", authenticated: signedIn },
    models: { default: CLOUD, options: [{ id: CLOUD, label: "Demo Cloud" }, { id: LOCAL, label: "Demo Local", custom: true, local: true }] },
  } as unknown as InstanceInfo;
}
function publishedGate(heldKind: AccountHoldKind | undefined): boolean {
  const key = accountHoldKey("demo-bot", "demo-thread");
  const host = document.createElement("div");
  const root = createRoot(host);
  function ComposerHold() {
    const triggerRef = useRef<HTMLButtonElement>(null);
    useModelPickerHold({ inComposer: true, choose: undefined, botId: "demo-bot", threadId: "demo-thread", heldKind, menuOpen: false, toggleMenu: vi.fn(), triggerRef });
    return createElement("button", { ref: triggerRef });
  }
  try {
    act(() => root.render(createElement(ComposerHold)));
    return accountHoldGate(key)?.held === true;
  } finally {
    act(() => root.unmount());
  }
}
const KINDS: AccountHoldKind[] = ["subscription", "key", "credits", "disconnected", "refused"];

it.each(KINDS)("never holds a model of a computer for its engine's %s hold, and holds the cloud row", (kind) => {
  const autoStatus = { holds: [{ instanceId: "demo-claude", kind }] } as never;
  const local = modelPickerHoldKind({ autoOn: false, modeNow: null, autoStatus, selection: { instanceId: "demo-claude", model: LOCAL }, pinnedInstance: engine(false) });
  expect(local).toBeUndefined();
  expect(publishedGate(local)).toBe(false);
  const cloud = modelPickerHoldKind({ autoOn: false, modeNow: null, autoStatus, selection: { instanceId: "demo-claude", model: CLOUD }, pinnedInstance: engine(false) });
  expect(cloud).toBe(kind);
  expect(publishedGate(cloud)).toBe(true);
});

it("never holds a model of a computer because its engine needs a sign-in, and holds the cloud row", () => {
  const signedOut = engine(false);
  expect(modelPickerHoldKind({ autoOn: false, modeNow: null, autoStatus: null, selection: { instanceId: "demo-claude", model: LOCAL }, pinnedInstance: signedOut })).toBeUndefined();
  expect(modelPickerHoldKind({ autoOn: false, modeNow: null, autoStatus: null, selection: { instanceId: "demo-claude", model: CLOUD }, pinnedInstance: signedOut })).toBe("disconnected");
  expect(modelPickerHoldKind({ autoOn: false, modeNow: null, autoStatus: null, selection: { instanceId: "demo-claude", model: CLOUD }, pinnedInstance: engine(true) })).toBeUndefined();
});
