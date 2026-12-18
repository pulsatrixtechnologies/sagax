// The iPad's account menu (DesktopSidebarMenus.profile in
// ios/App/Desktop/DesktopMenu.swift) lists the Mac's rows in the Mac's order
// (SidebarProfileMenu.tsx, D-20261207-013): Usage, My profile, My apps,
// Settings, Help, Archived bots, Switch account, Sign out. "Get Sagax on
// mobile" is hidden on the Mac while SAGAX_MOBILE_URL is null, so it is hidden
// here too. M-20261209-044.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..");
const mac = readFileSync(join(root, "src/components/SidebarProfileMenu.tsx"), "utf8");
const swift = readFileSync(join(root, "ios/App/Desktop/DesktopMenu.swift"), "utf8");
const mobile = readFileSync(join(root, "src/lib/account-menu.ts"), "utf8");

const ORDER = ["usage", "my-profile", "pages", "settings", "help", "archived", "switch-account", "sign-out"];

function indexes(text: string, keys: string[], pattern: (key: string) => string): number[] {
  return keys.map((key) => text.indexOf(pattern(key)));
}

describe("iPad account menu follows the Mac's order", () => {
  it("lists the rows in the Mac's order", () => {
    const body = swift.slice(swift.indexOf("func profile() -> [DesktopMenuEntry]"), swift.indexOf("// MARK:", swift.indexOf("func profile() -> [DesktopMenuEntry]")));
    const at = indexes(body, ORDER, (key) => `DesktopMenuEntry(id: "${key}"`);
    expect(at.every((index) => index >= 0), `rows missing on the iPad: ${ORDER.filter((_, i) => at[i]! < 0)}`).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("the Mac declares the same keys in the same order (its foot is built just above the groups)", () => {
    const groups = mac.slice(mac.indexOf("const groups: SidebarMenuItem[][]"));
    const top = indexes(groups, ["usage", "my-profile", "pages", "settings", "help"], (key) =>
      key === "my-profile" || key === "pages" ? `id === "${key}"` : `key: "${key}"`);
    expect(top.every((index) => index >= 0)).toBe(true);
    expect([...top].sort((a, b) => a - b)).toEqual(top);
    const foot = indexes(mac, ["switch-account", "sign-out"], (key) => `key: "${key}"`);
    expect(foot.every((index) => index >= 0)).toBe(true);
    expect(foot[0]).toBeLessThan(foot[1]!);
  });

  // D-20261209-054: the iPhone shows what it showed. The phone's own "Sign out"
  // label (My engines, Your connections) is not the account menu's row, so the
  // row carries the Mac's key and the phone's label keeps its French.
  it("words Sign out with its own catalog key, leaving the phone's label alone", () => {
    const wording = JSON.parse(readFileSync(join(root, "ios/parity/desktop-wording.json"), "utf8")) as Record<string, string>;
    const catalog = JSON.parse(readFileSync(join(root, "ios/App/Localizable.xcstrings"), "utf8")) as {
      strings: Record<string, { localizations?: Record<string, { stringUnit?: { value?: string } }> }>;
    };
    expect(swift).toContain('title: String(localized: "settings.serverMode.signOut")');
    expect(wording["settings.serverMode.signOut"]).toBe("settings.serverMode.signOut");
    expect(wording["Sign out"]).toBeUndefined();
    expect(catalog.strings["Sign out"]?.localizations?.fr?.stringUnit?.value).toBe("Déconnecter");
  });

  it("hides Get Sagax on mobile while the Mac has no link for it", () => {
    expect(mobile).toMatch(/SAGAX_MOBILE_URL: string \| null = null/);
    expect(swift).not.toContain('id: "phone"');
  });
});
