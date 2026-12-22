import { expect, it } from "vitest";
import type { Bot } from "@/state/store";
import { primaryPortrait } from "./tray-face";

it("uses the viewer's primary bot even outside the shortcut slots and never a shared primary", () => {
  const bots = [
    { id: "other", ownerUserId: "bea", chiefOfStaff: true },
    ...Array.from({ length: 10 }, (_, i) => ({ id: String(i), ownerUserId: "ada" })),
  ] as Bot[];
  expect(primaryPortrait(bots, "ada")).toBeUndefined();
  const mine = { id: "mine", ownerUserId: "ada", chiefOfStaff: true, color: "blue" } as Bot;
  expect(primaryPortrait([...bots, mine], "ada")).toMatchObject({ id: "mine", color: "blue" });
});
