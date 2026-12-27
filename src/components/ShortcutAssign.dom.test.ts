// @vitest-environment happy-dom
// #8717: recording a chord in the shortcuts sheet. The row stays usable from
// the keyboard, and editing and browser chords are refused.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { setLocale } from "@/lib/i18n";
import { shortcutGroupsForChords } from "@/lib/layout-chords";
import { dotPanelChord, pastChatsChord } from "@/lib/past-chats-chord";
import { ShortcutAssign } from "./ShortcutAssign";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  setLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(createElement(ShortcutAssign, { label: "Search past chats", groups: shortcutGroupsForChords("enter", "dots"), isMac: false }));
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  pastChatsChord.set(null);
});

const button = () => host.querySelector("button")!;
const status = () => host.querySelector('[role="status"]')!.textContent;
const record = () => act(async () => { button().click(); });
async function press(target: Element, key: string, mods: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...mods });
  await act(async () => { target.dispatchEvent(event); });
  return event.defaultPrevented;
}

describe("recording a chord", () => {
  it("lets Enter and Space press a focused button, such as Cancel or the sheet's close", async () => {
    await record();
    expect(button().textContent).toBe("Cancel");
    expect(await press(button(), "Enter")).toBe(false);
    expect(await press(button(), " ")).toBe(false);
    const close = document.createElement("button");
    host.append(close);
    expect(await press(close, "Enter")).toBe(false);
    close.remove();
    // elsewhere, and held down, the keys are still read and never answered
    expect(await press(document.body, "Enter")).toBe(true);
    expect(await press(button(), "Enter", { repeat: true })).toBe(true);
  });

  it("refuses a chord that edits text or drives the browser, and keeps reading", async () => {
    await record();
    expect(await press(document.body, "v", { ctrlKey: true })).toBe(true);
    expect(pastChatsChord.get()).toBeNull();
    expect(status()).toBe("Used for editing or the browser");
    expect(button().textContent).toBe("Cancel");
    await press(document.body, "F", { ctrlKey: true, shiftKey: true });
    expect(pastChatsChord.get()).toBe("ctrl+shift+f");
  });

  // Ctrl with "+" is typed as Ctrl+Shift+=, and zooms as Ctrl+= does
  it.each([["+", "Equal", true], ["0", "Digit0", false], ["_", "Minus", true]] as const)("refuses the zoom chord on %s", async (key, code, shiftKey) => {
    await record();
    await press(document.body, key, { code, ctrlKey: true, shiftKey });
    expect(pastChatsChord.get()).toBeNull();
    expect(status()).toBe("Used for editing or the browser");
  });

  it("stops reading on Escape, and keeps nothing", async () => {
    await record();
    expect(await press(document.body, "Escape")).toBe(true);
    expect(button().textContent).toBe("Assign");
    expect(status()).toBe("Not assigned");
    // the keys are the app's again
    expect(await press(document.body, "F", { ctrlKey: true, shiftKey: true })).toBe(false);
    expect(pastChatsChord.get()).toBeNull();
  });

  it("clears the assigned chord with Remove", async () => {
    await record();
    await press(document.body, "F", { ctrlKey: true, shiftKey: true });
    expect(button().textContent).toBe("Remove");
    await record();
    expect(pastChatsChord.get()).toBeNull();
    expect(button().textContent).toBe("Assign");
    expect(status()).toBe("Not assigned");
  });

  it("keeps the label and the button on one line and the status on its own, in every state", async () => {
    const lines = () => Array.from(host.querySelectorAll<HTMLElement>("[data-shortcut-assign-line]"), (line) => line.dataset.shortcutAssignLine);
    const shape = () => [lines(), host.querySelector('[data-shortcut-assign-line="label"]')!.querySelector("button") !== null];
    const idle = shape();
    expect(idle).toEqual([["label", "status"], true]);
    await record();
    expect(shape()).toEqual(idle);
    await press(document.body, "k", { ctrlKey: true });
    expect(status()).toBe("Used by Command palette");
    expect(shape()).toEqual(idle);
    await press(document.body, "F", { ctrlKey: true, shiftKey: true });
    expect(shape()).toEqual(idle);
  });
});

it("assigns the Dot panel without replacing the past chat chord", async () => {
  await act(async () => {
    root.render(createElement(ShortcutAssign, { label: "Open panel", groups: shortcutGroupsForChords("enter", "dots"), isMac: true, panel: true }));
  });
  try {
    expect(dotPanelChord.get()).toBe("meta+.");
    await record();
    expect(dotPanelChord.get()).toBeNull();
    await record();
    await press(document.body, "j", { metaKey: true, altKey: true, shiftKey: true });
    expect(dotPanelChord.get()).toBe("meta+alt+shift+j");
    expect(pastChatsChord.get()).toBeNull();
  } finally {
    act(() => dotPanelChord.set("meta+."));
  }
});
