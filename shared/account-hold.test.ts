import { describe, expect, it } from "vitest";
import { accountHoldKind, accountHoldsFrom, holdForModel, markHeldModes, runsOnNoAccount, type AccountHoldKind } from "./account-hold.ts";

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

  // [M-20261210-005] a local model server's refusal quotes its own words: never the engine account's hold
  it("never reads a local model server's refusal as the account's, whatever it quotes", () => {
    const local = "The server of this bot's local model refused the turn, so no reply came back. Check that the computer serving the model is on and shares it with you. It said: Not logged in · Please run /login";
    expect(accountHoldKind(local)).toBeNull();
    expect(accountHoldKind("Not logged in · Please run /login")).toBe("disconnected");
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

// [M-20261210-005] a model of a computer listed under an engine runs on no
// account of that engine: an account-wide hold of any kind never covers it
describe("a model of a computer under a held engine", () => {
  // The host is named the way a computer's row is (a desktop id). A cloud
  // provider's prefix is a cloud row.
  const local = "deskab12cd::demo-local-7b";
  const kinds: AccountHoldKind[] = ["subscription", "key", "credits", "disconnected", "refused"];

  it.each(kinds)("is not covered by the engine's %s hold, while its cloud row is", (kind) => {
    const holds = [{ instanceId: "demo-claude", kind }];
    expect(holdForModel(holds, "demo-claude", local)).toBeNull();
    expect(holdForModel(holds, "demo-claude", "demo-cloud")?.kind).toBe(kind);
    expect(holdForModel(holds, "demo-claude")?.kind).toBe(kind);
  });

  it("is covered only by a hold that names it", () => {
    expect(holdForModel([{ instanceId: "demo-claude", model: local, kind: "refused" }], "demo-claude", local)?.kind).toBe("refused");
  });

  it("keeps a mode whose pick is that model usable while the engine is held", () => {
    const holds = accountHoldsFrom({ excluded: [], refusals: [{ engine: "demo-claude", cause: "signed_out" }], stillOffered: new Set(["demo-claude"]) });
    const marked = markHeldModes({
      fast: { pick: { instanceId: "demo-claude", model: local } },
      expert: { pick: { instanceId: "demo-claude", model: "demo-cloud" } },
    }, holds);
    expect(marked.fast?.held).toBeUndefined();
    expect(marked.expert?.held).toEqual({ kind: "subscription" });
  });

  it("reads a computer host id or a row its engine marks local, and not a cloud provider row", () => {
    expect(runsOnNoAccount(local)).toBe(true);
    expect(runsOnNoAccount("omlx::demo-local")).toBe(true);
    expect(runsOnNoAccount("demo-plain", true)).toBe(true);
    expect(runsOnNoAccount("demo-cloud")).toBe(false);
    expect(runsOnNoAccount("demo-cloud", false)).toBe(false);
    expect(runsOnNoAccount("azure::demo-cloud")).toBe(false);
    expect(runsOnNoAccount("openai::demo-cloud")).toBe(false);
    expect(runsOnNoAccount(undefined)).toBe(false);
    expect(runsOnNoAccount("")).toBe(false);
  });
});
