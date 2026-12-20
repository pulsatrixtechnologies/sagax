// The sound button of the remote bar: an empty slot until the computer
// announces the "audio" cap. Playing the computer's sound and the volume
// land with the sound lot (plan section 2, PS-18).
import { Volume2 } from "lucide-react";

import { t } from "@/lib/i18n";

export function RemoteSoundButton({ caps }: { caps: readonly string[] }) {
  if (!caps.includes("audio")) return null;
  return (
    <div data-remote-sound-button="" className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#f5d76e] px-3.5 py-1.5 text-[12px] font-medium text-black">
      <Volume2 size={13} aria-hidden="true" />
      {t("remoteTakeover.sound")}
    </div>
  );
}