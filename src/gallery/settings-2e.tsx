/** Isolated gallery for screenshots of the parity 2E settings (not shipped):
 * Accessibility, the notification sound row, the time zone rows and the
 * other computers with Rename and Remove. &skin=<id>, &lang=<code>. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StoreProvider } from "../state/store";
import { AccessibilityGroup } from "../components/settings/AppearanceSettings";
import { BotWorkplaceSettings, DevicesPageEntry } from "../components/settings/BotWorkplaceSettings";
import { TimeZoneRows } from "../components/settings/TimeZoneSettings";
import { NotificationSettings } from "../components/NotificationSettings";
import { SettingsGroup } from "../components/SettingsPrimitives";
import { installAccessibility } from "../lib/accessibility-preferences";
import type { DesktopBridgeStatus } from "../lib/desktop-bridge";
import { loadLocale, t } from "../lib/i18n";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
installAccessibility();
await loadLocale(params.get("lang") ?? "fr");

const now = Date.now();
const status: DesktopBridgeStatus = {
  connected: true,
  tunnel: false,
  workplace: { network: "all", place: "computer" },
  activity: [],
  routedThisSession: 3,
  devices: [
    { key: "desk", name: "Office desktop", kind: "computer", platform: "darwin", online: true, lastSeenAt: now, current: true, access: "always", desktopId: "d1" },
    { key: "phone", name: "Work phone", kind: "phone", platform: "ios", online: false, lastSeenAt: now - 86_400_000, current: false, access: null, desktopId: null },
  ],
  desktops: [
    { id: "d1", name: "Office desktop", platform: "darwin", online: true, busy: false, lastSeenAt: now },
    { id: "d2", name: "Studio computer", platform: "win32", online: true, busy: false, lastSeenAt: now - 5_000 },
    { id: "d3", name: "Travel laptop", platform: "darwin", online: false, busy: false, lastSeenAt: now - 3 * 86_400_000 },
  ],
};

const original = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
  if (url.includes("/api/settings/bot")) {
    return new Response(JSON.stringify({ settings: { autoReviewDefault: false, timeZone: "America/Toronto", timeZoneAuto: params.get("auto") === "1" }, scope: "person", hostTimeZone: "UTC", effectiveTimeZone: "America/Toronto" }), { headers: { "content-type": "application/json" } });
  }
  if (url.includes("/api/me/signals")) return new Response(JSON.stringify({ budget: "10", quiet: JSON.stringify({ start: "22:00", end: "07:00", timeZone: "America/Toronto" }) }), { headers: { "content-type": "application/json" } });
  if (url.includes("/api/me/desktop-bridge/computers/")) return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } });
  return original(input, init);
};

function Gallery() {
  return (
    <main className="min-h-screen bg-app p-6 text-ink" data-gallery-settings="">
      <div className="mx-auto flex max-w-[680px] flex-col gap-6">
        <AccessibilityGroup />
        <SettingsGroup title={t("settings.group.appearance")} groupId="appearance">
          <TimeZoneRows />
        </SettingsGroup>
        <NotificationSettings />
        <div data-computer-panel="" className="flex flex-col gap-4">
          <SettingsGroup title={t("computer.group.yours")} groupId="computer">
            <BotWorkplaceSettings status={status} />
          </SettingsGroup>
          <DevicesPageEntry />
        </div>
      </div>
    </main>
  );
}

/** &only=accessibility: the Accessibility card alone, without the store the other cards read (#8718's captures). */
function AccessibilityOnly() {
  return (
    <main className="min-h-screen bg-app p-6 text-ink" data-gallery-settings="">
      <div className="mx-auto flex max-w-[680px] flex-col gap-6"><AccessibilityGroup /></div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(params.get("only") === "accessibility" ? <StrictMode><AccessibilityOnly /></StrictMode> : <StrictMode><StoreProvider><Gallery /></StoreProvider></StrictMode>);
