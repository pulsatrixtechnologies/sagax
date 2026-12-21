import { expect, it } from "vitest";
import type { Message } from "@/state/store";
import { compactedSinceReading } from "./context-warning";

const line = (role: Message["role"], kind: Message["kind"]) => ({ role, kind });

it("ignores a compacted reading until the next reply", () => {
  const compacted = [line("user", "text"), line("bot", "text"), line("bot", "compaction")];
  expect(compactedSinceReading(compacted)).toBe(true);
  expect(compactedSinceReading([...compacted, line("bot", "activity")])).toBe(true);
  expect(compactedSinceReading([...compacted, line("user", "text"), line("bot", "text")])).toBe(false);
});
