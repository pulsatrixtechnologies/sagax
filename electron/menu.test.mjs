import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { name: "openmausbot" },
  Menu: { buildFromTemplate: (template) => template },
}));

import { buildApplicationMenu } from "./menu.mjs";

describe("buildApplicationMenu", () => {
  const originalPlatform = process.platform;

  function withPlatform(platform, fn) {
    Object.defineProperty(process, "platform", { value: platform, configurable: true });
    try {
      return fn();
    } finally {
      Object.defineProperty(process, "platform", { value: originalPlatform, configurable: true });
    }
  }

  const environments = [{ id: "x", name: "X", origin: "http://localhost" }];
  const build = (platform, overrides = {}) =>
    withPlatform(platform, () =>
      buildApplicationMenu({
        environments,
        activeId: "x",
        onSwitch: vi.fn(),
        onAddFromClipboard: vi.fn(),
        onForget: vi.fn(),
        ...overrides,
      }),
    );

  it("includes the quick bar fallback only in the Mac app menu", () => {
    const quickBarItem = { label: "Quick bar…", click: vi.fn() };
    expect(build("darwin", { quickBarItem })[0].submenu).toContain(quickBarItem);
    expect(JSON.stringify(build("win32", { quickBarItem }))).not.toContain(quickBarItem.label);
  });

  it("macOS app menu wires an explicit Preferences item to the settings callback", () => {
    const onOpenSettings = vi.fn();
    const template = build("darwin", { onOpenSettings });
    const item = template[0].submenu.find((entry) => entry.label === "Preferences…");
    expect(item).toBeDefined();
    expect(item.accelerator).toBe("CmdOrCtrl+,");
    expect(item.click).toBeTypeOf("function");
    item.click();
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  it("labels the macOS app menu with the display name, not the runtime name", () => {
    const [appMenu] = build("darwin");
    expect(appMenu.label).toBe("Sagax");
    const labels = appMenu.submenu.map((entry) => entry.label).filter(Boolean);
    expect(labels).toEqual(expect.arrayContaining(["About Sagax", "Hide Sagax", "Quit Sagax"]));
    expect(JSON.stringify(appMenu)).not.toContain("openmausbot");
  });

  it("macOS About opens the in-app About modal, not the native about panel", () => {
    const onOpenAbout = vi.fn();
    const [appMenu] = build("darwin", { onOpenAbout });
    const about = appMenu.submenu.find((entry) => entry.label === "About Sagax");
    expect(about.role).toBeUndefined();
    expect(about.click).toBeTypeOf("function");
    about.click();
    expect(onOpenAbout).toHaveBeenCalledTimes(1);
  });

  it.each(["linux", "win32"])("registers Ctrl+, for Settings on %s, where there is no app menu", (platform) => {
    const onOpenSettings = vi.fn();
    const template = build(platform, { onOpenSettings });
    const items = template.flatMap((menu) => menu.submenu ?? []).filter((entry) => entry.accelerator === "CmdOrCtrl+,");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ label: "Settings…", visible: false });
    items[0].click();
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(template.find((menu) => menu.role === "fileMenu").submenu).toContain(items[0]);
  });

  it.each(["linux", "win32"])("keeps every standard File menu item on %s, with the hidden Settings entry added to them", (platform) => {
    const fileMenu = build(platform, { onOpenSettings: vi.fn() }).find((entry) => entry.role === "fileMenu");
    // The role is kept for its native "File" label, and its own items are listed
    // here: a role with an explicit submenu would otherwise drop them.
    expect(fileMenu.label).toBeUndefined();
    // Open settings file and Reload settings sit with Settings. The hidden
    // Settings entry keeps the shortcut; the two new items are visible.
    expect(fileMenu.submenu.map((entry) => entry.role ?? entry.label)).toEqual(["quit", "Settings…", "Open settings file", "Reload settings"]);
    expect(fileMenu.submenu[0]).toEqual({ role: "quit" });
    expect(fileMenu.submenu[1]).toMatchObject({ accelerator: "CmdOrCtrl+,", visible: false });
    const onOpenSettingsFile = vi.fn();
    const onReloadSettings = vi.fn();
    const wired = build(platform, { onOpenSettings: vi.fn(), onOpenSettingsFile, onReloadSettings }).find((entry) => entry.role === "fileMenu");
    wired.submenu.find((entry) => entry.label === "Open settings file").click();
    wired.submenu.find((entry) => entry.label === "Reload settings").click();
    expect(onOpenSettingsFile).toHaveBeenCalledTimes(1);
    expect(onReloadSettings).toHaveBeenCalledTimes(1);
  });

  it("keeps the one Settings shortcut in the macOS app menu, and the File menu as the plain role", () => {
    const onOpenSettings = vi.fn();
    const template = build("darwin", { onOpenSettings });
    const items = template.flatMap((menu) => menu.submenu ?? []).filter((entry) => entry.accelerator === "CmdOrCtrl+,");
    expect(items).toHaveLength(1);
    expect(items[0].visible).toBeUndefined();
    expect(template.find((menu) => menu.role === "fileMenu").submenu).toBeUndefined();
  });

  it.each(["linux", "win32"])("does not add an app menu on %s", (platform) => {
    const template = build(platform);
    expect(template[0].role).toBe("fileMenu");
    for (const item of template) {
      expect(item.label).not.toBe("Sagax");
    }
  });

  it.each(["linux", "win32"])("Help > About opens the in-app About modal on %s", (platform) => {
    const onOpenAbout = vi.fn();
    const template = build(platform, { onOpenAbout });
    const help = template.find((entry) => entry.role === "help");
    expect(help).toBeDefined();
    const about = help.submenu.find((entry) => entry.label === "About");
    about.click();
    expect(onOpenAbout).toHaveBeenCalledTimes(1);
  });

  it.each(["darwin", "linux", "win32"])("Help has no Send Feedback item on %s: /feedback is the one way in (#3299)", (platform) => {
    const template = build(platform);
    const help = template.find((entry) => entry.role === "help");
    expect(help.submenu.some((entry) => /feedback/i.test(entry.label ?? ""))).toBe(false);
    expect(help.submenu.some((entry) => entry.accelerator === "CmdOrCtrl+Shift+F")).toBe(false);
  });

  it.each(["darwin", "linux", "win32"])("does not offer hosted organisation sign-in on %s", platform => {
    const template = build(platform);
    const server = template.find(entry => entry.label === "Server").submenu;
    expect(server.some(entry => entry.id === "organization-sign-in")).toBe(false);
    expect(JSON.stringify(server)).not.toContain("Sign in with your organization");
    expect(server.some(entry => entry.label === "Connect to a server…")).toBe(true);
  });

  it("in server mode the Server menu shows this computer, the organization's server and Change server", () => {
    const onLeaveServerMode = vi.fn();
    const onSwitch = vi.fn();
    const template = build("darwin", { serverModeId: "x", onLeaveServerMode, onSwitch });
    const items = template.find(entry => entry.label === "Server").submenu;
    const labels = items.map(entry => entry.label).filter(Boolean);
    expect(labels).toEqual(["This computer", "X — localhost", "Change server…"]);
    expect(items.find(entry => entry.label === "X — localhost").checked).toBe(true);
    expect(JSON.stringify(items)).not.toContain("Connect to a server");
    items.find(entry => entry.label === "Change server…").click();
    expect(onLeaveServerMode).toHaveBeenCalledOnce();
    expect(onSwitch).not.toHaveBeenCalled();
  });

  it("in server mode, This computer switches to Personal without leaving the server (no sign-out)", () => {
    const onLeaveServerMode = vi.fn();
    const onSwitch = vi.fn();
    const template = build("darwin", { serverModeId: "x", activeId: "local", onLeaveServerMode, onSwitch });
    const items = template.find(entry => entry.label === "Server").submenu;
    expect(items.find(entry => entry.label === "This computer").checked).toBe(true);
    items.find(entry => entry.label === "This computer").click();
    items.find(entry => entry.label === "X — localhost").click();
    expect(onSwitch.mock.calls).toEqual([["local"], ["x"]]);
    expect(onLeaveServerMode).not.toHaveBeenCalled();
  });

  it("the macOS app menu offers Point at screen with its shortcut, and the click starts pointing once", () => {
    const onPointing = vi.fn();
    const pointingItem = { label: "Point at screen…", accelerator: "CmdOrCtrl+Shift+.", click: () => onPointing() };
    const template = build("darwin", { pointingItem });
    const item = template[0].submenu.find((entry) => entry.label === "Point at screen…");
    expect(item).toBe(pointingItem);
    expect(item.accelerator).toBe("CmdOrCtrl+Shift+.");
    item.click();
    item.click();
    expect(onPointing).toHaveBeenCalledTimes(2);
  });

  it("Point at screen stays out of the menu when pointing is not offered, and never on Windows or Linux", () => {
    expect(JSON.stringify(build("darwin"))).not.toContain("Point at screen");
    for (const platform of ["win32", "linux"]) {
      const pointingItem = { label: "Point at screen…", click: vi.fn() };
      expect(JSON.stringify(build(platform, { pointingItem }))).not.toContain("Point at screen");
    }
  });

  it("the Window menu names each artifact open in its own window and brings it forward", () => {
    const onShowArtifactWindow = vi.fn();
    const artifactWindows = [{ artifactId: "art_1", title: "Live table" }];
    const template = build("win32", { artifactWindows, onShowArtifactWindow });
    const windowMenu = template.find((entry) => entry.label === "Window");
    const item = windowMenu.submenu.find((entry) => entry.label === "Live table");
    expect(item).toBeDefined();
    item.click();
    expect(onShowArtifactWindow).toHaveBeenCalledWith("art_1");
    // none open: only the standard items
    const empty = build("win32").find((entry) => entry.label === "Window");
    expect(empty.submenu.map((entry) => entry.role)).toEqual(["minimize", "close"]);
    // macOS lists every window in its own Window menu
    expect(build("darwin", { artifactWindows }).find((entry) => entry.role === "windowMenu")).toEqual({ role: "windowMenu" });
  });
});
