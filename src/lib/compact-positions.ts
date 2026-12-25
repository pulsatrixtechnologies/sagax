import { approvalLine } from "./approval-appearance";
import { localChoice } from "./local-choice";
import { routineStatistics, routineSwitches } from "./routine-appearance";
import { searchDates, searchFilters, searchTiles } from "./search-appearance";

export const pieces = { searchFilters, searchTiles, searchDates, routineSwitches, routineStatistics, approvalLine };
export type Piece = keyof typeof pieces;
export type Position = "start" | "end" | "hidden";
export type PositionDraft = Partial<Record<Piece, Position>>;
export const pieceIds = Object.keys(pieces) as Piece[];

export function defaultPosition(id: Piece) {
  return id === "searchDates" ? "end" : "start";
}

function positionChoice(id: Piece) {
  return localChoice(`sagax.${id}.position.v1`, ["start", "end"] as const, defaultPosition(id));
}

export const positions = {
  searchFilters: positionChoice("searchFilters"),
  searchTiles: positionChoice("searchTiles"),
  searchDates: positionChoice("searchDates"),
  routineSwitches: positionChoice("routineSwitches"),
  routineStatistics: positionChoice("routineStatistics"),
  approvalLine: positionChoice("approvalLine"),
};

export function savePositions(draft: PositionDraft) {
  for (const id of pieceIds) {
    const value = draft[id];
    if (!value) continue;
    if (value !== "hidden") positions[id].set(value);
    pieces[id].set(value === "hidden" ? "off" : "on");
  }
}

export function defaultPositions(): PositionDraft {
  return Object.fromEntries(pieceIds.map(id => [id, defaultPosition(id)]));
}
