// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { menuBarIconChoice, botHotkeyModifierChoice, installDesktopShellPreferences, openProgramsChoice, usageMenuBarChoice } from "./desktop-shell-preferences";

afterEach(() => {
  localStorage.clear();
});

function shell(kept: { menuBarIcon?: "usage" | "bot"; botHotkeyModifier?: "cmd-shift" | "cmd-alt" | "ctrl-alt"; usageInMenuBar?: boolean; openPrograms?: boolean }) {
  const set = vi.fn(async () => null);
  window.ogb = {
    shellPreferences: {
      get: () => ({ hardwareAcceleration: true, spellcheck: true, botHotkeys: true, ...kept }),
      set,
    },
  } as unknown as NonNullable<Window["ogb"]>;
  return set;
}

describe("desktop shell shortcut chord", () => {
  it("keeps the chord already chosen on this computer and hands it to the shell", () => {
    localStorage.setItem("sagax.botHotkeyModifier.v1", "ctrl-alt");
    const set = shell({ botHotkeyModifier: "cmd-alt" });
    const stop = installDesktopShellPreferences();
    expect(botHotkeyModifierChoice.get()).toBe("ctrl-alt");
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ botHotkeyModifier: "ctrl-alt" }));
    stop();
  });

  it("adopts the shell's chord when this computer has none", () => {
    const set = shell({ botHotkeyModifier: "cmd-alt" });
    const stop = installDesktopShellPreferences();
    expect(botHotkeyModifierChoice.get()).toBe("cmd-alt");
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ botHotkeyModifier: "cmd-alt" }));
    stop();
  });
});

describe("usage in the menu bar", () => {
  it("is on by default and every change goes to the shell", () => {
    const set = shell({});
    const stop = installDesktopShellPreferences();
    expect(usageMenuBarChoice.get()).toBe("true");
    usageMenuBarChoice.set("false");
    expect(set).toHaveBeenLastCalledWith(expect.objectContaining({ usageInMenuBar: false }));
    usageMenuBarChoice.set("true");
    expect(set).toHaveBeenLastCalledWith(expect.objectContaining({ usageInMenuBar: true }));
    stop();
  });

  it("adopts the shell's off when this computer's storage was cleared", () => {
    const set = shell({ usageInMenuBar: false });
    const stop = installDesktopShellPreferences();
    expect(usageMenuBarChoice.get()).toBe("false");
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ usageInMenuBar: false }));
    stop();
  });
});

it("keeps programs closed until the person turns it on, and adopts what the shell kept", () => {
  let set = shell({});
  let stop = installDesktopShellPreferences();
  expect(openProgramsChoice.get()).toBe("false");
  openProgramsChoice.set("true");
  expect(set).toHaveBeenLastCalledWith(expect.objectContaining({ openPrograms: true }));
  stop();
  localStorage.clear();
  set = shell({ openPrograms: true });
  stop = installDesktopShellPreferences();
  expect(openProgramsChoice.get()).toBe("true");
  expect(set).toHaveBeenCalledWith(expect.objectContaining({ openPrograms: true }));
  stop();
});

it("defaults to the bot and forwards both icon changes immediately", () => {
  const set = shell({});
  const stop = installDesktopShellPreferences();
  expect(menuBarIconChoice.get()).toBe("bot");
  for (const menuBarIcon of ["usage", "bot"] as const) {
    menuBarIconChoice.set(menuBarIcon);
    expect(set).toHaveBeenLastCalledWith(expect.objectContaining({ menuBarIcon }));
  }
  stop();
});

it.each([null, "invalid", "usage", "bot"])("respects the saved icon with page value %s", value => {
  if (value !== null) localStorage.setItem(menuBarIconChoice.key, value);
  const set = shell({ menuBarIcon: value === "usage" ? "bot" : "usage" });
  const stop = installDesktopShellPreferences();
  const menuBarIcon = value === "bot" ? "bot" : "usage";
  expect(menuBarIconChoice.get()).toBe(menuBarIcon);
  expect(set).toHaveBeenCalledWith(expect.objectContaining({ menuBarIcon }));
  stop();
});
