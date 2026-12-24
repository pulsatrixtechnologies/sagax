// @vitest-environment happy-dom
// The approval card states of #10168: the settled line after Always allow,
// the rule card in the app's language, the folder-wide answer that wraps, the
// lone separator dot and the focus after an answer.
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { loadLocale } from "@/lib/i18n";
import { BotEditorStore, type Message, type useStore } from "@/state/store";
import { ruleCardCopy, type RuleRequestCardData } from "../../shared/rule-request";
import type { WidgetRoot } from "../../shared/widget";
import { ApprovalCard } from "./ApprovalCard";
import { ApprovalHeading } from "./ApprovalParts";
import { WidgetMessage } from "./widget/WidgetMessage";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@/lib/use-owner-or-admin", () => ({ useOwnerOrAdmin: () => true }));
vi.mock("@/lib/org-approval-policy", () => ({
  useOrgApprovalPolicy: () => ({ alwaysAllow: true, orgRules: 0 }),
  noteOrgAlwaysAllowOff: () => {},
}));

const dispatch = vi.fn();
const store = { state: { bots: [] }, dispatch, flushBotPatches: vi.fn(async () => null) } as unknown as ReturnType<typeof useStore>;
const bot = { id: "bot-orla", name: "Orla" };
let host: HTMLDivElement;
let composer: HTMLTextAreaElement;
let root: Root;
const show = (child: ReactElement) => act(() => root.render(createElement(BotEditorStore, { value: store, children: child })));
const card = (over: Record<string, unknown>) => ({
  id: "m1", role: "bot", kind: "options", at: 1,
  card: { title: "Approval needed", subtitle: "", options: ["Allow", "Deny"], requestId: "r1", ...over },
}) as unknown as Message;
const approval = (message: Message) => createElement(ApprovalCard, { threadId: "t1", bot, message, inline: { bot } });

beforeEach(() => {
  dispatch.mockReset();
  host = document.createElement("div");
  const box = document.createElement("div");
  box.dataset.tour = "composer";
  composer = document.createElement("textarea");
  box.append(composer);
  document.body.append(host, box);
  root = createRoot(host);
  vi.stubGlobal("requestAnimationFrame", (run: FrameRequestCallback) => { run(0); return 1; });
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ""; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const COMMAND = "rm -rf build && npm run deploy -- --target staging";

it("shows the whole command after Always allow and never says it ran", () => {
  show(approval(card({
    tool: "Bash", toolInput: JSON.stringify({ command: COMMAND }), answered: "allow",
    ruleSaved: { id: "rule-1", behavior: "allow", description: "Run rm" },
  })));
  const receipt = host.querySelector("[data-approval-receipt='quiet']")!;
  expect(receipt.querySelector("[data-approval-command]")?.textContent).toBe(COMMAND);
  expect(receipt.textContent).not.toContain("Ran a command");
});

describe("the approval rule card in French", () => {
  beforeAll(async () => { await loadLocale("fr"); });
  afterAll(async () => { await loadLocale("en"); });

  const sentence = "lire les fichiers de Documents et en faire un résumé pour la réunion du lundi";
  const request: RuleRequestCardData = {
    version: 1, requestId: "r1", botId: bot.id, threadId: "t1", ownerId: "person", scopeBotId: bot.id, scopeBotName: bot.name,
    createdAt: 1, reason: "Trois lectures permises cette semaine.", sentence,
    operation: { action: "add", when: sentence, behavior: "allow", botId: bot.id },
  };
  const copy = ruleCardCopy({ action: "add", sentence, behavior: "allow", scopeBotName: bot.name, allBots: false, reason: request.reason });
  const rule = (over: Record<string, unknown> = {}) => card({ title: copy.title, subtitle: copy.detail, options: ["Confirm", "Cancel"], tool: "propose_rule", ruleRequest: request, ...over });

  it("reads whole and in French while it waits", () => {
    show(approval(rule()));
    const lines = [...host.querySelectorAll("[data-proposal-rule-line]")].map((line) => line.textContent);
    expect(lines).toContain(`Quand Orla veut : ${sentence}`);
    expect(lines).toContain("Elle doit : Autoriser automatiquement");
    expect(host.textContent).toContain("Ajouter cette règle d'approbation ?");
    expect(host.textContent).not.toMatch(/Add this approval rule|When Orla wants to|Confirm saves/);
  });

  it("names what the rule covers on its settled line, with no English", () => {
    show(approval(rule({ answered: "allow" })));
    const receipt = host.querySelector("[data-testid='proposal-receipt']")!;
    expect(receipt.textContent).toContain(sentence);
    expect(receipt.textContent).not.toMatch(/Add this approval rule|Why:/);
  });
});

it("lets the folder-wide Always allow label wrap inside the card", () => {
  show(approval(card({
    tool: "Write", toolInput: '{"file_path":"/work/a.md"}',
    ownerRule: { tool: "Write", scope: { path: "/work/a.md" }, description: "Edit this file" },
    ownerRuleFolder: { tool: "Write", scope: { folder: "/work" }, description: "Edit the folder", writes: true },
  })));
  const folder = host.querySelector("[data-always-allow-folder]")!;
  expect(folder.className).not.toContain("whitespace-nowrap");
  expect(folder.className).toContain("max-w-full");
});

it("keeps the mark of an applied change with its words", () => {
  show(approval(card({
    tool: "propose_model", answered: "allow", autoApplied: true,
    modelRequest: { version: 1, requestId: "r1", botId: bot.id, threadId: "t1", targetBotId: bot.id, targetName: bot.name, selection: { instanceId: "claude", model: "claude-sonnet-5-6" }, createdAt: 1 },
  })));
  const mark = host.querySelector("[data-applied-change] svg")!;
  // the mark and its words are one group, apart from Undo
  expect(mark.parentElement?.textContent).toContain("claude-sonnet-5-6");
  expect(mark.parentElement?.querySelector("button")).toBeNull();
});

it("drops the separator dot when the line folds under the risk chip", () => {
  const top = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-approval-line") ? 22 : 0;
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(18);
  show(createElement(ApprovalHeading, { title: "Run a command", risk: "execute", summary: "npm run release" }));
  expect(host.querySelector("[data-approval-summary]")?.textContent).not.toContain("·");
  act(() => root.render(null));
  top.mockReturnValue(1);
  show(createElement(ApprovalHeading, { title: "Run a command", risk: "execute", summary: "npm run release" }));
  expect(host.querySelector("[data-approval-summary]")?.textContent).toContain("·");
});

it("hands the focus to the composer once an approval is answered", () => {
  show(approval(card({ tool: "Bash", toolInput: '{"command":"ls"}', allowSession: true })));
  const deny = host.querySelector<HTMLButtonElement>("[data-decision='deny']")!;
  deny.focus();
  act(() => deny.click());
  expect(document.activeElement).toBe(composer);
});

it("keeps the focus on the quiz after an answer from the keyboard", async () => {
  const questions = [{ question: "Largest ocean?", options: ["Atlantic", "Pacific"] }, { question: "Smallest continent?", options: ["Europe", "Australia"] }];
  const quiz = (state: Record<string, unknown>) => createElement(WidgetMessage, { botId: "scout", threadId: "t1", message: {
    id: "q1", role: "bot", kind: "text", at: 1, text: "fallback",
    widget: { v: 1, root: { type: "Card", presentation: "quiz", title: "Geography", questions, step: 0, answers: [], ...state } as unknown as WidgetRoot },
  } as Message });
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true })));
  show(quiz({}));
  const first = host.querySelector<HTMLButtonElement>("[data-ask-choice]")!;
  first.focus();
  await act(async () => { first.click(); });
  show(quiz({ answers: [{ choice: 0, right: 1, correct: false }] }));
  expect(document.activeElement).toBe(host.querySelector("[data-quiz-next]"));
});
