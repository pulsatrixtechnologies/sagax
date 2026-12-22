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
// A layout whose left column is `drawer` (src/lib/interface-layout.ts, Claude
// Duet, lot D4a of M-20261217-036, #8348) keeps the phone's drawer at every width:
// its rounds top holds the menu, and the same sidebar slides in over the
// conversation, with its scrim, wherever the window is.
import { useLayoutEffect, useEffect, useRef } from "react";
import { Menu, PanelLeft } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { useDesktopCapabilities } from "./DesktopCapabilities";
import { toggleSidebarCollapsed, useSidebarDensity, useSidebarViewport } from "@/lib/sidebar-preferences";
import { useStoreSelector } from "@/state/store-selector";
import { IconRail } from "./IconRail";
import { useRailLayout } from "./DotsList";
import { UiMovable, useUiCustomize } from "./ui-customize";
import { useUiLayout } from "@/lib/ui-layout/preference";
import { orderedOf } from "@/lib/ui-layout/ordered-of";
import { SidebarInboxBell } from "./SidebarInboxBell";
import { TopicDrawer } from "./TopicDrawer";
import { Sidebar } from "./Sidebar";

export function AppSidebar({ drawerOpen, onDrawerOpenChange, composeOpen, onCompose, onTopicChosen, drawerAtEveryWidth = false }: {
  onTopicChosen?: () => void;
  drawerOpen: boolean;
  onDrawerOpenChange: (open: boolean) => void;
  composeOpen: boolean;
  onCompose: () => void;
  /** The bot list as a drawer at every width (the layout's `drawer` left column). */
  drawerAtEveryWidth?: boolean;
}) {
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const viewport = useSidebarViewport();
  // the Dots layout (lot D5a): the icon rail, its list beside it on a wide
  // window unless the person folded it; a phone keeps today's drawer
  const layout = useInterfaceLayout();
  const topics = layout.left === "drawer";
  const savedDensity = useSidebarDensity();
  const places = layout.left === "places";
  const rail = useRailLayout() && viewport !== "phone";
  const listShown = !rail || (viewport === "wide" && savedDensity !== "icons");
  // A drawer left open while the window widens past a phone would keep its
  // scrim's state (and the native views it hides) with nothing to close.
  useEffect(() => {
    if (viewport !== "phone" && drawerOpen && !drawerAtEveryWidth) onDrawerOpenChange(false);
  }, [viewport, drawerOpen, onDrawerOpenChange, drawerAtEveryWidth]);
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
  if (folded) return <ExpandPlaces />;
  if (drawerAtEveryWidth) {
    const close = () => {
      onDrawerOpenChange(false);
      document.querySelector<HTMLButtonElement>("[data-rounds-menu]")?.focus();
    };
    // the phone's drawer, scrim and sidebar, without the 420px boundary; the
    // rounds top's menu opens it and gets the focus back
    return (
      <>
        {drawerOpen && (
          <div aria-hidden data-drawer-scrim="" onPointerDown={topics ? e => e.preventDefault() : undefined} onMouseDown={(e) => e.target === e.currentTarget && onDrawerOpenChange(false)} className={cn("absolute inset-0 z-30", topics ? "bg-ink/30" : "bg-black/50")} />
        )}
        <div data-drawer-every-width="" inert={!drawerOpen} className={cn("absolute inset-y-0 left-0 z-40 flex transition-transform duration-ui", topics && "w-[84%]", drawerOpen ? "translate-x-0" : "-translate-x-full")}>
          {topics ? <TopicDrawer visible={drawerOpen} onChoose={onTopicChosen} close={close} /> : <Sidebar open={drawerOpen} composeOpen={composeOpen} onCompose={onCompose} onClose={close} />}
        </div>
      </>
    );
  }
  return (
    <>
      <button
        type="button"
        ref={menuButtonRef}
        data-drawer-button=""
        aria-label={t("app.openBotList")}
        aria-expanded={drawerOpen}
        onClick={() => onDrawerOpenChange(true)}
        className="absolute left-3 top-3 z-30 rounded-md p-1.5 text-ink-secondary hover:bg-raised hover:text-ink drawer:hidden"
      >
        <Menu size={18} />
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
        onCompose={onCompose}
        onClose={() => {
          onDrawerOpenChange(false);
          menuButtonRef.current?.focus();
        }}
      />}
    </>
  );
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
      <button type="button" data-places-expand="" aria-expanded={false} aria-label={t("sidebar.expand")} title={t("sidebar.expand")}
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
