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
import { useEffect, useRef, useState } from "react";
import { Menu } from "lucide-react";
import { t } from "@/lib/i18n";
import { toggleSidebarCollapsed, useSidebarDensity, useSidebarViewport } from "@/lib/sidebar-preferences";
import { useStoreSelector } from "@/state/store-selector";
import { ICON_RAIL_WIDTH, IconRail } from "./IconRail";
import { useRailLayout } from "./DotsList";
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
  // window unless the person folded it, over the conversation on a medium
  // one once the rail opens it (#8354); a phone keeps today's drawer
  const savedDensity = useSidebarDensity();
  const rail = useRailLayout() && viewport !== "phone";
  const [listOpen, setListOpen] = useState(false);
  const listShown = !rail || (viewport === "wide" ? savedDensity !== "icons" : listOpen);
  const listOver = rail && viewport === "medium" && listOpen;
  useEffect(() => { if (viewport !== "medium") setListOpen(false); }, [viewport]);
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
  const sidebar = (
    <Sidebar
      // over the conversation, the list closes as the drawer does: Escape, or a conversation picked
      open={drawerOpen || listOver}
      composeOpen={composeOpen}
      onCompose={onCompose}
      onClose={() => {
        onDrawerOpenChange(false);
        if (listOver) setListOpen(false);
        (listOver ? document.querySelector<HTMLElement>("[data-icon-rail-toggle]") : menuButtonRef.current)?.focus();
      }}
    />
  );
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
      {rail && <IconRail onCompose={onCompose} listShown={listShown} onToggleList={viewport === "wide" ? () => toggleSidebarCollapsed() : () => setListOpen((shown) => !shown)} />}
      {listOver && (
        <div aria-hidden data-rail-list-scrim="" onMouseDown={(e) => e.target === e.currentTarget && setListOpen(false)}
          className="absolute inset-y-0 right-0 z-30 bg-black/50" style={{ left: ICON_RAIL_WIDTH }} />
      )}
      {listShown && (listOver ? <div data-rail-list-over="" className="absolute inset-y-0 z-40 flex shadow-xl" style={{ left: ICON_RAIL_WIDTH }}>{sidebar}</div> : sidebar)}
    </>
  );
}
