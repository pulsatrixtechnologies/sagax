import { describe, expect, it } from "vitest";

import { DEF_MEMORY_UPDATE } from "./core.ts";

describe("memory_update tool text", () => {
  it("tells the bot to supersede a changed fact instead of appending beside it", () => {
    expect(DEF_MEMORY_UPDATE.description).toMatch(/supersede, not append/i);
  });
});
