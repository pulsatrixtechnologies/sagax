import { FocusRail } from "./FocusPins";
import { useFocusPins } from "@/lib/focus-pins";
// The app shell's sidebar, by window width (2026-11-01, like Grok Bot's
// window, which collapses its sidebar to icons at 700 px; #5985 keeps the
// rail down to 480):
//   - below SIDEBAR_DRAWER_BELOW (~420px): a drawer over the chat, opened
//     by the menu button in the top-left corner, closed by its scrim, by
//     Escape or by picking a conversation (CSS: `max-drawer:` / `drawer:`);
//   - from there to SIDEBAR_AUTO_RAIL_BELOW: the icons rail, in the flow;
//   - above that: the person's own density (full, compact or the rail).
// The rail between them is the window's: it never changes the saved density
// (src/lib/sidebar-preferences.ts, `effectiveSidebarDensity`).
import { useLayoutEffect, useEffect, useRef } from "react";
import { Menu, PanelLeft } from "lucide-react";
import { cn } from "@/lib/cn";
import { CIRCLE_BUTTON, CIRCLE_ICON } from "@/lib/circle-button";
import { t } from "@/lib/i18n";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { ariaKeyShortcuts } from "@/lib/keyboard-shortcuts";
import { viewerActorId } from "@/lib/viewer";
import { useDesktopCapabilities } from "./DesktopCapabilities";
import { toggleSidebarCollapsed, useSidebarDensity, useSidebarViewport } from "@/lib/sidebar-preferences";
import { useStoreSelector } from "@/state/store-selector";
import { IconRail } from "./IconRail";
import { useRailLayout } from "./DotsList";
import { UiMovable, useUiCustomize } from "./ui-customize";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import { PlacesOrganizer } from "./PlacesOrganizer";
import { SidebarInboxBell } from "./SidebarInboxBell";
import { Sidebar } from "./Sidebar";

export function AppSidebar({ drawerOpen, onDrawerOpenChange, composeOpen, onCompose }: {
  drawerOpen: boolean;
  onDrawerOpenChange: (open: boolean) => void;
  composeOpen: boolean;
  onCompose: () => void;
}) {
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const viewport = useSidebarViewport();
  // the Dots layout (lot D5a): the icon rail, its list beside it on a wide
  // window unless the person folded it; a phone keeps today's drawer
  const layout = useInterfaceLayout();
  const savedDensity = useSidebarDensity();
  const places = layout.left === "places";
  const viewer = useStoreSelector((state) => viewerActorId(state.config));
  const rail = useRailLayout() && viewport !== "phone";
  const listShown = !rail || (viewport === "wide" && savedDensity !== "icons");
  // A drawer left open while the window widens past a phone would keep its
  // scrim's state (and the native views it hides) with nothing to close.
  useEffect(() => {
    if (viewport !== "phone" && drawerOpen) onDrawerOpenChange(false);
  }, [viewport, drawerOpen, onDrawerOpenChange]);
  // #3047 (QA 2026-11-08): Settings opened from the drawer's profile menu is a
  // full modal; the drawer (and its title-bar row) must not stay lit behind it.
  const settingsOpen = useStoreSelector((state) => state.appSettingsOpen);
  useEffect(() => {
    if (settingsOpen && drawerOpen) onDrawerOpenChange(false);
  }, [settingsOpen, drawerOpen, onDrawerOpenChange]);
  const { sidebarInStrip } = useDesktopCapabilities();
  const folded = places && viewport === "wide" && savedDensity === "icons";
  const wasFolded = useRef(folded);
  useLayoutEffect(() => {
    if (!sidebarInStrip && places && viewport === "wide" && folded !== wasFolded.current) {
      document.querySelector<HTMLElement>(folded ? "[data-places-expand]" : "[data-places-collapse]")?.focus();
    }
    wasFolded.current = folded;
  }, [folded, places, viewport, sidebarInStrip]);
  const focus = useFocusPins();
  const chat = useStoreSelector(s => s.activeView === "chat" && !!s.selectedId);
  const customize = useUiCustomize();
  const focused = focus && chat && !customize.active;
  // Keep the sections window available from the library even when folded.
  if (folded) return <>
    {focused && <FocusRail />}
    <PlacesOrganizer key={viewer} viewer={viewer}>{!focused && <ExpandPlaces />}</PlacesOrganizer>
  </>;
  const sidebar = (
    <>
      <button
        type="button"
        ref={menuButtonRef}
        data-drawer-button=""
        aria-label={t("app.openBotList")}
        aria-expanded={drawerOpen}
        onClick={() => onDrawerOpenChange(true)}
        // The round ground of every top control (#10001): on a banner page this
        // button sits over the banner's colour, and a bare stroke takes whatever
        // contrast the banner gives; the disc keeps the glyph at its own contrast.
        // top-2.5 is the phone headers' centre line (y=28). The focus ring is
        // two colours, the glyph's inside the disc's fill: a banner can match
        // one of them, never both. The app's own accent outline would paint over
        // the outer colour, so it is transparent here (still drawn in forced colours).
        className={cn(CIRCLE_BUTTON, "absolute left-3 top-2.5 z-30 drawer:hidden focus-visible:outline-transparent! focus-visible:ring-2 focus-visible:ring-circle focus-visible:ring-offset-2 focus-visible:ring-offset-circle-glyph")}
      >
        <Menu {...CIRCLE_ICON} aria-hidden="true" />
      </button>
      {drawerOpen && (
        <div
          aria-hidden
          data-drawer-scrim=""
          onMouseDown={(e) => e.target === e.currentTarget && onDrawerOpenChange(false)}
          className="absolute inset-0 z-30 bg-black/50 drawer:hidden"
        />
      )}
      {rail && <IconRail onCompose={onCompose} listShown={listShown} />}
      {listShown && <Sidebar
        open={drawerOpen}
        composeOpen={composeOpen}
        // the picker opens in the conversation's column: the phone drawer gets out of its way (#10220)
        onCompose={() => {
          if (drawerOpen) onDrawerOpenChange(false);
          onCompose();
        }}
        onClose={() => {
          onDrawerOpenChange(false);
          menuButtonRef.current?.focus();
        }}
      />}
    </>
  );
  return <>
    {focused && <FocusRail />}
    <div className={focused ? "hidden" : "contents"} data-focus-sidebar="">{sidebar}</div>
  </>;
}

// Keep the header clear for the toggle, including the inset window controls.
function ExpandPlaces() {
  const { capabilities, sidebarInStrip } = useDesktopCapabilities();
  const inset = capabilities.windowChrome === "mac-inset";
  const customize = useUiCustomize();
  const saved = useUiLayout();
  const zone = (customize.active ? customize.draft : saved).zones.sidebar;
  // Only the places layout folds to these two anchors. Keep expansion reachable.
  const order = orderedOf({ ...zone, hidden: zone.hidden.filter(id => id !== "collapse") }, ["collapse", "placesInbox"]);
  const inboxFirst = order[0] === "placesInbox";
  // The Mac window draws its own sidebar button at this corner, after the
  // bell in the DOM: the top bell starts past it, Customize handles included.
  // (A hidden button sorts first again, which puts the bell back below.)
  const topSpot = sidebarInStrip ? (customize.active ? "top-3 left-38" : "top-3 left-29") : inset ? "top-3 left-20" : "top-3 left-3";
  // Which floating control sits over the header's left end, and how far it
  // reaches. The shell wraps the content frame, so the selector starts at any
  // later sibling of the control. Customize widens the movable bell. With the
  // bell below, the window stylesheet already clears the Mac button.
  const bellClearance = !inboxFirst ? ""
    : sidebarInStrip ? customize.active ? "[&~*_.app-content-frame_.content-topbar]:pl-58!" : "[&~*_.app-content-frame_.content-topbar]:pl-40!"
    : inset ? customize.active ? "[&~*_.app-content-frame_.content-topbar]:pl-40!" : "[&~*_.app-content-frame_.content-topbar]:pl-32!"
    : customize.active ? "[&~*_.app-content-frame_.content-topbar]:pl-24!" : "[&~*_.app-content-frame_.content-topbar]:pl-14!";
  return <>
    {!sidebarInStrip && (
      <button type="button" data-places-expand="" aria-expanded={false} aria-keyshortcuts={ariaKeyShortcuts("toggle-sidebar")} aria-label={t("sidebar.expand")} title={t("sidebar.expand")}
        onClick={() => toggleSidebarCollapsed()}
        className={cn("focus-visible:ring-2 focus-visible:ring-focus window-no-drag absolute z-30 rounded-md p-1.5 text-ink-secondary hover:bg-raised hover:text-ink",
          inboxFirst ? "bottom-4 left-3" : inset ? "top-3 left-20 [&~*_.app-content-frame_.content-topbar]:pl-32!" : "top-3 left-3 [&~*_.app-content-frame_.content-topbar]:pl-12!")}>
        <PanelLeft size={17} aria-hidden="true" />
      </button>
    )}
    {order.includes("placesInbox") && (
      <div className={cn("absolute z-30", inboxFirst ? topSpot : "bottom-4 left-3",
        bellClearance)}>
        <UiMovable zoneId="sidebar" id="placesInbox" list={order} label={t("sidebar.account.inbox")}>
          <SidebarInboxBell />
        </UiMovable>
      </div>
    )}
  </>;
}
