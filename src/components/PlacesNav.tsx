// Claude's column, top to bottom (#10941, M-20261226-019): the title bar
// (collapse, back, forward, then Chat and Code), and the places: New, Search,
// Projects, Library, Scheduled, Plugins, then More, whose menu holds every
// other place and "Edit sidebar". Every row is an item of the Customize zone
// `places`: it moves and hides there, and a hidden one waits under More.
import { useLayoutEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Code2, Ellipsis, MessagesSquare, PanelLeft } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { ariaKeyShortcuts } from "@/lib/keyboard-shortcuts";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { claudeControlAriaKeys } from "@/lib/layout-chords";
import { layOutPlaces, openPlace, type Place } from "@/lib/places";
import { useProjectsOn } from "@/lib/project-view";
import { isRoutineProblemRun } from "@/lib/routines";
import { useShowThreads } from "@/lib/thread-preferences";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { ownProfileShown } from "@/state/store/reduce-profile";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { useDesktopCapabilities } from "./DesktopCapabilities";
import { CreationRows, useCreation } from "./PlacesCreation";
import { PLACE_CONTEXT, movablePlace, placeMenuItem, usePlaceHandlers } from "./PlacesList";
import { OrganizeMenu } from "./PlacesOrganizer";
import { SidebarPlaces, placeRowClass, type SidebarPlace } from "./SidebarPlaces";
import { SidebarPopoverMenu, type SidebarMenuItem } from "./SidebarPopoverMenu";
import { UiMovable, useUiCustomize } from "./ui-customize";
import { ShortcutHint } from "./ShortcutHint";

const BAR_BUTTON = "ui-press window-no-drag flex size-7 items-center justify-center rounded-md text-sidebar-ink outline-none hover:bg-sidebar-hover focus-visible:ring-2 focus-visible:ring-focus disabled:text-sidebar-ink-secondary disabled:opacity-60 disabled:hover:bg-transparent";

/** Back and forward among the places seen (src/App.tsx-parts/usePlaceHistory.ts). */
function HistoryArrows() {
  const [available, setAvailable] = useState({ back: false, forward: false });
  useLayoutEffect(() => {
    const update = (event: Event) => setAvailable((event as CustomEvent<typeof available>).detail);
    window.addEventListener("conversation-history", update);
    window.dispatchEvent(new Event("conversation-history-request"));
    return () => window.removeEventListener("conversation-history", update);
  }, []);
  const { chords } = useInterfaceLayout();
  return <>
    <button type="button" data-history-back="" aria-keyshortcuts={claudeControlAriaKeys("history-back", chords)} disabled={!available.back} title={t("browser.nav.back")} aria-label={t("browser.nav.back")} className={BAR_BUTTON}
      onClick={() => window.dispatchEvent(new Event("conversation-back"))}><ChevronLeft size={19} strokeWidth={1.6} aria-hidden="true" /></button>
    <button type="button" data-history-forward="" aria-keyshortcuts={claudeControlAriaKeys("history-forward", chords)} disabled={!available.forward} title={t("browser.nav.forward")} aria-label={t("browser.nav.forward")} className={BAR_BUTTON}
      onClick={() => window.dispatchEvent(new Event("conversation-forward"))}><ChevronRight size={19} strokeWidth={1.6} aria-hidden="true" /></button>
  </>;
}

const MODES = [
  { id: "chat", label: () => t("shortcuts.group.chat"), icon: MessagesSquare, action: { type: "showChat" } },
  { id: "code", label: () => t("code.title"), icon: Code2, action: { type: "showCode" } },
] as const;

export function PlacesTitleBar({ onCollapse, onNavigate }: { onNavigate?: () => void; onCollapse: (() => void) | null }) {
  const { capabilities, sidebarInStrip } = useDesktopCapabilities();
  const dispatch = useStoreDispatch();
  const code = useStoreSelector((state) => state.activeView === "code");
  return (
    <div data-sidebar-head data-places-titlebar="" className="window-drag flex h-[46px] shrink-0 items-center gap-0.5 pl-3 pr-2.5">
      {/* room for the window's own buttons, and for the one the Mac strip draws beside them */}
      {capabilities.windowChrome === "mac-inset" && <span aria-hidden="true" className={cn("shrink-0", !sidebarInStrip ? "w-[68px]" : "w-[98px]")} />}
      {onCollapse && (
        <button type="button" data-places-collapse="" aria-expanded aria-keyshortcuts={ariaKeyShortcuts("toggle-sidebar")} onClick={onCollapse} aria-label={t("sidebar.collapse")} title={t("sidebar.collapse")} className={BAR_BUTTON}>
          <PanelLeft size={18} strokeWidth={1.6} aria-hidden="true" />
        </button>
      )}
      <HistoryArrows />
      <span role="group" aria-label={t("sidebar.places.view")} data-places-modes="" className="window-no-drag ml-auto flex h-7 items-center rounded-lg bg-sidebar-hover">
        {MODES.map(({ id, label, icon: Icon, action }) => {
          const on = (id === "code") === code;
          return <button key={id} type="button" data-places-mode={id} aria-pressed={on} aria-label={label()} title={label()} onClick={() => { onNavigate?.(); dispatch(action); }}
            className={cn("ui-press flex h-7 w-[35px] items-center justify-center rounded-lg text-sidebar-ink outline-none focus-visible:ring-2 focus-visible:ring-focus", on ? "bg-sidebar-selected" : "hover:bg-sidebar-hover")}>
            <Icon size={16} strokeWidth={1.6} aria-hidden="true" />
          </button>;
        })}
      </span>
    </div>
  );
}

/** The places, then More. `rail`: the icons alone. */
export function PlacesNav({ rail, startNew, onNavigate }: { rail: boolean; startNew: () => void; onNavigate?: () => void }) {
  const handlers = usePlaceHandlers(startNew);
  const activeView = useStoreSelector((state) => state.activeView);
  const ownProfile = useStoreSelector(ownProfileShown);
  const threads = useShowThreads();
  // an open conversation nothing was written in is New's own page
  const fresh = useStoreSelector((state) => state.activeView === "chat" && state.bots.some((bot) => bot.id === state.selectedId && bot.messages.length === 0 && !bot.busy && (threads || state.freshTopic[bot.id]?.threadId === bot.threadId)));
  const failed = useStoreSelector((state) => state.routineRuns.some((run) => isRoutineProblemRun(run) && !run.seenAt));
  const projects = useProjectsOn();
  const layout = useUiLayout();
  const customize = useUiCustomize();
  const { places: zone, sidebar } = (customize.active ? customize.draft : layout).zones;
  // Projects hidden from the sidebar in another layout stays hidden here
  const context = { ...PLACE_CONTEXT, projects: projects && !sidebar.hidden.includes("projects") };
  const { list, more } = layOutPlaces("places", zone, context);
  const creation = useCreation(undefined, onNavigate);
  const view = { activeView, ownProfile };
  const open = (place: Place) => () => { onNavigate?.(); openPlace(place, handlers, context); };
  const lit = (place: Place) => place.id === "new" ? fresh : place.active?.(view) ?? false;
  const rows: SidebarPlace[] = list.map((place) => ({
    key: place.id, label: t(place.label), icon: place.icon, active: lit(place),
    ...(place.id === "routines" && failed ? { attention: true } : {}),
    onSelect: open(place),
  }));
  const ids = orderedOf(zone, [...rows.map(row => row.key), "more"]);
  const at = ids.indexOf("more");
  const movable = movablePlace(ids);
  const items: SidebarMenuItem[] = [
    ...more.map((place) => ({ ...placeMenuItem(place, { active: lit(place), onSelect: open(place) }), attention: place.id === "routines" && failed })),
    { key: "edit-sidebar", label: t("sidebar.places.edit"), separatorBefore: true, onSelect: () => customize.begin({ zoneId: "places", id: null }) },
  ];
  const destinations = (places: SidebarPlace[]) =>
    <SidebarPlaces iconOnly={rail} divider={false} places={places} wrap={(place, row) => movable(place, rail ? row
      : place.key === "library" ? <div className="group/library relative">
        {row}
        <OrganizeMenu create={creation.choices} />
        {customize.active && <CreationRows choices={creation.choices} ids={creation.ids} />}
      </div>
      : place.key === "search" ? <div className="group/search relative">{row}
        <span aria-hidden="true" data-places-chord="" className="pointer-events-none absolute inset-y-0 right-3 flex items-center"><ShortcutHint id="command-palette" /></span>
      </div> : row)} />;
  return <nav aria-label={t("sidebar.places.destinations")} data-places-list="places" className="flex w-full flex-col gap-0.5">
    {destinations(at < 0 ? rows : rows.slice(0, at))}
    {at >= 0 && <UiMovable zoneId="places" id="more" label={t("chat.more")} list={ids}>
      <SidebarPopoverMenu openOnHover={!customize.active} restoreOnSelect ariaLabel={t("chat.more")} placement="beside" items={items}
        renderTrigger={({ open: shown, attention }) => <span data-places-more="" className={cn(placeRowClass(false, rail), shown && "bg-sidebar-hover")}>
          <Ellipsis size={18} strokeWidth={1.6} aria-hidden="true" className="shrink-0" />
          {!rail && <span className="min-w-0 flex-1 truncate">{t("chat.more")}</span>}
          {attention && <span data-routine-failure="" className="absolute right-2 top-2 size-2 rounded-full bg-danger" />}
        </span>} />
    </UiMovable>}
    {at >= 0 && destinations(rows.slice(at))}
    {creation.dialog}
  </nav>;
}
