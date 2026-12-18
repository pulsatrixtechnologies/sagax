// The iPad's account menu (DesktopSidebarMenus.profile in
// ios/App/Desktop/DesktopMenu.swift) lists the Mac's rows in the Mac's order
// (D-20261207-013). Since #8332 (lot D1) the Mac builds the account menu from
// the places registry (src/lib/places.ts): ACCOUNT_PLACES lists My profile,
// Get Sagax on mobile and My apps in order, and each row's key is its place
// id (PlacesList.placeMenuItem). The Mac's own rows around them are written
// in SidebarProfileMenu.tsx: Usage, Settings, Help; Archived bots joins the
// foot (useSidebarRoster); Switch account, then Sign out. "Get Sagax on
// mobile" is hidden on the Mac while SAGAX_MOBILE_URL is null, so it is
// hidden here too. M-20261209-044.
//
// The it "the Mac declares the same keys in the same order" was removed.
// D-20261206-089: a test that is dropped states why. It looked up a copied
// key list (my-profile, pages) that the registry replaced, so it could not
// stay. What replaces it is the comparison in macOrder. That function uses
// the positions macRow already returns. Inside the slice that starts at
// "const groups: SidebarMenuItem[][]", usage is strictly before the
// ACCOUNT_PLACES flatMap, which is strictly before settings, which is
// strictly before help. switch-account is strictly before sign-out. A Mac
// reorder of Usage, Settings, Help or the foot fails here, so the iPad
// cannot drift from the Mac.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ACCOUNT_PLACES } from "@/lib/places";

const root = join(__dirname, "..", "..");
const mac = readFileSync(join(root, "src/components/SidebarProfileMenu.tsx"), "utf8");
const roster = readFileSync(join(root, "src/components/Sidebar.tsx-parts/useSidebarRoster.tsx"), "utf8");
const swift = readFileSync(join(root, "ios/App/Desktop/DesktopMenu.swift"), "utf8");
const mobile = readFileSync(join(root, "src/lib/account-menu.ts"), "utf8");

/** Where the Mac declares a row: Usage, Settings, Help by key in its own menu;
 * a registry row (My profile, My apps, Get Sagax on mobile) by its place in
 * the flatMap over ACCOUNT_PLACES; Archived bots in the foot's places
 * (useSidebarRoster). -1 when absent. */
function macRow(key: string): number {
  if (key === "archived") return roster.indexOf('key: "archived"');
  if ((ACCOUNT_PLACES as readonly string[]).includes(key)) {
    const flatMap = mac.indexOf("(input.accountPlaces ?? ACCOUNT_PLACES).flatMap");
    const end = mac.indexOf("return [];", flatMap);
    return mac.slice(flatMap, end).indexOf(`id === ${JSON.stringify(key)}`) < 0 ? -1 : flatMap;
  }
  return mac.indexOf(`key: "${key}"`);
}

/** Rows the iPad must list, in the Mac's menu order. Registry rows follow
 * ACCOUNT_PLACES (Get Sagax on mobile hidden while it has no link). Archived
 * bots only has to be present in the foot's roster. The Mac's own rows are
 * checked by the positions macRow returns, not by this array alone. */
function macOrder(): string[] {
  const shown = ACCOUNT_PLACES.filter((id) => id !== "mobile");
  const order = ["usage", ...shown, "settings", "help", "archived", "switch-account", "sign-out"];
  const at = (key: string) => macRow(key);
  const missing = order.filter((key) => at(key) < 0);
  expect(missing, `rows missing on the Mac: ${missing.join(", ")}`).toEqual([]);

  // Replaces the removed it. Positions are the ones macRow already returns.
  // Registry rows share the flatMap index. The foot is declared above the
  // groups and rendered last, so only switch-account < sign-out is compared.
  const groupsAt = mac.indexOf("const groups: SidebarMenuItem[][]");
  expect(groupsAt, "the Mac account groups").toBeGreaterThanOrEqual(0);
  const usage = at("usage");
  const registry = at(shown[0] ?? "");
  const settings = at("settings");
  const help = at("help");
  expect(registry, "the ACCOUNT_PLACES flatMap").toBe(mac.indexOf("(input.accountPlaces ?? ACCOUNT_PLACES).flatMap"));
  expect(usage, "usage inside the account groups").toBeGreaterThanOrEqual(groupsAt);
  expect(usage, "usage before the places flatMap").toBeLessThan(registry);
  expect(registry, "places flatMap before settings").toBeLessThan(settings);
  expect(settings, "settings before help").toBeLessThan(help);
  expect(help, "help inside the account groups").toBeGreaterThanOrEqual(groupsAt);
  expect(at("switch-account"), "switch account before sign out").toBeLessThan(at("sign-out"));
  return order;
}

describe("iPad account menu follows the Mac's order", () => {
  it("lists the rows in the Mac's order", () => {
    const order = macOrder();
    // The body ends where the next function starts; a "// MARK:" in a comment
    // between the two is not the end (the file has none inside the menu).
    const start = swift.indexOf("func profile() -> [DesktopMenuEntry]");
    const next = /\n\s{4}(?:private )?func \w/.exec(swift.slice(start + 10));
    const body = swift.slice(start, next ? start + 10 + next.index : -1);
    expect(body.length, "the iPad's profile menu body").toBeGreaterThan(0);
    const at = order.map((key) => body.indexOf(`DesktopMenuEntry(id: "${key}"`));
    const missing = order.filter((_, i) => at[i]! < 0);
    expect(missing, `rows missing on the iPad: ${missing.join(", ")}`).toEqual([]);
    // In the order the menu builds its groups and rows (one strict pass).
    expect([...at].every((index, i) => i === 0 || index > at[i - 1]!)).toBe(true);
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
