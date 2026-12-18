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
import { useEffect, useRef } from "react";
import { Menu } from "lucide-react";
import { t } from "@/lib/i18n";
import { useInterfaceLayout } from "@/lib/interface-layout";
import { useSidebarDensity, useSidebarViewport } from "@/lib/sidebar-preferences";
import { useStoreSelector } from "@/state/store-selector";
import { IconRail } from "./IconRail";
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
  const savedDensity = useSidebarDensity();
  const rail = useInterfaceLayout().left === "rail" && viewport !== "phone";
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
