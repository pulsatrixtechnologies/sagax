// A rule said in chat (how the bot works, or which AI it may use) must not
// live only as a memory note. The guidance a turn reads, the profile prompt
// it is actually shown, and rules_update say where it goes. A ban on one AI
// also has to leave that model off the backup the server switches to.
import { describe, expect, it } from "vitest";

import { onDemandPromptParts, onDemandPromptText } from "../context/prompt-references.ts";
import { DEF_RULES_UPDATE } from "../drivers/agents-tools/settings.ts";
import { PROFILE_CREATOR_PROMPT, PROFILE_PROMPT, type PromptPart } from "../system-prompt.ts";
import { MEMORY_ROUTING_GUIDANCE } from "./workspace.ts";

describe("standing rules said in chat", () => {
  it("sends a rule for how the bot works to rules_update, and a model ban also checks the backup", () => {
    expect(MEMORY_ROUTING_GUIDANCE).toContain("rules_update");
    expect(MEMORY_ROUTING_GUIDANCE).toMatch(/rule for how you work/);
    expect(MEMORY_ROUTING_GUIDANCE).toMatch(/backup/);

    const guide = MEMORY_ROUTING_GUIDANCE.replace("<topicDir>", JSON.stringify("memory/"));
    const memory = ` Notes live here.${guide}\n\nYour memory (MEMORY.md):\n- Likes the color blue.`;
    const parts: PromptPart[] = [{ id: "memory", label: "Memory", text: memory }];
    const [local] = onDemandPromptParts(parts, true, { local: true });
    expect(local?.text).toContain("rules_update");
    expect(local?.text).toMatch(/backup/);
  });

  it("tells a profile change and rules_update the same thing", () => {
    for (const prompt of [PROFILE_PROMPT, PROFILE_CREATOR_PROMPT]) {
      expect(prompt).toContain("rules_update");
      expect(prompt).toMatch(/backup/);
      expect(onDemandPromptText(prompt, true)).toContain(
        " Work rules go to rules_update, not SOUL.md. Keep a banned AI off the backup.",
      );
    }
    expect(DEF_RULES_UPDATE.description).toMatch(/rule for how you work/);
    expect(DEF_RULES_UPDATE.description).toMatch(/backup/);
  });
});
