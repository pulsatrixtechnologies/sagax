// Keeps the bot panel mounted while it leaves, in the layout that slides it
// (src/lib/docked-panel-slide.ts). Every other layout, and a panel that gives
// its place to another one, closes at once.
import { useEffect, useMemo, useRef, type ReactNode } from "react";

import { useMenuMotion } from "@/components/MenuMotion";
import { PANEL_SLIDE_MS, PanelSlideContext } from "@/lib/docked-panel-slide";
import { useInterfaceLayout } from "@/lib/interface-layout";

export function BotPanelHost({ botId, taken, children }: {
  /** The bot whose panel is open, or null. */
  botId: string | null;
  /** Another panel stands at the same place. */
  taken: boolean;
  children: (botId: string) => ReactNode;
}) {
  const open = botId !== null;
  // the panel this one replaces left in the same render: no slide either
  const wasTaken = useRef(taken);
  useEffect(() => { wasTaken.current = taken; });
  const slides = useInterfaceLayout().id === "grok" && !taken && !wasTaken.current;
  const motion = useMenuMotion(open, slides ? PANEL_SLIDE_MS : 0, 0);
  // the bot whose panel leaves, whoever is selected meanwhile
  const held = useRef(botId);
  if (open) held.current = botId;
  const leaving = !open && slides && motion.closing;
  const slide = useMemo(() => ({ slides, leaving }), [slides, leaving]);
  if (held.current === null || !(open || leaving)) return null;
  return <PanelSlideContext value={slide}>{children(held.current)}</PanelSlideContext>;
}
