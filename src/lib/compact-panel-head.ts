// A docked panel's compact head (the bot panel's, #4151; a person's, M-20261207-002): once the body scrolls the
// in-flow tabs up to the top bar, the tabs move into the bar. The panel puts `bodyRef` and `onBodyScroll` on its
// scrolling body and `tabsRef` on the in-flow tabs' row. `covered` says the head's name has scrolled up to the
// bar's buttons (#10218).
import { useCallback, useRef, useState } from "react";

/** The top bar's height: its buttons sit over the body's first pixels. */
const TOPBAR_PX = 56;

export function useCompactPanelHead() {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const [compact, setCompact] = useState(false);
  const [covered, setCovered] = useState(false);
  const onBodyScroll = useCallback(() => {
    const body = bodyRef.current;
    const tabs = tabsRef.current;
    if (!body) return;
    const name = body.querySelector<HTMLElement>("[data-bot-name-title]");
    setCovered(body.scrollTop > 0 && name !== null && name.offsetTop - body.scrollTop < TOPBAR_PX);
    if (!tabs) return;
    setCompact(body.scrollTop > 0 && tabs.offsetTop - body.scrollTop <= 0);
  }, []);
  return { bodyRef, tabsRef, compact, covered, onBodyScroll };
}
