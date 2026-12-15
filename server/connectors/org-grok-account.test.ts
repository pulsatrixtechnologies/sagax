// M-20261215-006: the connectors page counts as signed in exactly the account
// a turn already counts as the person's own, the organization's Grok account
// (#5200) included, under a key of its own so nothing is overwritten.
import { describe, expect, it } from "vitest";

import { accountConnectorEntry } from "../../shared/account-connectors.ts";
import type { ClaudeAiTurnInput } from "../harness-connectors.ts";
import { keyRunsTurns } from "../harness-connectors.ts";
import type { GrokAccountReach } from "../drivers/acp/grok-tool-catalog.ts";
import { grokAccountSigner, ORG_GROK_ACCOUNT, orgGrokAccountFor, type OrgGrokAccountDeps } from "./org-grok-account.ts";
import { grokComProvider } from "./providers/grok-com.ts";

const ADA = "pr_00000000-0000-4000-8000-00000000000a";
const HOLDER = "pr_00000000-0000-4000-8000-00000000000c";

const deps = (via: ClaudeAiTurnInput["via"], over: Partial<OrgGrokAccountDeps> = {}): OrgGrokAccountDeps & { asked: unknown[] } => {
  const asked: unknown[] = [];
  return {
    asked,
    organization: true,
    isPrincipalId: (id) => id.startsWith("pr_"),
    holder: () => HOLDER,
    grokInstance: () => "grok",
    turnInput: (bot, instance, speaker) => {
      asked.push({ bot, instance, speaker });
      return { identity: "perspicax", restrictedByPolicy: false, driver: instance.driverKind, instanceId: instance.instanceId, speaker, ownerPrincipalId: bot.ownerUserId, localPrincipalId: "pr_local", ...(via ? { via } : {}) };
    },
    ...over,
  };
};

describe("M-20261215-006: the organization's Grok account counts when the person's own turn runs on it", () => {
  it("the turn's own plan decides: the person speaking on their own bot on the default Grok instance", () => {
    const d = deps("org-account");
    expect(orgGrokAccountFor(d, ADA)).toBe(HOLDER);
    expect(d.asked).toEqual([{ bot: { id: "", ownerUserId: ADA, modelSelection: { instanceId: "grok" } }, instance: { instanceId: "grok", driverKind: "grokAgent" }, speaker: { origin: "person", principalId: ADA } }]);
  });

  it("never when the turn runs on anything else, on a solo server, or with no holder", () => {
    for (const via of ["subscription", "speaker-key", "org-key", undefined] as const) expect(orgGrokAccountFor(deps(via), ADA)).toBeUndefined();
    expect(orgGrokAccountFor(deps("org-account", { organization: false }), ADA)).toBeUndefined();
    expect(orgGrokAccountFor(deps("org-account", { holder: () => undefined }), ADA)).toBeUndefined();
    expect(orgGrokAccountFor(deps("org-account"), "someone")).toBeUndefined();
    // the turn's rule says another person's sign-in: not the person's own
    expect(orgGrokAccountFor(deps("org-account", { turnInput: (bot, instance) => ({ identity: "perspicax", restrictedByPolicy: true, driver: instance.driverKind, speaker: { origin: "person", principalId: bot.ownerUserId }, ownerPrincipalId: bot.ownerUserId, localPrincipalId: "pr_local", via: "org-account" }) }), ADA)).toBeUndefined();
  });

  it("reads the holder's first folder; the person's own accounts stay their own", () => {
    const orgFor = (person: string) => (person === ADA ? HOLDER : undefined);
    expect(grokAccountSigner(orgFor, ADA, ORG_GROK_ACCOUNT, "primary", "default")).toEqual({ principalId: HOLDER, accountId: "default", slot: "primary" });
    expect(grokAccountSigner(orgFor, ADA, "default", "second", "default")).toEqual({ principalId: ADA, accountId: "default", slot: "second" });
    // no longer given: nothing is read
    expect(grokAccountSigner(() => undefined, ADA, ORG_GROK_ACCOUNT, "primary", "default")).toBeUndefined();
  });

  it("listed beside the person's own sign-in under its own key, both connectors kept, so the page counts it as signed in", async () => {
    const reach = (label: string): GrokAccountReach => ({ gateway: true, connectors: [], groups: [{ id: label.toLowerCase().replace(/ /g, "-"), label, tools: 0, names: [] }], at: 7 });
    const reaches: Record<string, GrokAccountReach> = { [`/data/${ADA}/grok`]: reach("Acme Notes"), [`/data/${HOLDER}/grok`]: reach("Acme Files") };
    const orgFor = (person: string) => (person === ADA ? HOLDER : undefined);
    const provider = grokComProvider({
      signIns: () => [{ instanceId: "default", slot: "primary" }, { instanceId: ORG_GROK_ACCOUNT, slot: "primary" }],
      home: (person, accountId, slot) => { const signer = grokAccountSigner(orgFor, person, accountId, slot, "default"); return signer ? `/data/${signer.principalId}/grok` : ""; },
      kind: () => undefined,
      label: () => "Grok",
      probe: async () => {},
      reach: (home) => reaches[home],
    });
    const refs = provider.accounts(ADA);
    const accounts = refs.map((ref) => provider.peek(ADA, ref)!);
    expect(new Set(accounts.map((account) => account.key)).size).toBe(2);
    expect(accounts.map((account) => account.connectors.map((connector) => connector.name))).toEqual([["Acme Notes"], ["Acme Files"]]);
    const entry = accountConnectorEntry("grok-com", accounts.map((account) => ({ auth: account.auth, connectors: account.connectors.map((c) => ({ id: c.id, name: c.name, status: "connected" as const })) })));
    expect(entry.available).toBe(true);
    expect(entry.connectors.map((connector) => connector.name)).toEqual(["Acme Notes", "Acme Files"]);
  });

  it("a key that runs the person's turns is read from the same verdict as GET /api/me/engines", () => {
    expect(keyRunsTurns([{ driver: "codex", myTurns: "key" }], "chatgpt-apps")).toBe(true);
    expect(keyRunsTurns([{ driver: "codex", myTurns: "subscription" }, { driver: "grokAgent", myTurns: "key" }], "chatgpt-apps")).toBe(false);
    expect(keyRunsTurns([{ driver: "grokAgent", myTurns: "key" }], "grok-com")).toBe(true);
  });
});
