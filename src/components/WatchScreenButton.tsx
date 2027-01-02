import { Monitor } from "lucide-react";
import { COMPACT_BUBBLE } from "@/lib/compact-chip";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { liveScreenPlace, type EffectivePlace, type Place } from "@/lib/place";
import { isScreenPanelOpen, openScreenPanel } from "@/lib/screen-panel";
import type { ScreenPlace } from "@/lib/screen-places";
import type { Message } from "@/state/store";

/** Map a live tool's place to the Screen panel tab that shows it. */
export function screenPlaceForWatch(place: Place): ScreenPlace {
  return place === "browser" ? "browser" : "vm";
}

/** The Screen panel's tab a running tool uses now; null when none does or the panel is open. */
export function watchScreenPlace(messages: readonly Message[], liveTools: ReadonlySet<string>, place: EffectivePlace): ScreenPlace | null {
  const screen = isScreenPanelOpen() ? null : liveScreenPlace(messages, liveTools, place);
  return screen ? screenPlaceForWatch(screen) : null;
}

/** A "Watch" pill in the chat header while a running tool call uses the bot's
 * screen and the Screen panel is closed, so the person can see what the bot is
 * doing without hunting for the monitor shortcut. Opens the panel on the tab
 * that shows that tool (Browser or VM). */
export function WatchScreenButton({
  messages,
  liveTools,
  place,
}: {
  messages: readonly Message[];
  liveTools: ReadonlySet<string>;
  place: EffectivePlace;
}) {
  // beside the crumb (Claude) it answers a press as the controls next to it (#11804)
  const pressed = useInterfaceLayout().top === "breadcrumb";
  const screen = watchScreenPlace(messages, liveTools, place);
  if (!screen) return null;
  return (
    <button
      type="button"
      data-testid="watch-screen"
      onClick={() => openScreenPanel(screen)}
      className={cn(
        "flex h-9 items-center gap-1.5 rounded-full border border-hairline/40 bg-raised/60 px-3 text-[13px] text-ink-secondary hover:bg-raised hover:text-ink",
        COMPACT_BUBBLE,
        pressed && "ui-press",
      )}
      title={t("chat.watchScreenHint")}
    >
      <Monitor size={13} aria-hidden="true" />
      <span className="@max-4xl/chathead:sr-only">{t("chat.watchScreen")}</span>
    </button>
  );
}
