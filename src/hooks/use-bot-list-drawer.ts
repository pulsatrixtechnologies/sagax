import { useCallback, useEffect, useRef, useState, type SyntheticEvent } from "react";

interface DrawerPlace {
  selectedId: string;
  botThread?: string;
  groupThread?: string;
  view: string;
  pluginsOpen: boolean;
  settingsOpen: boolean;
}

/** The phone drawer closes on navigation. A background conversation update can happen while it is open. */
export function useBotListDrawer({ selectedId, botThread, groupThread, view, pluginsOpen, settingsOpen }: DrawerPlace) {
  const [drawerOpen, setOpen] = useState(false);
  const acted = useRef(false);
  const setDrawerOpen = useCallback((open: boolean) => {
    acted.current = false;
    if (open) {
      const field = document.activeElement;
      if (field instanceof HTMLElement && (field.isContentEditable || field.matches("input, textarea, select"))) field.blur();
    }
    setOpen(open);
  }, []);
  const noteDrawerAction = useCallback((event: SyntheticEvent) => {
    if (event.target instanceof Element && event.target.closest("[data-sidebar-section-header], [data-sidebar-folder-label]")) return;
    acted.current = true;
  }, []);

  useEffect(() => {
    setDrawerOpen(false);
  }, [view, pluginsOpen, settingsOpen, setDrawerOpen]);
  useEffect(() => {
    if (acted.current) setDrawerOpen(false);
  }, [selectedId, botThread, groupThread, setDrawerOpen]);

  return { drawerOpen, setDrawerOpen, noteDrawerAction };
}
