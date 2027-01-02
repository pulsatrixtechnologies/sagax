// The bot panel's Activity sections and its round head buttons, drawn in the
// person's order and without the ones they hid (M-20261203-037). The order
// and the hidden items are the whole-app layout (sagax.uiLayout.v1, zones
// botPanelSections and botPanelButtons): the Customize mode edits a draft of
// it in place, Settings > Appearance > Bot panel layout edits it directly.
import type { ReactNode } from "react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useBotPanelSectionVisibility } from "@/lib/panel-visibility";
import { PANEL_BUTTONS, PANEL_SECTIONS } from "@/lib/ui-layout/types";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { BOT_PANEL_BUTTON_LABEL_KEYS, BOT_PANEL_SECTION_LABEL_KEYS } from "@/lib/ui-layout/registry";
import type { BotPanelButtonId, BotPanelSectionId, ZoneId } from "@/lib/ui-layout/types";
import type { LocaleKey } from "@/locales";
import { UiAllHidden, UiMovable, useUiCustomize, useUiZoneProps } from "@/components/ui-customize";

/** What a surface offers for this bot: a node per id it can draw (the node
 * may still draw nothing, as an empty section does); an id it leaves out
 * does not apply here (no Computer card in Simple mode, no Share for a bot
 * the person cannot share). */
export type Offered<Id extends string> = Partial<Record<Id, ReactNode>>;

function useZone(zoneId: ZoneId) {
  const ui = useUiCustomize();
  const stored = useUiLayout();
  return { zone: ui.active ? ui.draft.zones[zoneId] : stored.zones[zoneId] };
}

/** Expanded details follow the button that owns them. */
export function usePanelButtonDetails(id: BotPanelButtonId) {
  const { zone } = useZone("botPanelButtons");
  return !zone.hidden.includes(id);
}

/** The Activity tab's sections, top to bottom in the person's order; the
 * Dots profile card draws its own through this too, `className` its measure. */
export function BotPanelSections({ offered, className, workReview }: { workReview?: boolean; offered: Offered<BotPanelSectionId>; className?: string }) {
  const { zone } = useZone("botPanelSections");
  const zoneProps = useUiZoneProps("botPanelSections");
  const visibility = useBotPanelSectionVisibility();
  const ids = (orderedOf(zone, PANEL_SECTIONS) as BotPanelSectionId[]).filter((id) => offered[id] !== undefined);
  // A saved order takes priority over the work review's initial reading order.
  const initial = ids.every((id, i) => !i || PANEL_SECTIONS.indexOf(id) > PANEL_SECTIONS.indexOf(ids[i - 1]!));
  const preset = zone.order.slice(0, 4).join() === "dotsProfile,dotsContact,computer,taskList";
  if (workReview && (initial || preset)) {
    if (preset && ids.includes("taskList")) ids.push(...ids.splice(ids.indexOf("taskList"), 1));
    const main = ids.indexOf("unfinishedWork");
    if (main > 0) ids.unshift(...ids.splice(main, 1));
  }
  return (
    <div data-bot-panel-sections="" {...zoneProps} className={cn("flex flex-col gap-5 px-4 pb-6 max-lg:px-2", className)}>
      {ids.map((id) => (
        <UiMovable key={id} zoneId="botPanelSections" id={id} label={t(BOT_PANEL_SECTION_LABEL_KEYS[id] as LocaleKey)}
          list={ids} visibility={visibility[id]}>
          {offered[id]}
        </UiMovable>
      ))}
      {/* A section can draw nothing: only the page knows, and styles.css shows this when none draws. */}
      <UiAllHidden zoneId="botPanelSections" ids={PANEL_SECTIONS.filter((id) => offered[id] !== undefined)} empty
        off={offered.suggestions !== undefined && !zone.hidden.includes("suggestions") && visibility.suggestions?.shown === false} />
    </div>
  );
}

/** The round buttons at the panel's top right, left to right in the
 * person's order. */
export function BotPanelHeadButtons({ offered, children, pills, inline }: { inline?: boolean; pills?: boolean; offered: Offered<BotPanelButtonId>; children?: ReactNode }) {
  const { zone } = useZone("botPanelButtons");
  const zoneProps = useUiZoneProps("botPanelButtons");
  const ids = (orderedOf(zone, PANEL_BUTTONS) as BotPanelButtonId[]).filter((id) => offered[id] != null);
  const Container = inline ? "span" : "div";
  return (
    <Container data-bot-panel-buttons="" {...zoneProps} className={inline ? "contents" : pills ? "relative flex flex-wrap items-stretch gap-2" : "pointer-events-auto flex items-center gap-2"}>
      {ids.map((id) => (
        <UiMovable key={id} zoneId="botPanelButtons" id={id} label={t(pills && id === "gear" ? "botPanel.editBot" : BOT_PANEL_BUTTON_LABEL_KEYS[id] as LocaleKey)} list={ids}>
          {offered[id]}
        </UiMovable>
      ))}
      {children}
    </Container>
  );
}
