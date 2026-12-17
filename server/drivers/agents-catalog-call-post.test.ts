// M-20261215-044: post_to_chat is shown only on a live call. Pinned here
// (no new golden profile: every pinned profile has the call switch off).
import { describe, expect, it } from "vitest";

import { availableTools, catalogProfileFromEnv } from "./agents-catalog.ts";

const listed = (env: Record<string, string>): string[] =>
  (availableTools(catalogProfileFromEnv({ SAGAX_BOT_ID: "b1", ...env })) as { name: string }[]).map((tool) => tool.name);

describe("post_to_chat in the listed catalog", () => {
  it("is absent from an ordinary person's turn and from the external runtime, and present on a call", () => {
    expect(listed({ SAGAX_ROOM_TURN: "1", SAGAX_OWN_THREAD_CREATION: "1", SAGAX_SKILL_AUTHORING_ENABLED: "1", SAGAX_SHARED_COMPUTERS_ENABLED: "1", SAGAX_VOICE_NOTES: "1", SAGAX_CHIEF_OF_STAFF: "1" })).not.toContain("post_to_chat");
    expect(listed({ SAGAX_VOICE_CALL: "1" })).toContain("post_to_chat");
    expect(listed({ SAGAX_EXTERNAL_RUNTIME: "1", SAGAX_VOICE_CALL: "1" })).not.toContain("post_to_chat");
  });
});