// #2915: where a background thread's words and cards land, and under which
// label (pulled out of server/index.ts so the mapping is tested).
import { describe, expect, it, vi } from "vitest";

import { createOriginApprovals, type OriginApprovalsDeps } from "../approvals/origin-approvals.ts";
import type { Message, StoreChange } from "../store.ts";
import { backgroundCardHome, backgroundCardPeople, backgroundRelayAllowed, earlierThreadCardHome, mcpThreadAnswerer, relayViaOf, type BackgroundRelayDeps, type RelayBot, type RelayTask } from "./background-relay.ts";

const BOT: RelayBot = { id: "bot" };

function deps(tasks: Record<string, RelayTask>, more: Partial<BackgroundRelayDeps<RelayBot>> = {}): BackgroundRelayDeps<RelayBot> {
  return {
    inRoom: (threadId) => threadId === "room",
    task: (_botId, threadId) => tasks[threadId],
    run: (threadId) => threadId === "wake" ? { proactive: true } : threadId === "hook" ? { webhookId: "w" } : null,
    privateThreads: () => false,
    confidentialByDefault: () => false,
    threadPerson: () => undefined,
    answerer: () => "owner",
    readable: () => true,
    conversationFor: () => undefined,
    conversationOrStart: () => "main",
    ...more,
  };
}

const TASKS: Record<string, RelayTask> = {
  mcp: { hidden: true },
  agent: { openedBy: { botId: "x", name: "Claude Code", kind: "agent", at: 1 }, askedAt: 2 },
  handoff: { openedBy: { botId: "nova", name: "Nova", kind: "work", at: 1 } },
  opened: { openedBy: { botId: "nova", name: "Nova", at: 1 } },
  wrote: { openedBy: { botId: "nova", name: "Nova", kind: "work", at: 1 }, askedAt: 3 },
  run: { routineRunId: "r1" },
  wake: { routineRunId: "r2" },
  hook: { routineResults: true },
  secret: { hidden: true, confidential: true },
  parallel: { hidden: true, parallelOf: { threadId: "main" } as never },
  room: { hidden: true },
  own: {},
};

describe("relayViaOf (#2915)", () => {
  it.each([
    ["mcp", "mcp"], ["agent", "mcp"], ["handoff", "teammate"], ["opened", "teammate"],
    ["run", "routine"], ["wake", "proactive"], ["hook", "proactive"],
  ])("labels %s as %s", (threadId, via) => {
    expect(relayViaOf(deps(TASKS), "bot", threadId)).toBe(via);
  });

  it.each(["secret", "parallel", "room", "own", "wrote", "missing"])("leaves %s alone", (threadId) => {
    expect(relayViaOf(deps(TASKS), "bot", threadId)).toBeUndefined();
  });

  it("keeps the label of an archived thread an AI client continues", () => {
    expect(relayViaOf(deps({ mcp: { hidden: true, archivedAt: 5 } as RelayTask }), "bot", "mcp")).toBe("mcp");
  });

  // #5100: a routine investigation is hidden with the bot as opener; its
  // turns must not land in the chat as relayed mcp text.
  it("leaves a bot's hidden investigation alone", () => {
    expect(relayViaOf(deps({
      investigate: { hidden: true, openedBy: { botId: "bot", name: "Scout", at: 1 } },
    }), "bot", "investigate")).toBeUndefined();
  });
});

describe("backgroundCardPeople (#2915)", () => {
  it("names the card's person, then the thread's, then who answers, once each", () => {
    const d = deps(TASKS, { privateThreads: () => true, threadPerson: () => "Member@x", answerer: () => "owner" });
    expect(backgroundCardPeople(d, BOT, "mcp", { destinationAnswerer: "member@x" })).toEqual(["member@x", "owner"]);
    expect(backgroundCardPeople(deps(TASKS), BOT, "mcp", undefined)).toEqual([]);
  });
});

describe("backgroundCardHome (#2915)", () => {
  it("puts a member's MCP card in that member's chat, not the owner's", () => {
    const d = deps(TASKS, {
      privateThreads: () => true,
      threadPerson: () => "member",
      conversationFor: (_bot, person) => `chat-${person}`,
    });
    expect(backgroundCardHome(d, BOT, "mcp", undefined)).toBe("chat-member");
  });

  it("starts nothing before someone may read the source", () => {
    const start = vi.fn(() => "new");
    const d = deps(TASKS, { privateThreads: () => true, readable: () => false, conversationOrStart: start });
    expect(backgroundCardHome(d, BOT, "mcp", undefined)).toBeUndefined();
    expect(start).not.toHaveBeenCalled();
    expect(backgroundCardHome(deps(TASKS, { conversationOrStart: start }), BOT, "own", undefined)).toBeUndefined();
    expect(start).not.toHaveBeenCalled();
  });

  it("puts the card in the addressee's existing chat when they cannot read the source", () => {
    const start = vi.fn(() => "started");
    const d = deps(TASKS, {
      privateThreads: () => true,
      answerer: () => "addressee",
      threadPerson: () => "author",
      readable: (_bot, _thread, person) => person === "author",
      conversationFor: (_bot, person) => person === "addressee" ? "addressee-chat" : person === "author" ? "author-chat" : undefined,
      conversationOrStart: start,
    });
    expect(backgroundCardHome(d, BOT, "mcp", { destinationAnswerer: "addressee" })).toBe("addressee-chat");
    expect(start).not.toHaveBeenCalled();
  });

  it("keeps a reader's chat when the addressee has no conversation yet", () => {
    const start = vi.fn(() => "started");
    const d = deps(TASKS, {
      privateThreads: () => true,
      answerer: () => "addressee",
      threadPerson: () => "author",
      readable: (_bot, _thread, person) => person === "author",
      conversationFor: (_bot, person) => person === "author" ? "author-chat" : undefined,
      conversationOrStart: start,
    });
    expect(backgroundCardHome(d, BOT, "mcp", undefined)).toBe("author-chat");
    expect(start).not.toHaveBeenCalled();
  });

  it("starts no conversation that would be confidential", () => {
    const start = vi.fn(() => "new");
    const d = deps(TASKS, { privateThreads: () => true, threadPerson: () => "member", confidentialByDefault: () => true, conversationOrStart: start });
    expect(backgroundCardHome(d, BOT, "mcp", undefined)).toBeUndefined();
    expect(start).not.toHaveBeenCalled();
    const open = deps(TASKS, { privateThreads: () => true, threadPerson: () => "member", conversationOrStart: start });
    expect(backgroundCardHome(open, BOT, "mcp", undefined)).toBe("new");
  });

  it("never sends a card home to its own thread or from a hidden bot", () => {
    expect(backgroundCardHome(deps(TASKS, { conversationOrStart: () => "mcp" }), BOT, "mcp", undefined)).toBeUndefined();
    expect(backgroundCardHome(deps(TASKS), { id: "bot", hidden: true }, "mcp", undefined)).toBeUndefined();
    expect(backgroundCardHome(deps(TASKS), BOT, "mcp", undefined)).toBe("main");
  });
});

describe("mcpThreadAnswerer (#2915: the member answers their own MCP card)", () => {
  const tasks: Record<string, RelayTask> = { ...TASKS, mine: { hidden: true, ownerPrincipalId: "Alice@x" }, theirs: { openedBy: { botId: "nova", name: "Nova", kind: "work", at: 1 }, ownerPrincipalId: "alice@x" } };
  it("is the member for their own MCP conversation, under private threads only", () => {
    expect(mcpThreadAnswerer(deps(tasks, { privateThreads: () => true }), "bot", "mine")).toBe("alice@x");
    expect(mcpThreadAnswerer(deps(tasks), "bot", "mine")).toBeUndefined();
  });
  it("leaves every other thread to the bot owner", () => {
    const d = deps(tasks, { privateThreads: () => true });
    expect(mcpThreadAnswerer(d, "bot", "theirs")).toBeUndefined();
    expect(mcpThreadAnswerer(d, "bot", "mcp")).toBeUndefined();
    expect(mcpThreadAnswerer(d, "bot", undefined)).toBeUndefined();
  });
});

describe("backgroundRelayAllowed (#2915: mayRelay)", () => {
  const priv = (more: Partial<BackgroundRelayDeps<RelayBot>> = {}) => deps(TASKS, { privateThreads: () => true, threadPerson: () => "member", answerer: () => "owner", ...more });
  it("lets the thread's own person relay a member's MCP card to their own chat", () => {
    const check = { readsSource: (p: string) => p === "member", ownsDestination: (p: string) => p === "member" };
    expect(backgroundRelayAllowed(priv(), BOT, "mcp", undefined, check)).toBe(true);
  });
  it("lets an addressee who cannot read the source answer on a copy they own", () => {
    const check = { readsSource: (p: string) => p === "member", ownsDestination: (p: string) => p === "owner" };
    expect(backgroundRelayAllowed(priv(), BOT, "mcp", undefined, check)).toBe(true);
  });
  it("refuses a destination the addressee does not own", () => {
    const check = { readsSource: (p: string) => p === "member", ownsDestination: (p: string) => p === "other" };
    expect(backgroundRelayAllowed(priv(), BOT, "mcp", undefined, check)).toBe(false);
    expect(backgroundRelayAllowed(priv(), BOT, "own", undefined, check)).toBe(false);
  });
  it("tries who answers first and looks no further when they may", () => {
    const threadPerson = vi.fn(() => "member");
    const check = { readsSource: () => true, ownsDestination: (p: string) => p === "owner" };
    expect(backgroundRelayAllowed(priv({ threadPerson }), BOT, "mcp", undefined, check)).toBe(true);
    expect(threadPerson).not.toHaveBeenCalled();
  });
  it("keeps a room's or a person's own thread with who answers", () => {
    const check = { readsSource: (p: string) => p === "member", ownsDestination: (p: string) => p === "member" };
    expect(backgroundRelayAllowed(priv(), BOT, "room", undefined, check)).toBe(false);
    expect(backgroundRelayAllowed(priv(), BOT, "own", undefined, check)).toBe(false);
  });
});

describe("earlierThreadCardHome (2026-11-09)", () => {
  it("shows a card left in the person's older thread in their conversation", () => {
    expect(earlierThreadCardHome(deps(TASKS, { conversationFor: () => "main" }), BOT, "own", null)).toBe("main");
  });

  it("leaves the conversation's own card, rooms, background, confidential and parallel threads alone", () => {
    const d = deps(TASKS, { conversationFor: () => "own" });
    expect(earlierThreadCardHome(d, BOT, "own", null)).toBeUndefined();
    for (const threadId of ["room", "mcp", "run", "handoff", "secret", "parallel", "missing"]) {
      expect(earlierThreadCardHome(deps(TASKS, { conversationFor: () => "main" }), BOT, threadId, null)).toBeUndefined();
    }
  });

  it("with private threads, uses the conversation of a person who reads the thread, never starts one", () => {
    const conversationFor = vi.fn((_bot: RelayBot, person: string | undefined) => person === "member@x" ? "theirs" : undefined);
    const conversationOrStart = vi.fn(() => "started");
    const d = deps(TASKS, { privateThreads: () => true, threadPerson: () => "member@x", readable: (_b, _t, person) => person === "member@x", conversationFor, conversationOrStart });
    expect(earlierThreadCardHome(d, BOT, "own", null)).toBe("theirs");
    expect(earlierThreadCardHome(deps(TASKS, { privateThreads: () => true, readable: () => false, conversationFor }), BOT, "own", null)).toBeUndefined();
    expect(conversationOrStart).not.toHaveBeenCalled();
  });

  it("shows an older card in the addressee's existing chat when they cannot read it", () => {
    const start = vi.fn(() => "started");
    const d = deps(TASKS, {
      privateThreads: () => true,
      answerer: () => "addressee",
      readable: () => false,
      conversationFor: (_bot, person) => person === "addressee" ? "addressee-chat" : undefined,
      conversationOrStart: start,
    });
    expect(earlierThreadCardHome(d, BOT, "own", null)).toBe("addressee-chat");
    expect(start).not.toHaveBeenCalled();
  });

  it("never relays for a hidden bot", () => {
    expect(earlierThreadCardHome(deps(TASKS, { conversationFor: () => "main" }), { id: "bot", hidden: true }, "own", null)).toBeUndefined();
  });
});

describe("a request the addressee cannot read (#8515)", () => {
  function memory(): OriginApprovalsDeps["store"] {
    const threads = new Map<string, Message[]>();
    const listeners = new Set<(change: StoreChange) => void>();
    const store: OriginApprovalsDeps["store"] = {
      messagesFor: (threadId) => threads.get(threadId) ?? [],
      appendMessage: (threadId, message) => {
        const full = { id: `m-${threads.size}-${(threads.get(threadId) ?? []).length}`, at: 10, ...message } as Message;
        threads.set(threadId, [...(threads.get(threadId) ?? []), full]);
        for (const listener of listeners) listener({ type: "message", threadId, message: full });
        return full;
      },
      patchMessage: (threadId, messageId, patch) => {
        const old = (threads.get(threadId) ?? []).find(row => row.id === messageId);
        if (!old) return null;
        const full = { ...old, ...patch };
        threads.set(threadId, (threads.get(threadId) ?? []).map(row => row.id === messageId ? full : row));
        for (const listener of listeners) listener({ type: "message.patch", threadId, message: full });
        return full;
      },
      onChange: (listener: (change: StoreChange) => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
      isConfidentialThread: () => false,
    };
    return store;
  }

  it("posts one mirror into the chat they already have, and starts nothing", () => {
    const start = vi.fn(() => "started");
    const card = { destinationAnswerer: "addressee" };
    const tasks: Record<string, RelayTask> = { work: { hidden: true }, "addressee-chat": {} };
    const relayDeps = deps(tasks, {
      privateThreads: () => true,
      threadPerson: () => "author",
      answerer: () => "addressee",
      readable: (_bot, _thread, person) => person === "author",
      conversationFor: (_bot, person) => person === "addressee" ? "addressee-chat" : undefined,
      conversationOrStart: start,
    });
    const check = { readsSource: (person: string) => person === "author", ownsDestination: (person: string) => person === "addressee" };
    expect(backgroundCardHome(relayDeps, BOT, "work", card)).toBe("addressee-chat");
    expect(backgroundRelayAllowed(relayDeps, BOT, "work", card, check)).toBe(true);
    const store = memory();
    const relay = createOriginApprovals({
      store,
      rootFor: (threadId) => threadId === "work" ? backgroundCardHome(relayDeps, BOT, threadId, card) : undefined,
      mayRelay: (source, destination) => destination === "addressee-chat" && backgroundRelayAllowed(relayDeps, BOT, source, card, check),
      speaker: () => ({ botId: "bot", name: "Helper", color: "blue" }),
      withdraw: () => {},
    });
    relay.subscribe();
    store.appendMessage("work", { role: "bot", kind: "options", card: {
      title: "Allow the command?", subtitle: "run the command", tool: "Bash", options: ["Allow", "Deny"], requestId: "request-1", ...card,
    } });
    const mirror = store.messagesFor("addressee-chat")[0];
    expect(mirror?.card?.approvalOrigin).toMatchObject({ threadId: "work", requestId: "request-1" });
    expect(mirror?.card?.tool).toBe("Bash");
    expect(store.messagesFor("work")[0]?.card?.approvalDestination?.threadId).toBe("addressee-chat");
    expect(relay.sourceFor("addressee-chat", mirror!.card!.requestId!)).toEqual({ threadId: "work", requestId: "request-1" });
    expect(store.messagesFor("author-chat")).toEqual([]);
    expect(start).not.toHaveBeenCalled();
  });

  it("starts nothing and posts nothing when the addressee has no conversation", () => {
    const start = vi.fn(() => "started");
    const relayDeps = deps({ work: { hidden: true } }, {
      privateThreads: () => true,
      answerer: () => "addressee",
      readable: () => false,
      conversationFor: () => undefined,
      conversationOrStart: start,
    });
    expect(backgroundCardHome(relayDeps, BOT, "work", undefined)).toBeUndefined();
    expect(start).not.toHaveBeenCalled();
  });
});
