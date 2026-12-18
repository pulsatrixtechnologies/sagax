// The iPad's account menu (DesktopSidebarMenus.profile in
// ios/App/Desktop/DesktopMenu.swift) lists the Mac's rows in the Mac's order
// (D-20261207-013). Since #8332 (lot D1) the Mac builds the account menu from
// the places registry (src/lib/places.ts): ACCOUNT_PLACES lists My profile,
// Get Sagax on mobile and My apps in order, and each row's key is its place
// id (PlacesList.placeMenuItem). The Mac's own rows around them are written
// in SidebarProfileMenu.tsx: Usage, Settings, Help; Archived bots joins the
// foot (useSidebarRoster); Switch account, then Sign out. This test reads
// that one source, never a copy of the list. "Get Sagax on mobile" is hidden
// on the Mac while SAGAX_MOBILE_URL is null, so it is hidden here too.
// M-20261209-044.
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

/** The Mac's account menu rows, in the order the Mac builds them: Usage, then
 * the registry's rows in ACCOUNT_PLACES' order (Get Sagax on mobile hidden
 * while it has no link), then Settings, Help, the foot's places (Archived
 * bots, spliced just above Switch account, footerMenuItems), and the foot's
 * rows. Each row's place in this order is where the Mac writes it, except the
 * registry's rows, which the menu builds as one group from the registry's own
 * list (they keep Usage's place, the group opening just under it). */
function macOrder(): string[] {
  const shown = ACCOUNT_PLACES.filter((id) => id !== "mobile");
  const order = ["usage", ...shown, "settings", "help", "archived", "switch-account", "sign-out"];
  const every = order.map((key) => [key, macRow(key)] as const).filter(([, index]) => index < 0);
  expect(every, `rows missing on the Mac: ${every.map(([key]) => key).join(", ")}`).toEqual([]);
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
