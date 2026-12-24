// @vitest-environment happy-dom
// Heavy mode in the chat (#4901, #5089): the row while the experts work,
// after, Auto's one line, and the Thoughts panel it opens. Every expert is
// the conversation's bot, drawn by BotAvatar (a stand-in here that says which
// bot it drew); the real avatars are HeavyExperts.mascot.dom.test.ts, a
// shape's division HeavyDivision.dom.test.ts.
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { setLocale } from "@/lib/i18n";
import { closeThoughts, openThoughts, useOpenThoughts } from "@/lib/thoughts-panel";
import { isToolStep, statusActivity } from "@/lib/activity-runs";
import type { Message } from "@/state/store";
import type { HeavyTeamLine } from "../../shared/heavy-team";

vi.mock("./Avatar", () => ({
  BotAvatar: (props: { bot: { name?: string; color: string }; state?: string; animated?: boolean }) => ({ $$typeof: Symbol.for("react.transitional.element"), type: "span", key: null, ref: null, props: { "data-avatar-bot": `${props.bot.name}/${props.bot.color}`, "data-avatar-state": props.state, "data-avatar-animated": String(props.animated) }, _owner: null, _store: {} }),
}));

const { HeavyLeaderContext, HeavyTeamRow: Row } = await import("./HeavyTeamRow");
const { ThoughtsPanel, ThoughtsPanelHost } = await import("./ThoughtsPanel");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** The conversation's bot: a brown character, as the owner's (M-20261127-178). */
const BOT = { name: "Ada", color: "brown" as const, mascotLook: { character: "shiba" as const } };
/** The row as the chat draws it: under its conversation's bot. */
const HeavyTeamRow = (props: Parameters<typeof Row>[0]): ReactNode => createElement(HeavyLeaderContext, { value: BOT }, createElement(Row, props));

const T0 = 1_000_000;
const line = (over: Partial<HeavyTeamLine> = {}): HeavyTeamLine => ({
  phase: "agents",
  startedAt: T0,
  updatedAt: T0 + 6_000,
  maxRounds: 5,
  rounds: [{ n: 1, kind: "propose", startedAt: T0 + 1_000 }],
  agents: [
    { n: 1, persona: "Skeptic", engineLabel: "ada@example.com", modelLabel: "Claude Opus 5.5", status: "working", messages: [], live: "Weighing the cutover window against the backup", speaking: true },
    { n: 2, persona: "Security", engineLabel: "OpenAI", modelLabel: "GPT-6 Astra", status: "working", messages: ["The rollback plan is the real risk."] },
    { n: 3, persona: "Cost", engineLabel: "Grok", modelLabel: "Grok 4.7", status: "working", messages: [] },
  ],
  leader: { engineLabel: "OpenAI", modelLabel: "GPT-6 Astra", steps: [{ kind: "planned", at: T0 }, { kind: "sent", at: T0 }, { kind: "processing", at: T0 }] },
  ...over,
});
const critique = (): HeavyTeamLine => line({
  rounds: [{ n: 1, kind: "propose", startedAt: T0 + 1_000, endedAt: T0 + 3_000 }, { n: 2, kind: "critique", startedAt: T0 + 3_000 }],
});
const message = (team: HeavyTeamLine, id = "m1"): Message => ({ id, at: T0, role: "bot", kind: "activity", tool: { name: "Team of Experts", ok: true, team } } as Message);

let host: HTMLDivElement;
let root: Root;
const render = (node: ReturnType<typeof createElement>) => act(() => root.render(node));
const $ = (selector: string) => host.querySelector<HTMLElement>(selector);
const $$ = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
const click = (target: Element) => act(() => { target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(T0 + 6_000);
  setLocale("en");
  closeThoughts();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("a Heavy run while the experts work", () => {
  it("keeps the experts' pile against the header while they work: the conversation's bot once per expert, no colour of its own", () => {
    render(createElement(HeavyTeamRow, { message: message(critique()), busy: true }));
    expect($$("[data-heavy-open] [data-avatar-bot]").map((avatar) => avatar.dataset.avatarBot)).toEqual(["Ada/brown", "Ada/brown", "Ada/brown"]);
    expect($("[data-heavy-division]")).toBeNull();
    expect($("[data-heavy-pile]")!.nextElementSibling).toBe($("[data-heavy-header]"));
  });

  it("keeps the pile alive while they work, the one speaking at work, as the orbit drew them; still once the run is over", () => {
    render(createElement(HeavyTeamRow, { message: message(critique()), busy: true }));
    expect($$("[data-avatar-bot]").map((avatar) => [avatar.dataset.avatarState, avatar.dataset.avatarAnimated])).toEqual([["thinking", "true"], ["idle", "true"], ["idle", "true"]]);
    render(createElement(HeavyTeamRow, { message: message(line({ phase: "done", thoughtEndedAt: T0 + 6_000 })), busy: false }));
    expect($$("[data-avatar-bot]").map((avatar) => [avatar.dataset.avatarState, avatar.dataset.avatarAnimated])).toEqual([["idle", "false"], ["idle", "false"], ["idle", "false"]]);
  });

  it("dims an expert that failed mid-run, in the pile and in the preview", () => {
    const failed = line({ rounds: critique().rounds, agents: line().agents.map((agent) => (agent.n === 2 ? { ...agent, status: "failed" as const } : agent)) });
    render(createElement(HeavyTeamRow, { message: message(failed), busy: true }));
    expect($$("[data-heavy-expert-avatar]").map((expert) => expert.hasAttribute("data-heavy-failed"))).toEqual([false, true, false]);
    expect(($("[data-heavy-expert-avatar='2'] > span") as HTMLElement).style.opacity).toBe("0.45");
    expect($("[data-heavy-agent='2']")!.textContent).toBe("Expert 2 · SecurityDid not finish · The rollback plan is the real risk.");
  });

  it("while the leader picks the team the row shows the bot itself, as the orbit's centre did", () => {
    render(createElement(HeavyTeamRow, { message: message(line({ phase: "planning", agents: [], rounds: [] })), busy: true }));
    expect($("[data-heavy-leader-avatar] [data-avatar-bot]")!.dataset.avatarBot).toBe("Ada/brown");
  });

  it("without a bot to duplicate it draws no avatar at all: never an owl or a generic shape", () => {
    render(createElement(Row, { message: message(critique()), busy: true }));
    expect($("[data-heavy-open] [data-avatar-bot]")).toBeNull();
    expect($("[data-heavy-header]")!.textContent).toBe("Experts critiquing · round 2 of 5 · 6 s");
  });

  it("says what the experts do in the round, the round and the seconds, and a live preview of the exchange", () => {
    render(createElement(HeavyTeamRow, { message: message(critique()), busy: true }));
    expect($("[data-heavy-header]")!.textContent).toBe("Experts critiquing · round 2 of 5 · 6 s");
    expect($$("[data-heavy-agent]").map((row) => row.textContent)).toEqual([
      "Expert 1 · SkepticWeighing the cutover window against the backup",
      "Expert 2 · SecurityThe rollback plan is the real risk.",
      "Expert 3 · CostThinking…",
    ]);
    expect($("[data-heavy-leader]")!.textContent).toBe("LeaderExperts working…");
  });

  it("while the leader picks the team, says so", () => {
    render(createElement(HeavyTeamRow, { message: message(line({ phase: "planning", agents: [], rounds: [], leader: { engineLabel: "x", modelLabel: "y", steps: [] } })), busy: true }));
    expect($("[data-heavy-header]")!.textContent).toBe("Leader picking the team · 6 s");
  });

  it("counts on, a second at a time", () => {
    render(createElement(HeavyTeamRow, { message: message(line()), busy: true }));
    act(() => { vi.advanceTimersByTime(3_000); });
    expect($("[data-heavy-header]")!.textContent).toBe("Experts proposing · round 1 of 5 · 9 s");
  });

  it("between two rounds says they think, with the round that just ended", () => {
    render(createElement(HeavyTeamRow, { message: message(line({ rounds: [{ n: 1, kind: "propose", startedAt: T0 + 1_000, endedAt: T0 + 5_000 }] })), busy: true }));
    expect($("[data-heavy-header]")!.textContent).toBe("Experts thinking · round 1 of 5 · 6 s");
  });

  it("a run nobody patches any more, in a chat that no longer works, reads as stopped", () => {
    render(createElement(HeavyTeamRow, { message: message(line()), busy: false }));
    expect($("[data-heavy-header]")!.textContent).toBe("Stopped after 6 s");
    expect($("[data-heavy-preview]")).toBeNull();
  });

  it("says in one line that Auto chose Heavy on its own", () => {
    render(createElement(HeavyTeamRow, { message: message(line({ auto: "risky" })), busy: true }));
    expect($("[data-heavy-auto]")!.textContent).toBe("Auto chose Heavy: a risky task.");
  });
});

describe("agreement and after", () => {
  const agreed = (phase: "leader" | "done") => line({
    phase, outcome: "agreed", thoughtEndedAt: T0 + 8_000, updatedAt: T0 + 9_000,
    rounds: [{ n: 1, kind: "propose", startedAt: T0, endedAt: T0 + 3_000 }, { n: 2, kind: "critique", startedAt: T0 + 3_000, endedAt: T0 + 8_000, agreed: true }],
    agents: line().agents.map((agent) => ({ ...agent, status: "done" as const, live: undefined, speaking: undefined, agrees: true, messages: ["Plan.", "Agreed."] })),
  });

  it("is then one quiet line: Thought for 8 s and how it ended, no preview", () => {
    render(createElement(HeavyTeamRow, { message: message(agreed("done")), busy: false }));
    expect($("[data-heavy-header]")!.textContent).toBe("Thought for 8 s");
    expect($("[data-heavy-outcome]")!.textContent).toBe("· agreed in round 2");
    expect($("[data-heavy-preview]")).toBeNull();
    expect($$("[data-avatar-bot]").map((avatar) => avatar.dataset.avatarBot)).toEqual(["Ada/brown", "Ada/brown", "Ada/brown"]);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect($("[data-heavy-header]")!.textContent).toBe("Thought for 8 s");
  });

  it("without agreement says the leader decided", () => {
    render(createElement(HeavyTeamRow, { message: message(line({ phase: "done", outcome: "decided", thoughtEndedAt: T0 + 8_000, rounds: [1, 2, 3, 4, 5].map((n) => ({ n, kind: n === 1 ? "propose" as const : "critique" as const, startedAt: T0, endedAt: T0 })) })), busy: false }));
    expect($("[data-heavy-outcome]")!.textContent).toBe("· no agreement after 5 rounds, the leader decided");
  });

  it("opens the Thoughts panel, and closes it again", () => {
    function Probe() {
      const id = useOpenThoughts();
      return createElement("span", { "data-open-id": id ?? "none" });
    }
    render(createElement("div", null, createElement(HeavyTeamRow, { message: message(agreed("done"), "run-7"), busy: false }), createElement(Probe)));
    const open = $("[data-heavy-open]")!;
    expect(open.getAttribute("aria-expanded")).toBe("false");
    expect(open.getAttribute("aria-label")).toBe("Thought for 8 s. Open the Thoughts panel");
    click(open);
    expect($("[data-open-id]")!.dataset.openId).toBe("run-7");
    click($("[data-heavy-open]")!);
    expect($("[data-open-id]")!.dataset.openId).toBe("none");
  });
});

describe("the row is a status row of the transcript", () => {
  it("is drawn on its own, never folded into a stretch of tool steps", () => {
    const row = message(line());
    expect(statusActivity(row)).toEqual({ kind: "team", text: "Team of Experts" });
    expect(isToolStep(row)).toBe(false);
  });
});

describe("the Thoughts panel", () => {
  it("shows the leader's steps, how it ended with what is still disputed, then every expert with its persona and seat", () => {
    const decided = line({
      phase: "done", outcome: "decided", disagreements: ["who owns the cutover", "export first"],
      rounds: [1, 2, 3, 4, 5].map((n) => ({ n, kind: n === 1 ? "propose" as const : "critique" as const, startedAt: T0, endedAt: T0 })),
      leader: { engineLabel: "OpenAI", modelLabel: "GPT-6 Astra", steps: [{ kind: "planned", at: T0 }, { kind: "sent", at: T0 }, { kind: "processing", at: T0 + 1_000 }, { kind: "decided", at: T0 + 8_000, round: 5 }, { kind: "writing", at: T0 + 8_000 }] },
      agents: line().agents.map((agent) => ({ ...agent, status: "done" as const, live: undefined, speaking: undefined, messages: ["Plan.", "Critique."], agrees: agent.n !== 2 })),
    });
    render(createElement(ThoughtsPanel, { line: decided, running: false, onClose: () => {} }));
    expect($("[data-thoughts-panel]")!.getAttribute("aria-label")).toBe("Thoughts");
    expect($$("[data-thoughts-step]").map((step) => step.textContent)).toEqual(["0 sPicked the team", "0 sSent to the experts", "1 sExperts working…", "8 sNo agreement after round 5: deciding", "8 sWriting the plan and acting"]);
    expect($("[data-thoughts-outcome]")!.textContent).toBe("no agreement after 5 rounds, the leader decided");
    expect($$("[data-thoughts-disputes] li").map((li) => li.textContent)).toEqual(["who owns the cutover", "export first"]);
    expect($("[data-thoughts-agent='1'] button")!.textContent).toContain("Expert 1 · Skeptic");
    expect($("[data-thoughts-agent='1'] button")!.textContent).toContain("Claude Opus 5.5 · ada@example.com");
    expect($("[data-thoughts-agent='2'] [data-thoughts-status]")!.textContent).toBe("Disagrees");
    expect($("[data-thoughts-agent='1'] [data-thoughts-status]")!.textContent).toBe("Agrees");
  });

  it("each expert opens on its own, one message per round", () => {
    render(createElement(ThoughtsPanel, { line: line({ phase: "done", agents: line().agents.map((agent) => ({ ...agent, status: "done" as const, live: undefined, messages: ["One.", "Two."] })) }), running: false, onClose: () => {} }));
    expect($$("[data-thoughts-messages]")).toHaveLength(0);
    click($("[data-thoughts-agent='2'] button")!);
    expect($$("[data-thoughts-agent='2'] [data-thoughts-round]").map((round) => round.textContent)).toEqual(["Round 1One.", "Round 2Two."]);
    click($("[data-thoughts-agent='2'] button")!);
    expect($("[data-thoughts-agent='2'] [data-thoughts-messages]")).toBeNull();
  });

  it("names an expert that did not finish, with why", () => {
    const failed = line({ agents: line().agents.map((agent, index) => (index === 1 ? { ...agent, status: "failed" as const, messages: [], error: "engine refused" } : agent)) });
    render(createElement(ThoughtsPanel, { line: failed, running: false, onClose: () => {} }));
    expect($("[data-thoughts-agent='2'] [data-thoughts-status]")!.textContent).toBe("Did not finish");
    expect($("[data-thoughts-agent='2'] [data-thoughts-preview]")!.textContent).toBe("engine refused");
  });

  // M-20261123-040: the capture read "failed (HTTP 403)" and "Did not finish"
  const refused = (): HeavyTeamLine => line({
    phase: "done",
    agents: line().agents.map((agent, index) => ({ ...agent, status: "done" as const, live: undefined, speaking: undefined, messages: ["A plan."], ...(index === 1 ? { engineLabel: "OpenRouter", modelLabel: "Nemotron 3 Ultra" } : {}) })),
    refusals: [
      { n: 2, persona: "Security", engineLabel: "OpenRouter", modelLabel: "Qwen3-Coder", cause: "access", status: 403, detail: "This model is not available on your plan", replacedBy: { engineLabel: "OpenRouter", modelLabel: "Nemotron 3 Ultra" } },
      { n: 4, persona: "Cost", engineLabel: "Cline", modelLabel: "Kimi K3", cause: "credits" },
    ],
  });

  it("says which model refused, the real cause, and the seat its expert took, in the person's language", () => {
    render(createElement(ThoughtsPanel, { line: refused(), running: false, onClose: () => {} }));
    expect($$("[data-thoughts-refusal]").map((row) => row.textContent)).toEqual([
      "Qwen3-Coder on OpenRouter refused: this account may not use it (HTTP 403). Expert 2 · Security went on with Nemotron 3 Ultra.OpenRouter says: “This model is not available on your plan”",
      "Kimi K3 on Cline refused: the account is out of credits. No other model was free, so Expert 4 · Cost left the team.",
    ]);
    // the expert that moved is one of the team, on its new seat, and did finish
    expect($("[data-thoughts-agent='2'] [data-thoughts-status]")!.textContent).toBe("Done");
    expect($("[data-thoughts-agent='2']")!.textContent).toContain("Nemotron 3 Ultra · OpenRouter");
    setLocale("fr");
    render(createElement(ThoughtsPanel, { line: refused(), running: false, onClose: () => {} }));
    expect($$("[data-thoughts-refusal]").map((row) => row.textContent)).toEqual([
      "Qwen3-Coder sur OpenRouter a refusé : ce compte n'y a pas accès (HTTP 403). Expert 2 · Security a continué avec Nemotron 3 Ultra.OpenRouter dit : « This model is not available on your plan »",
      "Kimi K3 sur Cline a refusé : le compte n'a plus de crédits. Aucun autre modèle n'était libre : Expert 4 · Cost a quitté l'équipe.",
    ]);
  });

  it("the row itself says it, without opening the panel", () => {
    render(createElement(HeavyTeamRow, { message: message(refused()), busy: false }));
    expect($$("[data-heavy-refusal]").map((row) => row.textContent)).toEqual([
      "Qwen3-Coder on OpenRouter refused: this account may not use it (HTTP 403). Expert 2 · Security went on with Nemotron 3 Ultra.",
      "Kimi K3 on Cline refused: the account is out of credits. No other model was free, so Expert 4 · Cost left the team.",
    ]);
    render(createElement(HeavyTeamRow, { message: message(line()), busy: true }));
    expect($("[data-heavy-refusals]")).toBeNull();
  });

  it("an expert that got no answer in time says so, never only that it did not finish", () => {
    const late = line({ agents: line().agents.map((agent, index) => (index === 1 ? { ...agent, status: "failed" as const, messages: [], cause: "timeout" as const } : agent)) });
    render(createElement(ThoughtsPanel, { line: late, running: false, onClose: () => {} }));
    expect($("[data-thoughts-agent='2'] [data-thoughts-status]")!.textContent).toBe("No answer in time");
    // the state is said once, by the status: the preview does not repeat it
    expect($("[data-thoughts-agent='2'] [data-thoughts-preview]")!.textContent).toBe("Did not finish");
  });

  it("closes from its button", () => {
    const onClose = vi.fn();
    render(createElement(ThoughtsPanel, { line: line(), running: true, onClose }));
    click($("[data-detail-panel-close]")!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("the panel's host", () => {
  it("draws the panel of the row that was opened, live, and goes with its message", () => {
    const first = message(line(), "run-1");
    render(createElement(ThoughtsPanelHost, { messages: [first], busy: true }));
    expect($("[data-thoughts-panel]")).toBeNull();
    act(() => openThoughts("run-1"));
    expect($("[data-thoughts-panel]")).not.toBeNull();
    render(createElement(ThoughtsPanelHost, { messages: [message(line({ agents: line().agents.map((agent) => ({ ...agent, live: "A newer thought" })) }), "run-1")], busy: true }));
    expect($("[data-thoughts-live]")!.textContent).toBe("A newer thought");
    render(createElement(ThoughtsPanelHost, { messages: [], busy: false }));
    expect($("[data-thoughts-panel]")).toBeNull();
  });

  it("draws every expert as the conversation's bot, the one still writing at work (M-20261127-178)", () => {
    act(() => openThoughts("run-2"));
    render(createElement(HeavyLeaderContext, { value: BOT }, createElement(ThoughtsPanelHost, { messages: [message(line(), "run-2")], busy: true })));
    expect($$("[data-thoughts-avatar] [data-avatar-bot]").map((avatar) => [avatar.dataset.avatarBot, avatar.dataset.avatarState])).toEqual([["Ada/brown", "thinking"], ["Ada/brown", "thinking"], ["Ada/brown", "thinking"]]);
  });
});
