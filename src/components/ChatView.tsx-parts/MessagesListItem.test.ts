import { expect, it } from "vitest";
import type { Message } from "@/state/store";
import { sameListedItem } from "./MessagesListItem";
import type { ListedItem } from "./types";

it("updates a run for rendered metadata changes even when the steps are shared", () => {
  const step: Message = { id: "check", at: 1, role: "bot", kind: "activity", tool: { name: "Read" } };
  const run: Extract<ListedItem, { kind: "run" }> = {
    kind: "run", id: "run:check", messages: [step], elapsedMs: 100, askedBy: { check: "Ada" },
  };

  expect(sameListedItem(run, { ...run, messages: [step], askedBy: { check: "Ada" } })).toBe(true);
  expect(sameListedItem(run, { ...run, elapsedMs: 220 })).toBe(false);
  expect(sameListedItem(run, { ...run, closed: true })).toBe(false);
  expect(sameListedItem(run, { ...run, askedBy: { check: "Wren" } })).toBe(false);
});
