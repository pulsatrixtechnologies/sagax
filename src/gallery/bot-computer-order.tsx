// Headless capture: My computers beside a bot's own order. Invented names.
// The cloud row is asleep. Nothing here starts a computer.
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";

import { WorksOnControl } from "../components/computer/WorksOnSetting";
import { MyDevicesList } from "../components/remote-session/MyDevicesList";
import { t, loadLocale } from "../lib/i18n";
import type { MyDevice } from "../lib/desktop-bridge";
import { applySkin, readSkin, SKIN_IDS, type SkinId } from "../lib/skins";
import "../styles.css";

const params = new URLSearchParams(location.search);
const skin = params.get("skin") as SkinId | null;
applySkin(skin && (SKIN_IDS as readonly string[]).includes(skin) ? skin : readSkin());
await loadLocale(params.get("lang") ?? "en");

const now = Date.now();
const laptop: MyDevice = {
  key: "laptop", name: "Laptop", desktopId: "laptop", current: true,
  kind: "computer", platform: "darwin", online: true, lastSeenAt: now, access: "always",
};
const tower: MyDevice = {
  key: "tower", name: "Tower", desktopId: "tower", current: false,
  kind: "computer", platform: "linux", online: true, lastSeenAt: now - 60_000, access: "always",
};

function Page() {
  const [saved, setSaved] = useState<string[] | null>(["computer:laptop", "computer:tower", "cloud"]);
  return (
    <main data-bot-computer-order-gallery="" className="flex min-h-screen flex-wrap gap-8 bg-panel p-6 text-ink">
      <section className="w-full max-w-[420px]">
        <h1 className="mb-3 text-[15px] font-medium">Ada</h1>
        <MyDevicesList devices={[laptop, tower]} order={{ saved, onChange: setSaved, cloudLine: t("myDevices.cloud.asleep") }} />
      </section>
      <section className="w-full max-w-[420px]">
        <h1 className="mb-3 text-[15px] font-medium">Nimbus</h1>
        <WorksOnControl order={["cloud", "computers"]} organization cloudOffered onChange={() => {}} />
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Page />
  </StrictMode>,
);
