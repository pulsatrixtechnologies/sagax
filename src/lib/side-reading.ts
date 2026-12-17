// M-20261216-012, lots L1b and L1d: what the bot panel reads with the
// side-panel switch on, a page (place "side") or a claude.ai artifact, kept
// apart from the reader itself (bot-settings/PanelPageReader.tsx) so the
// conversation, which hosts it, does not load the reader.
import { useEffect, useRef } from "react";

import type { Action } from "@/state/store";
import { hasBotPanel, registerSideHost, useOpenPage, useSideArtifact, type OpenPage, type SideArtifact } from "./open-page";

/** The panel's least width while it reads: a page needs room, the
 * conversation keeps the rest. A wider panel the person chose stays. */
export const SIDE_READING_WIDTH_CLASS = "lg:min-w-[min(560px,45vw)]";

/** What this bot's panel reads now, if anything. Pure. */
export function sideReading(page: OpenPage | null, artifact: SideArtifact | null, botId: string): { page: OpenPage } | { artifact: SideArtifact } | null {
  if (page?.place === "side" && page.botId === botId) return { page };
  if (artifact?.botId === botId) return { artifact };
  return null;
}

/** The bot's panel is reading (it widens). */
export function useSideReading(botId: string): boolean {
  return sideReading(useOpenPage(), useSideArtifact(), botId) !== null;
}

/** The bot's main conversation: its panel can show a reading, and a reading
 * opened while the panel is closed (a chat card's Open) opens the panel. */
export function useSideReaderHost(botId: string, enabled: boolean, dispatch: (action: Action) => void): void {
  useEffect(() => (enabled ? registerSideHost(botId) : undefined), [botId, enabled]);
  const page = useOpenPage();
  const artifact = useSideArtifact();
  const reading = sideReading(page, artifact, botId);
  const opening = reading ? ("page" in reading ? reading.page.openingId : reading.artifact.openingId) : undefined;
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;
  useEffect(() => {
    if (!enabled || opening === undefined || hasBotPanel(botId)) return;
    dispatchRef.current({ type: "toggleSettings", open: true, botId });
  }, [botId, enabled, opening]);
}

