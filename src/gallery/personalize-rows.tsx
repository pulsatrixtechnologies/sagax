/** Isolated gallery for screenshots of the personal switches of Settings >
 * General > Appearance > More appearance (src/lib/personalize-preferences.ts),
 * each group as the page draws it (not shipped). &group=sidebar|conversation,
 * &skin=<id>, &lang=<code>; &on=<id,id> turns those switches on first. */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { StoreProvider } from "../state/store";
import { ChatAccentRow, PersonalizeRows } from "../components/settings/AppearanceSettings";
import { SettingsGroup } from "../components/SettingsPrimitives";
import { loadLocale, t } from "../lib/i18n";
import { personalizeEntry } from "../lib/personalize-preferences";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skinParam = params.get("skin") as SkinId | null;
applySkin(skinParam && (SKIN_IDS as readonly string[]).includes(skinParam) ? skinParam : readSkin());
await loadLocale(params.get("lang") ?? "fr");
for (const id of (params.get("on") ?? "").split(",").filter(Boolean)) personalizeEntry(id).choice.set("on");
const group = params.get("group") === "conversation" ? "conversation" : "sidebar";

function Gallery() {
  return (
    <main className="min-h-screen bg-app p-6 text-ink" data-gallery-personalize="">
      <div className="mx-auto flex max-w-[680px] flex-col gap-6">
        <SettingsGroup title={t(group === "sidebar" ? "settings.group.sidebar" : "settings.group.conversation")} groupId={group}>
          <PersonalizeRows group={group} remoteActive={false} />
          {/* #8695: the accent row, drawn only on a theme that offers the choice */}
          {group === "conversation" && <ChatAccentRow />}
        </SettingsGroup>
      </div>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><StoreProvider><Gallery /></StoreProvider></StrictMode>);
