// The Dots layout's icon rail (interface presets, lot D5a of M-20261217-036,
// #8343), as the rail of Dots in ChatGPT: the window bar (the window's
// lights, then the button that folds the list into the rail and brings it
// back), Home (the conversations), the places the registry gives the rail
// layout that the list does not head (src/lib/places.ts), the Inbox, More
// (every other place), Connect apps after a hairline, the person at the foot.
// Each is the piece the sidebar already has, at its bare rail look; nothing
// here is a second copy of a place. The list beside it is the sidebar's own
// (Sidebar, DotsList.tsx).
import { Ellipsis, House, PanelLeft } from "lucide-react";
import { t } from "@/lib/i18n";
import { openPlace, type Place, type PlaceView } from "@/lib/places";
import { toggleSidebarCollapsed, useSidebarViewport } from "@/lib/sidebar-preferences";
import { ownProfileShown } from "@/state/store/reduce-profile";
import { shallowEqual, useStoreDispatch, useStoreSelector } from "@/state/store-selector";
import { useDesktopCapabilities } from "./DesktopCapabilities";
import { LIST_HEAD_PLACES, useRailPlaces } from "./DotsList";
import { PLACE_CONTEXT, placeMenuItem, usePlaceHandlers } from "./PlacesList";
import { archivedAccountPlaces } from "./Sidebar.tsx-parts/useSidebarRoster";
import { FootConnectApps, SidebarFootExtras, useConnectedApps } from "./SidebarFoot";
import { FootRoundButton } from "./SidebarFootButton";
import { SidebarInboxBell } from "./SidebarInboxBell";
import { SidebarPlaces, placeRowClass, type SidebarPlace } from "./SidebarPlaces";
import { SidebarPopoverMenu } from "./SidebarPopoverMenu";
import { SidebarProfileMenu } from "./SidebarProfileMenu";
import { SidebarRoutinesBadge } from "./SidebarRoutinesBadge";
import { SidebarUpdatePill } from "./SidebarUpdatePill";

/** The rail is this wide; the window's lights fit in it. */
const ICON_RAIL_WIDTH = 68;

export function IconRail({ onCompose, listShown }: { onCompose: () => void; listShown: boolean }) {
  const dispatch = useStoreDispatch();
  const handlers = usePlaceHandlers(onCompose);
  const viewport = useSidebarViewport();
  const browser = useDesktopCapabilities().capabilities.host.label === "Browser";
  const view = useStoreSelector((state): PlaceView => ({ activeView: state.activeView, ownProfile: ownProfileShown(state) }), shallowEqual);
  const unread = useStoreSelector((state) => state.bots.some((bot) => !bot.hidden && bot.unread) || state.groups.some((group) => group.unread));
  const archived = useStoreSelector((state) => state.bots.filter((bot) => bot.hidden), shallowEqual);
  const apps = useConnectedApps();
  const { list, more } = useRailPlaces();
  const open = (place: Place) => () => openPlace(place, handlers, PLACE_CONTEXT);
  const capabilities = list.find((place) => place.id === "capabilities");
  const home: SidebarPlace = {
    key: "home", label: t("palette.group.conversations"), icon: House, active: listShown && view.activeView === "chat",
    onSelect: () => { dispatch({ type: "showChat" }); if (!listShown && viewport === "wide") toggleSidebarCollapsed(); },
  };
  const rows = [home, ...list.filter((place) => !LIST_HEAD_PLACES.includes(place.id) && place !== capabilities).map((place): SidebarPlace => ({
    key: place.id, label: t(place.label), icon: place.icon, active: place.active?.(view) ?? false, onSelect: open(place),
  }))];
  return (
    <div data-icon-rail="" style={{ width: ICON_RAIL_WIDTH }}
      className={`relative flex h-full shrink-0 flex-col items-center bg-sidebar px-3 pb-3 pt-(--app-topbar-height) ${listShown ? "" : "border-r border-sidebar-pane-edge"}`}>
      {/* the window bar: the lights (the browser's stand-ins), then the list's toggle beside them */}
      <div className="window-drag absolute left-0 top-0 z-30 flex h-(--app-topbar-height) items-center">
        <span aria-hidden="true" className="flex shrink-0 items-center gap-2 pl-4" style={{ width: ICON_RAIL_WIDTH }}>
          {browser && ["bg-[#ff5f57]", "bg-[#febc2e]", "bg-[#28c840]"].map((tone) => <span key={tone} className={`size-3 rounded-full ${tone}`} />)}
        </span>
        {viewport === "wide" && (
          <span className="window-no-drag">
            <FootRoundButton bare data-icon-rail-toggle="" aria-expanded={listShown} aria-label={t(listShown ? "sidebar.collapse" : "sidebar.expand")} title={t(listShown ? "sidebar.collapse" : "sidebar.expand")} onClick={() => toggleSidebarCollapsed()}>
              <PanelLeft size={18} strokeWidth={1.75} aria-hidden="true" />
            </FootRoundButton>
          </span>
        )}
      </div>
      <nav aria-label={t("ui.customize.zone.places")} className="flex w-full flex-col items-center gap-1.5">
        <SidebarPlaces places={rows} iconOnly divider={false}
          wrap={(place, row) => place.key === "home" && unread ? <span className="relative block w-full">{row}<span data-icon-rail-unread="" aria-hidden="true" className="pointer-events-none absolute right-1 top-1 size-2 rounded-full bg-unread" /></span> : row} />
        <SidebarInboxBell bare />
        {more.length > 0 && (
          <SidebarPopoverMenu ariaLabel={t("chat.more")} placement="below-start"
            items={more.map((place) => placeMenuItem(place, { active: place.active?.(view) ?? false, onSelect: open(place) }))}
            renderTrigger={({ open: shown }) => <span data-icon-rail-more="" className={placeRowClass(shown, true)}><Ellipsis size={20} strokeWidth={1.75} aria-hidden="true" /></span>} />
        )}
        {capabilities && <>
          <span aria-hidden="true" className="my-1 h-px w-7 bg-sidebar-hairline" />
          <FootConnectApps apps={apps} onOpen={open(capabilities)} bare />
        </>}
      </nav>
      <div className="mt-auto flex flex-col items-center gap-1.5">
        {/* the notices ride in the list's foot while it shows */}
        {!listShown && <SidebarFootExtras density="icons" />}
        <SidebarUpdatePill layout="compact" />
        <SidebarRoutinesBadge noticesInStack />
        <SidebarProfileMenu avatarOnly noticesInStack places={archivedAccountPlaces(archived, window.ogb?.remoteClient?.active === true, () => dispatch({ type: "showArchivedBots" }))} />
      </div>
    </div>
  );
}
