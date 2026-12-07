// A docked panel's compact head (the bot panel's, #4151; a person's, M-20261207-002): once the body scrolls the
// in-flow tabs up to the top bar, the tabs move into the bar. The panel puts `bodyRef` and `onBodyScroll` on its
// scrolling body and `tabsRef` on the in-flow tabs' row.
import { useCallback, useRef, useState } from "react";

export function useCompactPanelHead() {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const [compact, setCompact] = useState(false);
  const onBodyScroll = useCallback(() => {
    const body = bodyRef.current;
    const tabs = tabsRef.current;
    if (!body || !tabs) return;
    setCompact(body.scrollTop > 0 && tabs.offsetTop - body.scrollTop <= 0);
  }, []);
  return { bodyRef, tabsRef, compact, onBodyScroll };
}
