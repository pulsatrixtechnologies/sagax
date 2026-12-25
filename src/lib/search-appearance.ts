import { localChoice } from "./local-choice";

export const searchFilters = localChoice("sagax.searchFilters.v1", ["on", "off"] as const, "on");
export const searchDates = localChoice("sagax.searchDates.v1", ["on", "off"] as const, "on");
export const searchTiles = localChoice("sagax.searchTiles.v1", ["on", "off"] as const, "on");
