import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import { ZONE_REGISTRY } from "@/lib/ui-layout/registry";
import { formatTime } from "@/state/store";
import { UiMovable } from "../ui-customize/UiMovable";
import { useUiCustomize } from "../ui-customize/UiCustomizeMode";

/** The time a run finished, under a row that has no message bar of its own
 * (a folded step row, a card): the one place the run's end time reads when
 * the closing message is not a bubble (#9862). A row that draws a bubble
 * keeps its own bar's time instead, never a second one here. The element is
 * registered like its neighbours: hideable and movable in customize mode. */
export function RunEndTime({ at }: { at: number }) {
  const { draft } = useUiCustomize();
  const known = ZONE_REGISTRY.runEndTimes.components.map((component) => component.id);
  if (!orderedOf(draft.zones.runEndTimes, known).includes("time")) return null;
  return (
    <UiMovable zoneId="runEndTimes" id="time" label={t("ui.customize.item.runEndTime" as LocaleKey)}>
      <div data-run-end-time="" className="ms-1 flex">
        <time dateTime={new Date(at).toISOString()} className="select-none px-1 text-[11px] tabular-nums leading-4 text-ink-tertiary">
          {formatTime(at)}
        </time>
      </div>
    </UiMovable>
  );
}