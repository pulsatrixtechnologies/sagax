// Settings > General > Appearance > More appearance: "Bot panel layout" (in
// Sidebar, beside the panel's other rows) and "Message bar buttons" (in
// Conversation) [M-20261203-037]. They list what the Customize mode moves in
// place (right click > Customize), in the same order, with the same eye, the
// same Move up and Move down and a Reset; a hidden item comes back here. One
// setting, two entry points: the same store (sagax.uiLayout.v1) and the same
// moves (src/lib/ui-layout/), written at once instead of through the mode's
// draft. Suggested and Permissions keep their own switch (panel-visibility.ts):
// their eye here is that switch.
import { ChevronDown, ChevronUp, Eye, EyeOff } from "lucide-react";

import type { InterfaceLayout } from "@/lib/interface-layout";
import { t } from "@/lib/i18n";
import type { LocaleKey } from "@/locales";
import { setShowPermissions, setShowSuggestions, useBotPanelSectionVisibility } from "@/lib/panel-visibility";
import { editMessageBar, seated } from "@/lib/composer-meter-seats";
import { resetList, resetZone, stepComposerItem, stepInList } from "@/lib/ui-layout/bot-panel-order";
import { hideInZone, placeComposerResearch, restoreInZone } from "@/lib/ui-layout/draft";
import { PANEL_TAB_IDS } from "@/lib/ui-layout/bot-page-order";
import { getUiLayout, setUiLayout, useUiLayout } from "@/lib/ui-layout/preference";
import { BOT_PANEL_BUTTON_LABEL_KEYS, BOT_PANEL_SECTION_LABEL_KEYS } from "@/lib/ui-layout/registry";
import {
  BOT_PANEL_BUTTON_IDS,
  BOT_PANEL_SECTION_IDS,
  composerBarIds,
  type UiLayoutV1,
  type ZoneId,
} from "@/lib/ui-layout/types";
import { cn } from "@/lib/cn";

/** One item of a list: its name, a grey line when hiding it needs one, whether
 * it shows, and how it moves and shows or hides. */
export type LayoutItem = {
  id: string;
  label: string;
  note?: string;
  showAction?: { label: string; title: string };
  hidden: boolean;
  up?: () => void;
  down?: () => void;
  toggle: () => void;
};

const ICON_BUTTON = "ui-icon-button size-7";

function change(next: (layout: UiLayoutV1) => UiLayoutV1): void {
  setUiLayout(next(getUiLayout()));
}

/** After a move the row stands elsewhere: the focus follows it, on the same
 * button when it can still move that way, else on the other one. */
function refocus(list: string, id: string, dir: "up" | "down"): void {
  if (typeof window === "undefined") return;
  window.requestAnimationFrame(() => {
    const row = [...document.querySelectorAll<HTMLElement>(`[data-layout-list="${list}"] [data-layout-item]`)]
      .find((candidate) => candidate.getAttribute("data-layout-item") === id);
    const same = row?.querySelector<HTMLButtonElement>(`[data-layout-move="${dir}"]`);
    const other = row?.querySelector<HTMLButtonElement>(`[data-layout-move="${dir === "up" ? "down" : "up"}"]`);
    (same && !same.disabled ? same : other)?.focus();
  });
}

/** One titled list: a row per item with Move up, Move down and the eye. */
export function LayoutList({ list, title, items }: { list: string; title?: string; items: readonly LayoutItem[] }) {
  return (
    <div data-layout-list={list} className="flex flex-col">
      {title && <div className="px-3.5 pb-0.5 pt-2 text-[12px] leading-4 text-ink-tertiary">{title}</div>}
      {items.map((item) => (
        // a settings row's type, its buttons kept on its line at any width
        <div key={item.id} role="group" aria-label={item.label} data-layout-item={item.id} data-layout-hidden={item.hidden ? "" : undefined}
          className="flex min-h-[44px] items-center gap-3 px-3.5 py-1.5">
          <div className="min-w-0 flex-1">
            <div className={cn("text-[13px] leading-[18px]", item.hidden ? "text-ink-tertiary" : "text-ink")}>{item.label}</div>
            {item.note && <div className="mt-0.5 text-[12px] leading-4 text-ink-secondary">{item.note}</div>}
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button type="button" data-layout-move="up" disabled={!item.up} className={ICON_BUTTON}
              aria-label={t("ui.customize.moveUpItem", { name: item.label })} title={t("ui.customize.moveUp")}
              onClick={() => { item.up?.(); refocus(list, item.id, "up"); }}>
              <ChevronUp size={15} aria-hidden="true" />
            </button>
            <button type="button" data-layout-move="down" disabled={!item.down} className={ICON_BUTTON}
              aria-label={t("ui.customize.moveDownItem", { name: item.label })} title={t("ui.customize.moveDown")}
              onClick={() => { item.down?.(); refocus(list, item.id, "down"); }}>
              <ChevronDown size={15} aria-hidden="true" />
            </button>
            <button type="button" data-layout-eye={item.hidden ? "hidden" : "shown"} className={ICON_BUTTON} onClick={item.toggle}
              aria-label={item.hidden ? item.showAction?.label ?? t("ui.customize.showItem", { name: item.label }) : t("ui.customize.hideItem", { name: item.label })}
              title={item.hidden ? item.showAction?.title ?? t("settings.appearance.show") : t("settings.appearance.hide")}>
              {item.hidden ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** The items of one list of a zone: the shown ones in the zone's order, then
 * the hidden ones (a hidden item comes back at the end of the list). */
export function zoneItems(layout: UiLayoutV1, zoneId: ZoneId, ids: readonly string[], label: (id: string) => string, note?: (id: string) => string | undefined): LayoutItem[] {
  const zone = layout.zones[zoneId];
  const shown = zone.order.filter((id) => ids.includes(id));
  const hidden = zone.hidden.filter((id) => ids.includes(id));
  return [
    ...shown.map((id, at) => ({
      id, label: label(id), note: note?.(id), hidden: false,
      up: at > 0 ? () => change((current) => stepInList(current, zoneId, id, -1, ids)) : undefined,
      down: at < shown.length - 1 ? () => change((current) => stepInList(current, zoneId, id, 1, ids)) : undefined,
      toggle: () => change((current) => hideInZone(current, zoneId, id)),
    })),
    ...hidden.map((id) => ({
      id, label: label(id), note: note?.(id), hidden: true,
      toggle: () => change((current) => restoreInZone(current, zoneId, id)),
    })),
  ];
}

function ResetRow({ onReset }: { onReset: () => void }) {
  return (
    <div className="flex justify-end px-3.5 pb-1 pt-2">
      <button type="button" data-layout-reset="" className="ui-button ui-button-sm" onClick={onReset}>{t("ui.customize.reset")}</button>
    </div>
  );
}

const sectionLabel = (id: string) => t(BOT_PANEL_SECTION_LABEL_KEYS[id as keyof typeof BOT_PANEL_SECTION_LABEL_KEYS] as LocaleKey);

/** Sidebar > Bot panel layout: the panel's tabs, its Activity sections and
 * its round buttons, how many are hidden, and the Reset of all three. */
export function useBotPanelLayout() {
  const layout = useUiLayout();
  const visibility = useBotPanelSectionVisibility();
  const tabs = zoneItems(layout, "botPage", PANEL_TAB_IDS, (id) => t(`ui.customize.item.${id.replace(":", ".")}` as LocaleKey));
  // "Tasks" and "Task" are two sections: a grey line tells them apart
  const sectionNote = (id: string) => id === "taskList" || id === "coding" ? t(`settings.botPanelLayout.note.${id}` as LocaleKey) : undefined;
  const showActions: Record<string, LayoutItem["showAction"]> = {
    suggestions: { label: t("settings.showSuggestions.title"), title: t("settings.showSuggestions.show") },
    permissions: { label: t("settings.showPermissions.title"), title: t("settings.showPermissions.show") },
  };
  const sections = zoneItems(layout, "botPanelSections", BOT_PANEL_SECTION_IDS, sectionLabel, sectionNote).map((item) => {
    const section = visibility[item.id];
    return section ? { ...item, hidden: !section.shown, showAction: showActions[item.id], toggle: section.toggle } : item;
  });
  const buttons = zoneItems(layout, "botPanelButtons", BOT_PANEL_BUTTON_IDS,
    (id) => t(BOT_PANEL_BUTTON_LABEL_KEYS[id as keyof typeof BOT_PANEL_BUTTON_LABEL_KEYS] as LocaleKey),
    (id) => id === "close" ? t("settings.layout.closeNote") : undefined);
  const reset = () => {
    change((current) => resetZone(resetZone(resetList(current, "botPage", PANEL_TAB_IDS), "botPanelSections"), "botPanelButtons"));
    // the two sections with a switch of their own go back to its default
    setShowSuggestions(true);
    setShowPermissions(false);
  };
  return { tabs, sections, buttons, hiddenCount: [...tabs, ...sections, ...buttons].filter((item) => item.hidden).length, reset };
}

export function BotPanelLayoutSettings({ layout }: { layout: ReturnType<typeof useBotPanelLayout> }) {
  return (
    <div data-settings-layout="botPanel" className="flex flex-col">
      <LayoutList list="tabs" title={t("settings.botPanelLayout.tabs")} items={layout.tabs} />
      <LayoutList list="sections" title={t("settings.botPanelLayout.sections")} items={layout.sections} />
      <LayoutList list="buttons" title={t("settings.botPanelLayout.buttons")} items={layout.buttons} />
      <ResetRow onReset={layout.reset} />
    </div>
  );
}

/** The message bar's buttons as one line, the message field among them: the
 * buttons left of it, the field (it never moves), the buttons right of it. */
export function messageBarItems(saved: UiLayoutV1, composer: InterfaceLayout["composer"]): LayoutItem[] {
  const ids = composerBarIds(composer);
  // Research has a row where the layout's + menu offers it (Inspired by Claude), beside the + until it is moved.
  // The context and the plan are listed where this layout seats them; only a move or a hide of one of them saves it.
  const placed = (current: UiLayoutV1) => (ids.includes("research") ? placeComposerResearch(current) : current);
  const edited = (from: UiLayoutV1, id: string, next: (current: UiLayoutV1) => UiLayoutV1) => editMessageBar(placed(from), composer.meter, id, next);
  const edit = (id: string, next: (current: UiLayoutV1) => UiLayoutV1) => change((current) => edited(current, id, next));
  const shown = placed(saved);
  const zone = seated(shown, composer.meter).zones.composerBar;
  // "usage" is the plan's limits here (#10385); the iPad's shell still draws the pill and keeps its name
  const label = (id: string) => t(`settings.messageBarLayout.item.${id === "usage" ? "plan" : id}` as LocaleKey);
  const line = zone.order.filter((id) => ids.includes(id));
  const left = zone.order.slice(0, zone.left ?? 0).filter((id) => ids.includes(id)).length;
  // no arrow where a step would change nothing: at an end, or with only the seated context past it
  const step = (id: string, delta: -1 | 1) => {
    const next = (current: UiLayoutV1) => stepComposerItem(current, id, delta, ids);
    return edited(shown, id, next) === shown ? undefined : () => edit(id, next);
  };
  const items: LayoutItem[] = line.map((id) => ({
    id, label: label(id), hidden: false,
    up: step(id, -1),
    down: step(id, 1),
    toggle: () => edit(id, (current) => hideInZone(current, "composerBar", id)),
  }));
  const field: LayoutItem = { id: "field", label: t("settings.messageBarLayout.field"), hidden: false, toggle: () => undefined };
  const hidden = zone.hidden.filter((id) => ids.includes(id)).map((id) => ({
    id, label: label(id), hidden: true,
    toggle: () => edit(id, (current) => restoreInZone(current, "composerBar", id)),
  }));
  return [...items.slice(0, left), field, ...items.slice(left), ...hidden];
}

/** Conversation > Message bar buttons, open. */
export function MessageBarLayoutSettings({ items }: { items: readonly LayoutItem[] }) {
  return (
    <div data-settings-layout="messageBar" className="flex flex-col">
      <MessageBarList items={items} />
      <ResetRow onReset={() => change((current) => resetZone(current, "composerBar"))} />
    </div>
  );
}

/** The message bar's line: the field is a plain row that neither moves nor hides. */
function MessageBarList({ items }: { items: readonly LayoutItem[] }) {
  const at = items.findIndex((item) => item.id === "field");
  return (
    <>
      <LayoutList list="messageBar" items={items.slice(0, at)} />
      <div data-layout-field="" className="px-3.5 py-2.5 text-[13px] leading-[18px] text-ink-secondary">{items[at]?.label}</div>
      <LayoutList list="messageBar" items={items.slice(at + 1)} />
    </>
  );
}
