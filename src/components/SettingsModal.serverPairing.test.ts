import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSettingsSection } from "@/state/store";
import { SettingsModal } from "./SettingsModal";

// The former "Pair devices" section is not a page of the rail: the pairing and
// remote access live on the Devices page, one page further on Computer
// (#6086). An old link to the section opens that page for local and remote clients.
const fixture = vi.hoisted(() => ({ section: "companion" as AppSettingsSection, config: undefined as { cloudHome?: boolean; signIn?: object } | undefined, phonePairing: 0 }));
vi.mock("@/lib/interface-mode", () => ({ useAdvancedMode: () => true, setAdvancedMode: () => {} }));
vi.mock("./DesktopCapabilities", () => ({ useDesktopCapabilities: () => ({ capabilities: {} }) }));
vi.mock("@/state/store", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/state/store")>(),
  api: vi.fn(),
  useStore: () => ({ state: { appSettingsSection: fixture.section, config: fixture.config, appSettingsPhonePairing: fixture.phonePairing }, dispatch: vi.fn() }),
}));
vi.mock("./RemoteComputerSection", () => ({ RemoteComputerSection: () => null }));
vi.mock("./CustomDomainSettings", () => ({ CustomDomainSettings: () => null }));
vi.mock("./lazy-settings-sections", async (importOriginal) => ({
  ...await importOriginal<typeof import("./lazy-settings-sections")>(),
  DevicesSettings: () => "DEVICES_PAGE_MARKER",
}));

beforeEach(() => {
  vi.clearAllMocks();
  fixture.section = "companion";
  fixture.config = undefined;
  fixture.phonePairing = 0;
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const render = () => renderToStaticMarkup(createElement(SettingsModal));

describe("an old Pair devices link opens the Devices page", () => {
  it.each([
    ["a browser", {}],
    ["the desktop app on its own server", { ogb: { companion: {} } }],
  // Updated for D-20261211-004: the Devices page is one page further on Permissions (not Computer).
  ])("is not in the menu and an old link opens Devices on Permissions, in %s", (_where, win) => {
    vi.stubGlobal("window", win);
    fixture.phonePairing = 2;
    const html = render();
    expect(html).not.toContain('<option value="companion"');
    expect(html).not.toContain(">Pair devices<");
    expect(html).toContain('<option value="security" selected="">Permissions</option>');
    expect(html).not.toContain('<option value="general" selected');
    // the page itself, not Computer's own rows
    expect(html).toContain("DEVICES_PAGE_MARKER");
  });

  it("opens Devices from an old link on a remote client", () => {
    vi.stubGlobal("window", { ogb: { companion: {}, remoteClient: { active: true } } });
    const html = render();
    // Updated for D-20261211-004: on Permissions, which a remote client keeps for its devices
    expect(html).toContain('<option value="security" selected="">Permissions</option>');
    expect(html).toContain("DEVICES_PAGE_MARKER");
  });

  // 2026-10-15: People is hidden in the app too, even where the server
  // serves a sign-in list (its routes stay).
  it("leaves People out even where the server serves a sign-in list", () => {
    vi.stubGlobal("window", {});
    fixture.config = { signIn: {} };
    expect(render()).not.toContain(">People<");
  });
});
