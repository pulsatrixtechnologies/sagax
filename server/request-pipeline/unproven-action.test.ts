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
import { asksFirst, unprovenActionRefusal, UNPROVEN_DENIED, UNPROVEN_UNANSWERED } from "./unproven-action.ts";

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
  return { cards, ask, answers: (value: "allow" | "deny" | "timeout") => answer(value) };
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
    for (const path of ["routine-requests", "profile-requests", "model-requests", "rule-requests", "act", "settings", "meetings/join", "call-connector"]) expect(asksFirst({ path: `/api/internal/${path}`, method: "POST", tool: "any" }), path).toBe(false);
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
