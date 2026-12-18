// The rounds row's two free sides (RoundsHeader.tsx, lot D4a of M-20261217-036,
// #8348): under the rounds top the conversation's header portals what its bar
// held here, nothing lost. Its own module, so the header needs no rounds.
import { createContext, useContext } from "react";

type RoundsSlots = { start: HTMLElement | null; end: HTMLElement | null };

/** The rounds row's sides; none outside the frame (other layouts, galleries, tests). */
export const RoundsSlotsContext = createContext<RoundsSlots>({ start: null, end: null });
export const useRoundsSlots = (): RoundsSlots => useContext(RoundsSlotsContext);
