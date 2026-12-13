import { expect, it } from "vitest";

import { keepBounded } from "./keep-bounded.ts";

it("keeps the newest entries, and an entry set again is the last to go", () => {
  const budgets = new Map<string, number>();
  for (const room of ["atrium", "bay", "cellar"]) keepBounded(budgets, room, 1, 3);
  keepBounded(budgets, "atrium", 2, 3);
  keepBounded(budgets, "dock", 1, 3);
  expect([...budgets]).toEqual([["cellar", 1], ["atrium", 2], ["dock", 1]]);
  for (let room = 0; room < 5_000; room += 1) keepBounded(budgets, `room-${room}`, room, 3);
  expect(budgets.size).toBe(3);
});
