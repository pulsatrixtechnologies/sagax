import { expect, it } from "vitest";
import { parityMeUsage } from "./parity-plan-fixture.ts";

// Analytics must stay visible when the capture switches the breakdown axis.
it.each(["bot", "model", "day", "engine"])("preserves the person's bot figures for %s", (axis) => {
  const read = (key: string) => parityMeUsage(key, "2026-01-01", "2026-01-07", "2026-01-01", "2026-01-07");
  const result = read(axis);
  expect(result).toMatchObject({
    turnsByBot: read("bot").groups.map(({ key, label, turns }) => ({ botId: key.slice(4), botName: label, turns })),
    hoursByBot: [2, 0.8],
    hoursSaved: 2.8,
  });
  for (const key of ["hours", "billing", "botShares"]) expect(result).not.toHaveProperty(key);
});
