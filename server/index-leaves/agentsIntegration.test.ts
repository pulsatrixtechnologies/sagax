// The tools a turn is offered, through the real agentsIntegration and the
// real catalog, called with the arguments in the order both callers pass
// them (server/turns/start-turn-computer-mount.ts and
// group-member-turn-launch-tools.ts). A parameter slipped in before
// selectComputer once moved every argument after it: select_computer left
// every turn, and the capability said the wrong thing about the engine's own
// web search. What a research needs to know about the engine is a field of
// the capability, read from the parameter the callers already pass.
import { describe, expect, it } from "vitest";

import { availableTools, catalogProfileFromEnv } from "../drivers/agents-catalog.ts";
import { createAgentsIntegration } from "./agentsIntegration.ts";

type Capability = Record<string, unknown>;

/** A solo server with one bot, one conversation and a saved search provider.
 * A name this file does not set answers nothing, as a server with that
 * feature off does. */
function host(minted: Capability[]) {
  const bot = { id: "bot-1", threadId: "thread-1", memoryEnabled: true, voiceNotes: false };
  const known: Record<string, unknown> = {
    store: {
      bot: (id: string) => (id === bot.id ? bot : undefined),
      projectBotForTask: () => null,
      groupByThread: () => null,
      taskByThread: () => null,
    },
    approvalModeForTurn: () => "ask",
    HOSTED_WORKSPACE: false,
    mintInternalCapability: (capability: Capability) => { minted.push(capability); return "token"; },
    agentsProxyPath: "/proxy.js",
    AGENTS_NODE_FLAG: {},
    PORT: 1,
    IDENTITY: { kind: "solo" },
    cfg: {},
    voiceCalls: { active: () => false },
    githubConnect: { deviceFlowAvailable: () => false },
    turnSpeakers: new Map(),
    turnSpeakerPrincipals: new Map(),
    phoneToolTaintedThreads: new Set(),
    proactiveAskTurns: new Set(),
    phoneTools: { botTools: () => [] },
    principals: { byId: () => undefined },
    safetyPrincipal: () => ({ triage: false }),
    effectiveBotOwner: () => "",
    mcpIdentityOf: () => ({ botId: bot.id }),
    grokBridgeAllowed: () => false,
    // the person saved a provider: sagax_web_search is theirs on an engine with no search of its own
    webSearchScopeForThread: () => ({ organization: false }),
    webSearchStore: { ready: () => true },
    openApiToolsEnv: () => "",
  };
  return new Proxy(known, { get: (target, name: string) => (name in target ? target[name] : OFF) });
}

/** A feature that is off: called, or asked for a member, it answers nothing. */
const OFF: unknown = new Proxy(() => undefined, { get: (_target, name) => (typeof name === "string" ? OFF : undefined) });

/** One turn, built with the callers' own argument order. */
function turn(input: { engineHasNoWebSearch: boolean; selectsComputer: boolean }) {
  const minted: Capability[] = [];
  const agentsIntegration = createAgentsIntegration(() => host(minted));
  const integration = agentsIntegration(
    "bot-1", "thread-1", 0, false, "generation-1", undefined,
    /* roomCoordination */ true, /* ownThreadCreation */ true, /* hostFiles */ true,
    /* noNativeWebSearch */ input.engineHasNoWebSearch,
    /* selectComputer */ input.selectsComputer,
  );
  const tools = availableTools(catalogProfileFromEnv(integration.env)).map((tool) => tool.name);
  return { tools, capability: minted[0]!, env: integration.env as Record<string, string> };
}

describe("the tools a turn is offered", () => {
  it("a plain turn on an engine that searches the web itself: no select_computer, no sagax_web_search, a research that uses the engine's search", () => {
    const plain = turn({ engineHasNoWebSearch: false, selectsComputer: false });
    expect(plain.tools).not.toContain("select_computer");
    expect(plain.tools).not.toContain("sagax_web_search");
    expect(plain.tools).toContain("start_research");
    expect(plain.capability.nativeWebSearch).toBe(true);
  });

  it("a plain turn on an engine with no web search: the person's provider serves sagax_web_search and the research", () => {
    const plain = turn({ engineHasNoWebSearch: true, selectsComputer: false });
    expect(plain.tools).not.toContain("select_computer");
    expect(plain.tools).toContain("sagax_web_search");
    expect(plain.tools).toContain("start_research");
    expect(plain.capability.nativeWebSearch).toBe(false);
  });

  it("a turn that chooses its computer is offered select_computer, whatever the engine's search", () => {
    for (const engineHasNoWebSearch of [false, true]) {
      const choosing = turn({ engineHasNoWebSearch, selectsComputer: true });
      expect(choosing.env.SAGAX_SELECT_COMPUTER).toBe("1");
      expect(choosing.tools).toContain("select_computer");
      // the computer choice never leaks into what the capability says of the engine
      expect(choosing.capability.nativeWebSearch).toBe(!engineHasNoWebSearch);
    }
  });
});

describe("voice notes on a server several people use (#9673)", () => {
  it("are offered when only the owner's default names a voice", () => {
    const offered = (preference: unknown) => {
      const minted: Capability[] = [];
      const base = host(minted) as Record<string, unknown>;
      const speaking = { id: "bot-1", threadId: "thread-1", memoryEnabled: true };
      const extra: Record<string, unknown> = {
        botForThread: () => speaking,
        IDENTITY: { kind: "perspicax" },
        cfg: { tts: { provider: "elevenlabs", key: "demo-key" } },
        orgXaiMediaGiven: () => false,
        turnMediaPrincipal: () => "pr_ada",
        providerAccountOwner: () => null,
        voiceModeDeps: { preference: () => preference },
      };
      const server = new Proxy(extra, { get: (target, name: string) => (name in target ? target[name] : base[name]) });
      const integration = createAgentsIntegration(() => server)("bot-1", "thread-1", 0, false, "generation-1");
      return (integration.env as Record<string, string>).SAGAX_VOICE_NOTES;
    };
    expect(offered({ voices: { elevenlabs: "abcdefghij0123456789" } })).toBe("1");
    expect(offered(undefined)).toBe("0");
  });
});
