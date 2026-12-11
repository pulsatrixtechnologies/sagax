// Gallery of the shared colour picker and the bot colour that opens it.
// Not shipped.
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { ColourPicker } from "@/components/ColourPicker";
import MascotPicker from "@/components/floating-bots/MascotPicker";
import { loadLocale } from "@/lib/i18n";
import { applySkin, SKIN_IDS, type SkinId } from "@/lib/skins";
import { botMascotLook } from "../../shared/mascot-look";
import "../styles.css";

const params = new URLSearchParams(location.search);
const asked = params.get("skin");
applySkin(asked && (SKIN_IDS as readonly string[]).includes(asked) ? (asked as SkinId) : "pulsatrix");
await loadLocale(params.get("lang") ?? "en");
const part = params.get("part") ?? "both";

function PickerDemo() {
  const [hex, setHex] = useState("#3c76f4");
  return (
    <div className="w-[320px]" data-colour-gallery="picker">
      <ColourPicker value={hex} onChange={setHex} label="Colour" previewName="Ada" />
    </div>
  );
}

function MascotDemo() {
  return (
    <div data-colour-gallery="mascot">
      <MascotPicker
        bot={{ name: "Ada", color: "teal", mascotSkin: "none", mascotLook: botMascotLook({ character: "shape", shape: "cup" }) }}
        onPatch={() => undefined}
        initialLayer={params.get("open") === "colour" ? "colour" : undefined}
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <main className="flex min-h-screen items-start gap-8 bg-app p-6 text-ink">
      {part !== "mascot" && <PickerDemo />}
      {part !== "picker" && <MascotDemo />}
    </main>
  </StrictMode>,
);
