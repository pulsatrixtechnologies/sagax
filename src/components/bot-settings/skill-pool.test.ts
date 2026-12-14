import { expect, it } from "vitest";
import { filterPool } from "./SkillsSection.tsx-parts/pool";

it("searches personal names and descriptions without confusing a shared namesake", () => {
  const pool = [{ name: "notes", description: "Meetings" }, { name: "notes", description: "Résumé", personal: true }];
  expect(filterPool(pool, " RÉSUMÉ ")).toEqual([pool[1]]);
  expect(filterPool(pool, "NOT")).toEqual(pool);
  expect(filterPool(pool, "")).toEqual(pool);
});
