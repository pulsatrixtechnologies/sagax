import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { SETTINGS } from "../../shared/settings-actions";
import { USER_PREFERENCE_KEYS } from "../../shared/user-preferences";
import { hideSettledThreads } from "./hide-settled-threads";

describe("hide archived and closed threads (#7159)", () => {
  afterEach(() => {
    hideSettledThreads.set("on");
    try {
      globalThis.localStorage?.removeItem(hideSettledThreads.key);
    } catch {
      // no storage
    }
  });

  it("is on by default, and remembers the person's choice", () => {
    try { globalThis.localStorage?.removeItem(hideSettledThreads.key); } catch { /* no storage */ }
    expect(hideSettledThreads.get()).toBe("on");
    hideSettledThreads.set("off");
    expect(hideSettledThreads.get()).toBe("off");
    hideSettledThreads.set("on");
    expect(hideSettledThreads.get()).toBe("on");
  });

  it("is one of the person's synced preferences, and a setting a bot can change", () => {
    expect(hideSettledThreads.key).toBe("sagax.hideSettledThreads.v1");
    expect(USER_PREFERENCE_KEYS).toContain(hideSettledThreads.key);
    const spec = SETTINGS.find((setting) => setting.key === "appearance.hideSettledThreads");
    expect(spec?.value).toBe("enum:on|off");
    expect(spec?.where).toContain("thread list");
  });

  it("lives in the existing thread list menu and the header filter, not a second list", () => {
    const menu = readFileSync(new URL("../components/Sidebar.tsx-parts/ThreadListMenu.tsx", import.meta.url), "utf8");
    expect(menu).toContain('data-menu-item="hide-settled-threads"');
    const list = readFileSync(new URL("../components/Sidebar.tsx-parts/ThreadLists.tsx", import.meta.url), "utf8");
    expect(list).toMatch(/hideSettled:\s*useHideSettledThreads\(\)/);
    const picker = readFileSync(new URL("../components/TaskPicker.tsx", import.meta.url), "utf8");
    expect(picker).toContain('data-picker-settled=""');
    expect(picker).toMatch(/hideSettled:\s*useHideSettledThreads\(\)/);
  });

  it("offers an archived view in the same menu and header without writing the remembered choice", () => {
    // The hide choice is the default. Browsing finished threads must not be that write, or the person has to change the default or know a title.
    const menu = readFileSync(new URL("../components/Sidebar.tsx-parts/ThreadListMenu.tsx", import.meta.url), "utf8");
    expect(menu).toContain('data-menu-item="settled-view"');
    const tree = readFileSync(new URL("../components/Sidebar.tsx-parts/ThreadTree.tsx", import.meta.url), "utf8");
    // Choosing Archived leaves Show background. A plain toggle left the box checked while background stayed on screen.
    expect(tree).toContain('onToggleSettledView={() => setListMode((mode) => nextThreadListMode(mode, "archived"))}');
    expect(tree).toContain('data-settled-view=""');
    const picker = readFileSync(new URL("../components/TaskPicker.tsx", import.meta.url), "utf8");
    expect(picker).toContain('data-picker-settled-view=""');
    expect(picker).toContain('onToggleSettledView={() => { clearDismiss(); setListMode((mode) => nextThreadListMode(mode, "archived")); }}');
  });
});
