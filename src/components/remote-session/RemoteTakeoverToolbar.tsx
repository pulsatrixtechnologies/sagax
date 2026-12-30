// The remote bar in the takeover window's black band (mockup A,
// D-20261216-024): the screen picker, the clipboard chip and the sound
// button, each hidden until the caps announce that the computer offers it,
// and the Fit / Actual size toggle that always stays (it is not an extra).
import type { ScreenPickerState } from "./use-remote-control";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { RemoteClipboardChip } from "./RemoteClipboardChip";
import { RemoteScreenPicker } from "./RemoteScreenPicker";
import { RemoteSoundButton } from "./RemoteSoundButton";

/** The pieces of the band's left side. `caps` is what the server agreed to
 * after the handshake; until it lands, only the toggle is shown. */
export function RemoteTakeoverToolbar({ caps, picker, actual, onActualChange }: {
  caps: readonly string[];
  picker?: ScreenPickerState;
  actual: boolean;
  onActualChange: (actual: boolean) => void;
}) {
  return (
    <div data-remote-toolbar="" className="flex min-w-0 items-center gap-2">
      {caps.includes("screens") && picker && <RemoteScreenPicker {...picker} />}
      <div data-remote-view-toggle="" role="group" aria-label={t("remoteTakeover.viewFit")}
        className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-white/8 p-0.5">
        <button type="button" data-remote-view-fit="" aria-pressed={!actual} onClick={() => onActualChange(false)}
          className={cn("rounded-full px-2 sm:px-3.5 py-1.5 text-[12px] font-medium transition-colors",
            !actual ? "bg-white/16 text-white shadow-sm" : "text-white/55 hover:text-white/80")}>
          {t("remoteTakeover.viewFit")}
        </button>
        <button type="button" data-remote-view-actual="" aria-pressed={actual} onClick={() => onActualChange(true)}
          className={cn("rounded-full px-2 sm:px-3.5 py-1.5 text-[12px] font-medium transition-colors",
            actual ? "bg-white/16 text-white shadow-sm" : "text-white/55 hover:text-white/80")}>
          {t("remoteTakeover.viewActual")}
        </button>
      </div>
      <RemoteClipboardChip caps={caps} />
      <RemoteSoundButton caps={caps} />
    </div>
  );
}