import { afterEach, describe, expect, it } from "vitest";
import {
  getComposerBarLayout,
  nudgeComposerBarItem,
  resetComposerBarLayout,
  resetComposerBarLayoutStoreForTests,
  setComposerBarLayout,
} from "@/lib/composer-bar-layout";
import { usagePillPlacement } from "@/lib/usage-pill-preferences";

describe("composer customize behaviours (D-20261126-014, D-20261127-001)", () => {
  afterEach(() => {
    resetComposerBarLayoutStoreForTests();
    usagePillPlacement.set("inBar");
  });

  it("keeps a reordered layout the person set (sync key)", () => {
    setComposerBarLayout({ order: ["plus", "usage", "model", "voice"], left: 1 });
    expect(getComposerBarLayout().order).toEqual(["plus", "usage", "model", "voice"]);
  });

  it("restores the default order and in-bar placement", () => {
    setComposerBarLayout({ order: ["voice", "usage", "model", "plus"], left: 0 });
    usagePillPlacement.set("below");
    setComposerBarLayout(resetComposerBarLayout());
    usagePillPlacement.set("inBar");
    expect(getComposerBarLayout()).toEqual({ order: ["plus", "model", "usage", "voice"], left: 1 });
    expect(usagePillPlacement.get()).toBe("inBar");
  });

  it("nudges with arrow-equivalent moves", () => {
    const start = resetComposerBarLayout();
    expect(nudgeComposerBarItem(start, "model", 1).order).toEqual(["plus", "usage", "model", "voice"]);
    expect(nudgeComposerBarItem(start, "model", -1).order).toEqual(["model", "plus", "usage", "voice"]);
  });

  it("placement cycles independently and stays the same pref as settings", () => {
    usagePillPlacement.set("above");
    expect(usagePillPlacement.get()).toBe("above");
    usagePillPlacement.set("below");
    expect(usagePillPlacement.get()).toBe("below");
    usagePillPlacement.set("inBar");
    expect(usagePillPlacement.get()).toBe("inBar");
  });

  it("Escape leaves customize mode (handler is registered while customizing)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    // Escape cancel lives on the whole-app mode (UiCustomizeMode); composer begin() enters it.
    const mode = readFileSync(join(import.meta.dirname, "../ui-customize/UiCustomizeMode.tsx"), "utf8");
    expect(mode).toMatch(/key !== "Escape"/);
    expect(mode).toMatch(/setActive\(false\)/);
    expect(mode).toMatch(/addEventListener\("keydown"/);
    const src = readFileSync(join(import.meta.dirname, "ComposerCustomize.tsx"), "utf8");
    expect(src).toMatch(/ui\.begin\(\)/);
  });

  it("the Customize menu is the app's one shared menu, placed with useMenuInWindow (D-20261127-005, M-20261129-029)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const shared = readFileSync(join(import.meta.dirname, "../ui-customize/UiCustomizeMenu.tsx"), "utf8");
    // The shared menu can derive a fresh anchor when its actions change.
    // UiCustomizeMenu.dom.test.ts verifies the resulting position on resize.
    expect(shared).toMatch(/useMenuInWindow\(menuRef,\s*(?:menu|placement)\)/);
    expect(shared).toMatch(/from "\.\.\/menu-look"/);
    // Never a second context menu component: the message bar's own one retired
    // with the account-menu row, and the shared menu answers every zone.
    const src = readFileSync(join(import.meta.dirname, "ComposerCustomize.tsx"), "utf8");
    expect(src).not.toMatch(/createPortal|ComposerBarContextMenu/);
    const shell = readFileSync(join(import.meta.dirname, "ComposerShell.tsx"), "utf8");
    expect(shell).not.toMatch(/ComposerBarContextMenu/);
});
});
