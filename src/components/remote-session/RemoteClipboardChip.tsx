// The clipboard chip of the remote bar: an empty slot until the computer
// announces the "clip" cap. The state, « Coller sur le poste » and the copy
// badge land with the clipboard lot (plan section 2, PS-11).
import { Clipboard } from "lucide-react";

import { t } from "@/lib/i18n";

export function RemoteClipboardChip({ caps }: { caps: readonly string[] }) {
  if (!caps.includes("clip")) return null;
  return (
    <div data-remote-clipboard-chip="" className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-white/8 px-3.5 py-1.5 text-[12px] font-medium text-white/80">
      <Clipboard size={13} aria-hidden="true" />
      {t("remoteTakeover.clipboard")}
    </div>
  );
}