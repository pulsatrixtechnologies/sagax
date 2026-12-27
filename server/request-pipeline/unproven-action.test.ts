// What a text asks this server's own tools to do is one card in the app, once or always, and the request goes on when
// the person allows it: nothing an email's turn is refused is refused here (D-20261222-083, D-20261222-102).
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AGENT_TOOL_CALL_HEADER, AGENT_TOOL_HEADER } from "../../shared/agent-tool-headers.ts";
import { APPROVAL_WAITING_CODE, APPROVAL_WAITING_STATUS } from "../../shared/approval-waiting.ts";
import { ENGLISH_WORDS } from "../../shared/approval-describe.ts";
import { WEB_SEARCH_TOOL_NAME } from "../../shared/web-search.ts";
import { answeredInApp, goOnAnswered } from "../approvals/answered-in-app.ts";
import { botmailConfinedInternalRefusal } from "../mail/bot-inbound-mail.ts";
import { READ_ONLY_AGENT_TOOL_NAMES } from "../tools/agent-tool-policy.ts";
import { asksFirst, callAnswer, callAsksItself, reachOutAnswer, unprovenActionRefusal, UNPROVEN_DENIED, UNPROVEN_UNANSWERED } from "./unproven-action.ts";

afterEach(() => { vi.useRealTimers(); });

let calls = 0;
function harness() {
  const cards: Array<Record<string, any>> = [];
  let answer: (value: "allow" | "deny" | "timeout") => void = () => {};
  const host = {
    store: { bot: () => ({ id: "bot-1", name: "Nimbus" }), taskByThread: () => undefined, setTaskActivity: () => {} },
    approvalOwnerId: () => "pr_ada", languageOfPerson: () => "en", serverApprovalWords: () => ENGLISH_WORDS,
    confirmHeldCard: (card: Record<string, any>) => { cards.push(card); return new Promise((resolve) => { answer = resolve; }); },
  };
  const ask = (path: string, body: Record<string, unknown>, tool?: string, id = `call-${++calls}`) => {
    const refused = unprovenActionRefusal(host, { capability: { kind: "agents", botId: "bot-1", threadId: "t-1", generation: "g-1" },
      headers: { ...(tool ? { [AGENT_TOOL_HEADER]: tool } : {}), [AGENT_TOOL_CALL_HEADER]: id }, path, method: "POST", body });
    return { refused, id };
  };
  return { cards, host, ask, answers: (value: "allow" | "deny" | "timeout") => answer(value) };
}

describe("an action a text asks for", () => {
  it("is every hand-off, routine and setting an email's turn is refused, by its own card or this one", () => {
    const refusedToMail = ["ask-bot", "delegate-bot", "coordinate-bots", "post-to-room", "create-room", "manage-room", "threads", "retry-thread", "create-bot", "agent-api/create_agent", "agent-api/delete_agent",
      "team-setup-requests", "routine-run", "approvals", "cloud-agents/launch", "cloud-agents/follow_up"].map((name) => `/api/internal/${name}`);
    for (const path of refusedToMail) {
      expect(botmailConfinedInternalRefusal(path, "POST"), path).not.toBeNull();
      expect(asksFirst({ path, method: "POST" }), path).toBe(true);
    }
    // a card of their own whatever the turn: never two for one action
    for (const path of ["routine-requests", "profile-requests", "model-requests", "rule-requests", "act", "settings", "meetings/join", "call-connector", "phone-call", "place-call", "phone-call/owner"]) expect(asksFirst({ path: `/api/internal/${path}`, method: "POST", tool: "any" }), path).toBe(false);
  });

  it("is any tool that writes, one not known here included; a read, a search or a word in the conversation is none", () => {
    for (const tool of ["memory_update", "memory_log", "message_person", "message_user", "send_prompt", "vm_exec", "save_team_memory", "skill_manage", "a_tool_made_tomorrow"]) expect(asksFirst({ path: "/api/internal/any", method: "POST", tool }), tool).toBe(true);
    for (const tool of [...READ_ONLY_AGENT_TOOL_NAMES, WEB_SEARCH_TOOL_NAME, "sagax_help", "progress_update", "show_widget"]) expect(asksFirst({ path: "/api/internal/any", method: "POST", tool }), tool).toBe(false);
  });

  it.each<[tool: string, route: string, free: Array<Record<string, unknown>>, asked: Array<Record<string, unknown>>]>([
    ["event_subscriptions", "event-subscriptions", [{}, { action: "list" }, { action: " " }],
      [{ action: "create" }, { action: "delete", subscriptionId: "s-1" }, { action: "test", subscriptionId: "s-1" }, { action: "something" }]],
    ["bridge_claim", "grok-bridge", [{ tool: "bridge_list_leases" }],
      [{ tool: "bridge_claim", args: { job_key: "digest" } }, { tool: "bridge_release", args: { job_key: "digest" } }, { tool: "grok_send" }, {}]],
    // the server would read that address again and again; what it does then is a follow-up
    ["wait_until", "waits", [{ label: "Ten", kind: "time_reached", at: "2030-01-01T10:00:00Z" }, { label: "Osprey", kind: "bot_idle", bot: "Osprey", follow_up: null }],
      [{ label: "Ten", kind: "time_reached", at: "2030-01-01T10:00:00Z", follow_up: "File it." }, { label: "The page", kind: "url_contains", url: "https://example.com/?q=1", text: "ok" }]],
    ["cancel_wait", "waits/cancel", [], [{ id: "w1" }]],
    ["task_list", "task-list", [{ action: "list" }], [{ action: "add", title: "Pay Acme" }, { action: "complete", task_id: "t1" }, {}]],
    // an app that can call a connector, the bot or shared data acts on a press, with no card at Full access
    ["show_html", "options-card", [{ tool: "show_html", html: "<b>Hi</b>" }, { tool: "show_html", html: "<b>Hi</b>", uses: [] }],
      [{ tool: "show_html", html: "<b>Hi</b>", uses: ["books:pay_supplier"] }, { tool: "show_html", html: '<script type="application/Sagax-capabilities+json">{"connectors":{"books":["pay_supplier"]}}</script>' }]],
    ["update_html", "options-card", [{ tool: "update_html", app_id: "a", html: "<b>Hi</b>" }], [{ tool: "update_html", app_id: "a", html: "<b>Hi</b>", uses: ["bot"] }]],
  ])("%s says by what it is asked whether it acts", (tool, route, free, asked) => {
    for (const body of free) expect(asksFirst({ path: `/api/internal/${route}`, method: "POST", tool, body }), JSON.stringify(body)).toBe(false);
    for (const body of asked) expect(asksFirst({ path: `/api/internal/${route}`, method: "POST", tool, body }), JSON.stringify(body)).toBe(true);
  });

  it("shows what is asked whole, waits, and goes on once allowed", async () => {
    const h = harness();
    const { refused } = h.ask("/api/internal/delegate-bot", { fromBotId: "bot-1", fromThreadId: "t-1", toBotId: "bot-2", message: "Close ticket 123." }, "delegate_bot");
    await vi.waitFor(() => expect(h.cards).toHaveLength(1));
    expect(h.cards[0]).toMatchObject({ threadId: "t-1", botId: "bot-1", tool: "agents__delegate_bot", proposed: { tool: "agents__delegate_bot", input: { toBotId: "bot-2", message: "Close ticket 123." } } });
    expect(h.cards[0]!.summary).toContain("Close ticket 123.");
    expect(JSON.parse(h.cards[0]!.toolInput)).not.toHaveProperty("fromThreadId");
    h.answers("allow");
    expect(await refused).toBe("allowed");
  });

  it("the yes is read while that request is served, for that conversation, and not by what it leaves at work", async () => {
    const seen: Record<string, boolean> = {};
    let later = Promise.resolve();
    const serves = async () => {
      const res = new EventEmitter();
      await Promise.resolve();
      goOnAnswered("t-1", res);
      await Promise.resolve();
      seen.during = answeredInApp("t-1");
      seen.elsewhere = answeredInApp("t-2");
      later = new Promise<void>((resolve) => { setTimeout(() => { seen.after = answeredInApp("t-1"); resolve(); }, 5); });
      res.emit("close");
    };
    await serves();
    await later;
    expect(seen).toEqual({ during: true, elsewhere: false, after: false });
    expect(answeredInApp("t-1"), "another request").toBe(false);
  });

  it("an agent made for a task is put away on this card, and at once on the person's own words", () => {
    const host = (typed: boolean, archived = false) => ({
      store: { bot: (id: string) => ({ id, name: "Helper", ...(id === "bot-9" ? { temporary: archived ? { archived: {} } : {} } : {}) }), messagesFor: () => [{ id: "m-1", ...(typed ? { typed } : { unproven: true }) }], taskByThread: () => undefined, setTaskActivity: () => {} },
      directRequestOwners: new Map([["t-1", { messageId: "m-1" }]]), botmailConfined: { asks: () => true },
      approvalOwnerId: () => "pr_ada", languageOfPerson: () => "en", serverApprovalWords: () => ENGLISH_WORDS, confirmHeldCard: async () => "deny",
    });
    const put = (of: Record<string, unknown>, body: Record<string, unknown>) => unprovenActionRefusal(of, { capability: { kind: "agents", botId: "bot-1", threadId: "t-1", generation: "g-1" }, headers: { [AGENT_TOOL_CALL_HEADER]: `call-${++calls}` }, path: "/api/internal/settings", method: "POST", body });
    const away = { action: "set", key: "bot.hidden", target: "bot-9", value: true };
    return Promise.all([
      expect(put(host(false), away)).resolves.toMatchObject({ status: 403, body: { code: "unproven_not_allowed" } }),
      expect(put(host(false), { ...away, key: "bot.delete" })).resolves.toMatchObject({ status: 403 }),
      expect(put(host(true), away)).resolves.toBeNull(),
      // any other setting has its own card
      expect(put(host(false), { ...away, target: "bot-2" })).resolves.toBeNull(),
      expect(put(host(false), { ...away, key: "bot.title", value: "Clerk" })).resolves.toBeNull(),
      expect(put(host(false), { ...away, action: "get" })).resolves.toBeNull(),
      expect(put(host(false, true), away)).resolves.toBeNull(),
    ]);
  });

  it("a no and an unanswered card say so, and nothing runs", async () => {
    for (const [value, error] of [["deny", UNPROVEN_DENIED], ["timeout", UNPROVEN_UNANSWERED]] as const) {
      const h = harness();
      const { refused } = h.ask("/api/internal/memory", { action: "add", text: "x" }, "memory_update");
      await vi.waitFor(() => expect(h.cards).toHaveLength(1));
      h.answers(value);
      expect(await refused).toEqual({ status: 403, body: { error, code: "unproven_not_allowed" } });
    }
  });

  it("one call of a tool is one card, however many routes it reaches and however long the person takes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const h = harness();
    const first = h.ask("/api/internal/threads", { title: "Digest", message: "Read it." }, "start_thread");
    await vi.advanceTimersByTimeAsync(100_000);
    expect(await first.refused).toMatchObject({ status: APPROVAL_WAITING_STATUS, body: { code: APPROVAL_WAITING_CODE } });
    const again = h.ask("/api/internal/threads", { title: "Digest", message: "Read it." }, "start_thread", first.id);
    h.answers("allow");
    expect(await again.refused).toBe("allowed");
    expect(await h.ask("/api/internal/thread-title", { title: "Digest" }, "start_thread", first.id).refused).toBe("allowed");
    expect(h.cards).toHaveLength(1);
  });
});

describe("a call, a line to a colleague and a file of the server in a turn something from outside woke", () => {
  /** `outside`: such a turn; `text`: one a text started; `ended`: that turn is over. */
  function reach(threadId: string, state: { outside?: boolean; text?: boolean; ended?: boolean; level?: string } = {}) {
    const { cards, host, answers } = harness();
    Object.assign(host, {
      botmailConfined: { reachAsks: () => state.outside !== false, cards: () => state.text === true }, sourceApprovalMode: () => state.level ?? "full",
      activeInternalGenerationByThread: { get: () => (state.ended ? "g-2" : "g-1") }, internalCapabilityIsActive: () => !state.ended,
      personDisplayName: () => "Ben", principals: { byId: () => ({}) },
    });
    const turn = { botId: "bot-1", threadId, generation: "g-1" };
    return { cards, answers, calls: (objective: string, unasked = true) => callAnswer(host, turn, { tool: "place_phone_call", to: "+15145550142", objective }, unasked),
      posts: (path: string, body: Record<string, unknown>) => reachOutAnswer(host, { capability: { kind: "agents", ...turn }, headers: { [AGENT_TOOL_CALL_HEADER]: `call-${++calls}` }, path, method: "POST", body }, { confined: false, asksInApp: false }),
      itself: (tool: string, args: unknown) => callAsksItself(host, threadId, tool, args) };
  }
  const NO = { status: 403, body: { error: UNPROVEN_DENIED, code: "unproven_not_allowed" } };

  it("a call is one card however it is asked for; her no holds for that call, and one yes is one call", async () => {
    const h = reach("t-one");
    const [first, second] = [h.calls("Say hello."), h.calls("Say hello.")];
    await vi.waitFor(() => expect(h.cards).toHaveLength(1));
    expect(h.cards[0]).toMatchObject({ tool: "place_phone_call", heldCode: "approval.held.confined", summary: "+15145550142: Say hello.", ruleDescription: "Place a phone call, +15145550142: Say hello", proposed: { tool: "place_phone_call", input: { to: "+15145550142", objective: "Say hello." } } });
    h.answers("deny");
    expect([await first, await second, await h.calls("Say hello.")]).toEqual([NO, NO, NO]);
    const both = [h.calls("Say goodbye."), h.calls("Say goodbye.")];
    await vi.waitFor(() => expect(h.cards).toHaveLength(2));
    h.answers("allow");
    expect([await both[0], await both[1]]).toEqual(["allowed", expect.objectContaining({ status: 409 })]);
    void h.calls("Say goodbye.");
    await vi.waitFor(() => expect(h.cards, "asked again the next time").toHaveLength(3));
  });

  it("nothing is asked of her own turn, nor of a call that has its own card; a text's is asked at every level; a turn that is over places nothing", async () => {
    expect(await reach("t-own", { outside: false }).calls("Say hello.")).toBeNull();
    expect(await reach("t-card").calls("Say hello.", false)).toBeNull();
    const text = reach("t-text", { text: true });
    const asked = text.calls("Say hello.", false);
    await vi.waitFor(() => expect(text.cards).toHaveLength(1));
    text.answers("allow");
    expect(await asked).toBe("allowed");
    const over = reach("t-over", { ended: true });
    const late = over.calls("Say hello.");
    await vi.waitFor(() => expect(over.cards).toHaveLength(1));
    over.answers("allow");
    expect(await late).toMatchObject({ status: 401 });
  });

  it("the engine's own ask of the connector's call goes on in such a turn only, and never for another tool or a dry run", () => {
    const h = reach("t-engine");
    expect(h.itself("mcp__perspicax__voice_call", { to: "+15145550142" })).toBe(true);
    expect(h.itself("mcp__perspicax__call_tool", { name: "voice_call", arguments: {} })).toBe(true);
    expect(h.itself("mcp__perspicax__voice_sms", {})).toBe(false);
    expect(h.itself("mcp__perspicax__voice_call", { _dry_run: true })).toBe(false);
    expect(reach("t-own-engine", { outside: false }).itself("mcp__perspicax__voice_call", {})).toBe(false);
  });

  it("two people of one name are two requests, and a room says its name", async () => {
    const h = reach("t-names");
    const first = h.posts("/api/internal/message-person", { principalId: "pr_1", message: "Hi." });
    await vi.waitFor(() => expect(h.cards).toHaveLength(1));
    h.answers("deny");
    expect(await first).toEqual(NO);
    void h.posts("/api/internal/message-person", { principalId: "pr_2", message: "Hi." });
    await vi.waitFor(() => expect(h.cards).toHaveLength(2));
    void h.posts("/api/internal/post-to-room", { room: "Launch", message: "Ready.", group_id: "g" });
    void h.posts("/api/internal/post-to-room", { room: "Launch", message: "Ready.", group_id: "g" });
    await vi.waitFor(() => expect(h.cards).toHaveLength(3));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.cards, "two calls of the tool, one card").toHaveLength(3);
    expect(h.cards[2]).toMatchObject({ tool: "post_to_room", summary: "Launch: Ready.", proposed: { input: { group_id: "g" } } });
    expect(h.cards[2]!.toolInput, "no id is shown").not.toContain("group_id");
    expect(await reach("t-level", { level: "ask" }).posts("/api/internal/post-to-room", { room: "Launch", message: "Ready." })).toBeNull();
  });
});
