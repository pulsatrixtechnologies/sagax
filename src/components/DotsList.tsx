// The Dots layout's list (interface presets, lot D5a of M-20261217-036,
// #8343), as the list of Dots in ChatGPT: the sidebar's own list of bots, one
// line each (the tight list: mascot, name, unread mark), under this head
// ("Sagax", Search, then New, from the places registry) and over two groups
// folded until opened: the pinned threads and the recents by day (lot D2).
// The rail beside it is IconRail.tsx. Left out: the list's filter and the
// dots' characters; Projects joins with the lot that wires it, as the
// registry says (src/lib/places.ts). A phone has no rail: its drawer draws
// the rail's places above the list (#10220).
import { useState } from "react";
import { APP_NAME } from "@/lib/app-links";
import { t } from "@/lib/i18n";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { layOutPlaces, openPlace } from "@/lib/places";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { House } from "lucide-react";
import { PLACE_CONTEXT, PlacesList, movablePlace, usePlaceHandlers } from "./PlacesList";
import { RecentThreadRow, RecentThreads, useRecentDays } from "./RecentThreads";
import { crossBotPinnedThreads } from "./SidebarBotActivity";
import { FootRoundButton } from "./SidebarFootButton";
import { SidebarPlaces } from "./SidebarPlaces";
import { SidebarSectionHeader } from "./SidebarSectionHeader";
import { useRelativeNow } from "./SidebarThreadRow";
import { UiMovable, useUiCustomize } from "./ui-customize";

/** Whether the layout's left column is the rail (the shared components read it here, one import line of their own). */
export function useRailLayout(): boolean {
  return useInterfaceLayout().left === "rail";
}

/** The places of the rail layout, as the person ordered and hid them in the Customize zone `places`. */
export function useRailPlaces() {
  const customize = useUiCustomize();
  const stored = useUiLayout();
  return layOutPlaces("rail", customize.active ? customize.draft.zones.places : stored.zones.places, PLACE_CONTEXT);
}

/** The list's rows, a dot each: the tight line at the height of the list of Dots. */
export const DOTS_LIST_DRESS = "[&_[data-sidebar-bot-row]]:h-9 [&_[data-sidebar-group-row]]:h-9";

/** The places this head draws; the rail draws the others. */
export const LIST_HEAD_PLACES: readonly string[] = ["new", "search"];

/** The phone drawer's places, which the rail draws on a wider window:
 * Conversations, then the person's places and More. New and Search are the
 * head's buttons there, Connect apps the foot's. */
export function DotsDrawerPlaces({ onCompose, onNavigate }: { onCompose: () => void; onNavigate: () => void }) {
  const dispatch = useStoreDispatch();
  const chat = useStoreSelector((current) => current.activeView === "chat");
  return (
    <div data-dots-drawer-places="" className="mb-2">
      <PlacesList left="rail" onCompose={onCompose} onNavigate={onNavigate} omit={[...LIST_HEAD_PLACES, "capabilities"]}
        lead={{ key: "home", label: t("palette.group.conversations"), icon: House, active: chat, onSelect: () => dispatch({ type: "showChat" }) }} />
    </div>
  );
}

export function DotsListHead({ onCompose }: { onCompose: () => void }) {
  const handlers = usePlaceHandlers(onCompose);
  const { list } = useRailPlaces();
  const search = list.find((place) => place.id === "search");
  const SearchIcon = search?.icon;
  const rows = list.filter((place) => place.id === "new").map((place) => ({ key: place.id, label: t(place.label), icon: place.icon, onSelect: () => openPlace(place, handlers, PLACE_CONTEXT) }));
  return (
    <div data-dots-list-head="" data-sidebar-head-row="" className="px-3">
      {/* the rail's window bar runs over this strip */}
      <div aria-hidden="true" className="h-(--app-topbar-height)" />
      <div className="window-no-drag flex h-10 items-center gap-1 pl-2">
        <span className="min-w-0 flex-1 truncate text-[20px] font-semibold leading-6 text-sidebar-ink">{APP_NAME}</span>
        {search && SearchIcon && (
          <UiMovable zoneId="places" id={search.id} label={t(search.label)} list={[search.id]}>
            <FootRoundButton bare data-dots-list-search="" aria-label={t(search.label)} title={t(search.label)} onClick={() => openPlace(search, handlers, PLACE_CONTEXT)}>
              <SearchIcon size={18} strokeWidth={1.75} aria-hidden="true" />
            </FootRoundButton>
          </UiMovable>
        )}
      </div>
      <div className="window-no-drag mb-1"><SidebarPlaces places={rows} divider={false} wrap={movablePlace(["new"], "flex w-full")} /></div>
    </div>
  );
}

/** The pinned threads and the recents, folded until the person opens them. */
export function DotsListFolds() {
  const bots = useStoreSelector((current) => current.bots);
  const queued = useStoreSelector((current) => current.pendingQueued);
  const selectedId = useStoreSelector((current) => current.selectedId);
  const activeView = useStoreSelector((current) => current.activeView);
  const now = useRelativeNow();
  const [pinnedFolded, setPinnedFolded] = useState(true);
  const [recentsFolded, setRecentsFolded] = useState(true);
  const pinned = crossBotPinnedThreads(bots, [], queued).flatMap((entry) => entry.kind === "bot" ? [entry] : []);
  const recents = useRecentDays().flatMap((day) => day.entries);
  const unread = (entries: typeof recents) => ({ unread: entries.filter((entry) => entry.task.unread).length, waiting: 0, working: 0 });
  return (
    <div data-dots-folds="" className="mt-3 flex flex-col">
      {pinned.length > 0 && <>
        <SidebarSectionHeader tight name={t("sidebar.pinnedThreads.title")} collapsed={pinnedFolded} count={pinned.length} attention={unread(pinned)} onToggle={() => setPinnedFolded((folded) => !folded)} reorderable={false} dragging={false} />
        {!pinnedFolded && (
          <div data-dots-pinned-threads="" className="flex flex-col">
            {pinned.map((entry) => {
              const bot = bots.find((candidate) => candidate.id === entry.botId)!;
              return <RecentThreadRow key={`${entry.botId}:${entry.task.threadId}`} bot={bot} task={entry.task} now={now}
                current={activeView === "chat" && selectedId === bot.id && bot.threadId === entry.task.threadId} />;
            })}
          </div>
        )}
      </>}
      {recents.length > 0 && <>
        <SidebarSectionHeader tight name={t("sidebar.recents.title")} collapsed={recentsFolded} count={recents.length} attention={unread(recents)} onToggle={() => setRecentsFolded((folded) => !folded)} reorderable={false} dragging={false} />
        {!recentsFolded && <RecentThreads />}
      </>}
    </div>
  );
}
