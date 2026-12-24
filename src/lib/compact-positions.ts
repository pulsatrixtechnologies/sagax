import { approvalLine } from "./approval-appearance";
import { jumpLatest } from "./jump-appearance";
import { localChoice } from "./local-choice";
import { routineStatistics, routineSwitches } from "./routine-appearance";
import { searchDates, searchFilters, searchTiles } from "./search-appearance";

export const pieces = { searchFilters, searchTiles, searchDates, routineSwitches, routineStatistics, approvalLine, jumpLatest };
export type Piece = keyof typeof pieces;
export type Position = "start" | "center" | "end" | "hidden";
export type PositionDraft = Partial<Record<Piece, Position>>;
export const pieceIds = Object.keys(pieces) as Piece[];

export function defaultPosition(id: Piece) {
  return id === "searchDates" ? "end" : id === "jumpLatest" ? "center" : "start";
}

function positionChoice(id: Piece) {
  const places = id === "jumpLatest" ? ["start", "center", "end"] as const : ["start", "end"] as const;
  return localChoice<Exclude<Position, "hidden">>(`sagax.${id}.position.v1`, places, defaultPosition(id));
}

export const positions = {
  searchFilters: positionChoice("searchFilters"),
  searchTiles: positionChoice("searchTiles"),
  searchDates: positionChoice("searchDates"),
  routineSwitches: positionChoice("routineSwitches"),
  routineStatistics: positionChoice("routineStatistics"),
  approvalLine: positionChoice("approvalLine"),
  jumpLatest: positionChoice("jumpLatest"),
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
