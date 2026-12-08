import { describe, expect, it } from "vitest";
import { accountHoldKind, accountHoldsFrom, holdForModel, markHeldModes } from "./account-hold.ts";

const ACCESS = 'Claude refused to run this bot: this Claude account does not allow it here (HTTP 403; Claude says: "Your organization has disabled Claude subscription access"). Connect Claude with an API key in Settings, or switch this bot to another engine.';

describe("accountHoldKind", () => {
  it("reads a plan that does not allow this use, without treating a usage limit as one", () => {
    expect(accountHoldKind(ACCESS)).toBe("subscription");
    expect(accountHoldKind("Your organization has disabled Claude subscription access for Claude Code")).toBe("subscription");
    expect(accountHoldKind("This Claude account has reached its usage limit. Wait for it to reset.")).toBeNull();
    expect(accountHoldKind("Your Claude account is out of credits. Add credits with Claude, then run it again.")).toBe("credits");
    expect(accountHoldKind("The API key was rejected.")).toBe("key");
    expect(accountHoldKind("Claude Code is not signed in")).toBe("disconnected");
    expect(accountHoldKind("HTTP 403 forbidden for this account")).toBe("refused");
    expect(accountHoldKind("HTTP 403")).toBeNull();
    expect(accountHoldKind("Network timeout")).toBeNull();
  });
});

describe("markHeldModes", () => {
  const claude = { instanceId: "claude", model: "opus", engineLabel: "Claude", modelLabel: "Opus" };
  const grok = { instanceId: "grok", model: "grok-4", engineLabel: "Grok", modelLabel: "Grok 4" };

  it("grays a mode that leads to the held account and leaves another account usable", () => {
    const marked = markHeldModes({
      auto: { pick: grok },
      fast: { pick: claude },
      expert: { pick: null },
    }, [{ instanceId: "claude", kind: "subscription" }]);
    expect(marked.fast?.held).toEqual({ kind: "subscription" });
    expect(marked.fast?.pick).toEqual(claude);
    expect(marked.auto?.held).toBeUndefined();
    expect(marked.expert?.held).toBeUndefined();
    expect(marked.expert?.pick).toBeNull();
  });

  it("keeps every mode visible and gray when nothing usable remains", () => {
    const marked = markHeldModes({
      auto: { pick: null },
      fast: { pick: null },
    }, [{ instanceId: "claude", kind: "disconnected" }]);
    expect(marked.auto?.held).toEqual({ kind: "disconnected" });
    expect(marked.fast?.held).toEqual({ kind: "disconnected" });
  });

  it("does not turn a usage limit into an account hold", () => {
    const holds = accountHoldsFrom({
      excluded: [{ instanceId: "claude", reason: "limit" }, { instanceId: "grok", reason: "reconnect", engineLabel: "Grok" }],
      refusals: [{ engine: "claude", cause: "usage_limit" }, { engine: "kimi", cause: "credits" }],
    });
    expect(holds.map((hold) => hold.instanceId).sort()).toEqual(["grok", "kimi"]);
    expect(holdForModel(holds, "kimi", "k2")?.kind).toBe("credits");
    const offered = accountHoldsFrom({
      excluded: [],
      refusals: [{ engine: "claude", cause: "signed_out" }, { engine: "old", cause: "signed_out" }],
      stillOffered: new Set(["claude"]),
    });
    expect(holdForModel(offered, "claude")?.kind).toBe("subscription");
    expect(holdForModel(offered, "old")?.kind).toBe("disconnected");
    const marked = markHeldModes({
      auto: { pick: null, limited: { until: 1 } },
    }, holds);
    expect(marked.auto?.held).toBeUndefined();
    expect(marked.auto?.limited).toEqual({ until: 1 });
  });

  it("grays Heavy when one seat is the held account", () => {
    const marked = markHeldModes({
      heavy: { pick: grok, team: [grok, claude] },
    }, [{ instanceId: "claude", model: "opus", kind: "refused" }]);
    expect(marked.heavy?.held).toEqual({ kind: "refused" });
  });
});
