// Which folder a person's own engine sign-in runs a turn from (#5898): the
// login directory every engine reads, moved out of engine-credentials.ts.
import { describe, expect, it } from "vitest";
import { engineFolderOf, subscriptionDriver, subscriptionTurnFolder } from "./engine-subscription-homes.ts";

describe("subscriptionTurnFolder (#5898)", () => {
  it("a subscription turn reads the person's own login directory on every driver", () => {
    // issue #5898 tried a second folder for Codex ("…/codex-bot"): nothing
    // created it and nothing linked the sign-in into it. The login directory
    // stays the one folder.
    for (const [driver, name] of [["claudeAgent", "claude"], ["codex", "codex"], ["grokAgent", "grok"], ["kimiAgent", "kimi"]] as const) {
      expect(subscriptionDriver(driver)).toBe(true);
      expect(subscriptionTurnFolder(driver, `/data/principals/p/${name}`)).toBe(`/data/principals/p/${name}`);
    }
    expect(engineFolderOf("codex", subscriptionTurnFolder("codex", "/data/principals/p/codex"))).toEqual({ codexHome: "/data/principals/p/codex" });
    expect(engineFolderOf("claudeAgent", subscriptionTurnFolder("claudeAgent", "/data/principals/p/claude"))).toEqual({ claudeConfigDir: "/data/principals/p/claude" });
  });
});