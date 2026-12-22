// @vitest-environment happy-dom
// #9689 (UPS-1-6): the composer's + menu shows the pointing tool's shortcut
// and the shown combination follows the person's own setting: the same kept
// key Settings > General > Shortcuts writes (botHotkeyModifierChoice) and the
// shell reads for the bots' chord.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";

import { pointingShortcut, usePlusPointing } from "./usePlusPointing";
import { isMacPlatform } from "@/lib/is-mac-platform";
import { setLocale } from "@/lib/i18n";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEYPATH = "sagax.botHotkeyModifier.v1";

type Item = ReturnType<typeof usePlusPointing>;

function probe(open: () => void = () => {}): Item {
  let item: Item = null;
  function Page() { item = usePlusPointing(open); return null; }
  renderToStaticMarkup(createElement(Page));
  return item;
}

afterEach(() => {
  globalThis.localStorage?.removeItem(KEYPATH);
});

describe("the pointing row of the + menu (#9689)", () => {
  it("shows the kept chord's keys with the 0 slot on a Mac", () => {
    if (!isMacPlatform()) return;
    localStorage.setItem(KEYPATH, "cmd-shift");
    expect(probe()?.hint).toBe("⌘⇧0");
    localStorage.setItem(KEYPATH, "cmd-alt");
    expect(probe()?.hint).toBe("⌘⌥0");
    localStorage.setItem(KEYPATH, "ctrl-alt");
    expect(probe()?.hint).toBe("⌃⌥0");
  });

  it("follows the setting: after changing it the row shows the new keys", () => {
    if (!isMacPlatform()) return;
    localStorage.setItem(KEYPATH, "cmd-shift");
    const before = probe()?.hint;
    localStorage.setItem(KEYPATH, "cmd-alt");
    const after = probe()?.hint;
    expect(before).not.toBe(after);
    expect(after).toBe("⌘⌥0");
  });

  it("names the tool and calls the open", () => {
    if (!isMacPlatform()) return;
    localStorage.setItem(KEYPATH, "cmd-shift");
    setLocale("en");
    let opened = 0;
    const item = probe(() => { opened += 1; });
    expect(item?.label).toBe("Point at the screen");
    item?.onSelect();
    expect(opened).toBe(1);
  });

  it("has no shortcut where the Quick bar has no global key", () => {
    // Windows and Linux: the Mac chord is a Mac one; elsewhere the row is out
    expect(pointingShortcut("cmd-shift")).toBe(isMacPlatform() ? "⌘⇧0" : null);
  });
});