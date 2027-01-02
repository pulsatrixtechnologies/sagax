import { DOCK_QUESTIONS_KEY } from "../../shared/user-preferences";
import { approvalLine, bannerDeny, canDenyFromBanner } from "./approval-appearance";
import { followUpSuggestions } from "./follow-up-preference";
import { jumpLatest } from "./jump-appearance";
import { localChoice } from "./local-choice";
import { calendarCheckBacks, calendarWaits, routineCalendarView, routineStatistics, routineSwitches, triggerFolders } from "./routine-appearance";
import { searchDates, searchFilters, searchTiles } from "./search-appearance";
import { tooltips } from "./tooltip-preference";

export const dockQuestions = localChoice(DOCK_QUESTIONS_KEY, ["on", "off"] as const, "off");
export const pieces = { searchFilters, searchTiles, searchDates, routineSwitches, routineStatistics, routineCalendarView, calendarWaits, calendarCheckBacks, approvalLine, bannerDeny, jumpLatest, followUpSuggestions, dockQuestions, triggerFolders, tooltips };
export type Piece = keyof typeof pieces;
export type Position = "start" | "center" | "end" | "hidden";
export type PositionDraft = Partial<Record<Piece, Position>>;
export const pieceIds = Object.keys(pieces) as Piece[];
// The dock and scheduled entries can only be switched on or off.
export function visibilityOnly(id: Piece) {
  return id === "tooltips" || id === "bannerDeny" || id === "dockQuestions" || id === "routineCalendarView" || id === "calendarWaits" || id === "calendarCheckBacks";
}
/** The pieces Customize lists and resets here. One this window cannot act on is left out, its stored choice untouched. */
export function layoutPieces(split: boolean): readonly Piece[] {
  const ids: readonly Piece[] = split ? pieceIds : ["followUpSuggestions", "routineCalendarView", "calendarWaits", "calendarCheckBacks", "dockQuestions", "bannerDeny", "triggerFolders", "tooltips", "jumpLatest"];
  return canDenyFromBanner() ? ids : ids.filter(id => id !== "bannerDeny");
}

export function defaultPosition(id: Piece) {
  return id === "searchDates" ? "end" : id === "jumpLatest" ? "center" : "start";
}

function positionChoice(id: Piece) {
  const places = id === "jumpLatest" ? ["start", "center", "end"] as const : ["start", "end"] as const;
  return localChoice<Exclude<Position, "hidden">>(`sagax.${id}.position.v1`, places, defaultPosition(id));
}

export const positions = {
  tooltips: positionChoice("tooltips"),
  searchFilters: positionChoice("searchFilters"),
  searchTiles: positionChoice("searchTiles"),
  searchDates: positionChoice("searchDates"),
  triggerFolders: positionChoice("triggerFolders"),
  routineSwitches: positionChoice("routineSwitches"),
  routineStatistics: positionChoice("routineStatistics"),
  routineCalendarView: positionChoice("routineCalendarView"),
  calendarWaits: positionChoice("calendarWaits"),
  calendarCheckBacks: positionChoice("calendarCheckBacks"),
  bannerDeny: positionChoice("bannerDeny"),
  approvalLine: positionChoice("approvalLine"),
  dockQuestions: positionChoice("dockQuestions"),
  jumpLatest: positionChoice("jumpLatest"),
  followUpSuggestions: positionChoice("followUpSuggestions"),
};

export function savePositions(draft: PositionDraft) {
  for (const id of pieceIds) {
    const value = draft[id];
    if (!value) continue;
    if (value !== "hidden" && !visibilityOnly(id)) positions[id].set(value);
    pieces[id].set(value === "hidden" ? "off" : "on");
  }
}

export function defaultPositions(ids: readonly Piece[] = pieceIds): PositionDraft {
  return Object.fromEntries(ids.map(id => [id, id === "routineCalendarView" ? "hidden" : defaultPosition(id)]));
}
