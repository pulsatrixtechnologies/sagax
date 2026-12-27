// @vitest-environment happy-dom
// The approval card states of #10168: the settled line after Always allow,
// the rule card in the app's language, the folder-wide answer that wraps, the
// lone separator dot and the focus after an answer.
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { approvalLine } from "@/lib/approval-appearance";
import { positions } from "@/lib/compact-positions";
import { interfaceLayoutChoice } from "@/lib/interface-layout";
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

describe("secrets on an approval card", () => {
  // built at run time: a synthetic token, never a real one
  const token = "synthetic" + "0".repeat(24);
  const quoted = `export API_TOKEN="${token}" && ./deploy.sh`;
  const commands = [`curl -H "Authorization: Bearer ${token}" https://example.test`, `./deploy.sh --token ${token}`, quoted];
  const open = () => {
    for (let pass = 0; pass < 2; pass++) {
      for (const button of host.querySelectorAll<HTMLButtonElement>("button[aria-expanded='false']")) act(() => button.click());
    }
  };
  const everything = () => host.innerHTML;

  it.each(commands.flatMap((command) => [
    ["waiting", command, {}],
    ["settled after Always allow", command, { answered: "allow", ruleSaved: { id: "rule-1", behavior: "allow", description: `Run a command (${command})` } }],
    ["settled after Allow once", command, { answered: "allow" }],
    ["denied", command, { answered: "deny" }],
  ] as const))("never writes the token, %s: %s", (_state, command, over) => {
    show(approval(card({ tool: "Bash", subtitle: command, toolInput: JSON.stringify({ command }), ...over })));
    expect(everything()).not.toContain(token);
    open();
    expect(everything()).not.toContain(token);
    expect(everything()).toContain("redacted");
  });

  // #10714: the quoted command under the answer and the saved rule's
  // description read their mask in the app's language too; the raw
  // arguments block keeps the stored form
  it("shows the settled card's mask in the app's language, the raw arguments keep the stored form", async () => {
    await loadLocale("fr");
    try {
      const command = `./deploy.sh --token ${token} --target staging`;
      show(approval(card({
        tool: "Bash", subtitle: command, toolInput: JSON.stringify({ command }),
        answered: "allow",
        ruleSaved: { id: "rule-1", behavior: "allow", description: `Run a command (./deploy.sh --token «redacted 33 chars» --target staging)` },
      })));
      open();
      const html = everything();
      expect(html).not.toContain(token);
      expect(html).toContain("caractères masqués» --target staging) »");
      expect((html.match(/redacted 33 chars/g) ?? []).length).toBe(1);
    } finally {
      await loadLocale("en");
    }
  });

  it("keeps it out of a shortened line too", () => {
    const key = "sk-test-" + "a1B2".repeat(12);
    show(approval(card({ tool: "Bash", toolInput: JSON.stringify({ command: `deploy ${key}` }), answered: "allow" })));
    open();
    expect(everything()).not.toContain("a1B2");
  });
});

describe("the approval rule card in French", () => {
  beforeAll(async () => { await loadLocale("fr"); });
  afterAll(async () => { await loadLocale("en"); });

  const change = (action: string, answered?: string) => card({
    title: "Rules update", subtitle: "Change this bot's rules? · Alexandria", tool: "rules_update", answered,
    rulesChangeRequest: { action, requestedBy: "member", requestedByName: "Alexandria", set: "Atlas", oldText: "Avant", text: "Après" },
  });

  it.each([["append", "Ajouter la règle : Après"], ["replace", "Remplacer :\nAvant\npar :\nAprès"], ["remove", "Retirer : Avant"]])("shows the member's %s in the reader's language", (action, words) => {
    show(approval(change(action)));
    expect(host.textContent).toContain("Changer les règles de ce bot ?");
    expect(host.textContent).toContain("Alexandria");
    expect(host.textContent).toContain(words);
    expect(host.textContent).toContain("Liste de règles : Atlas");
    expect(host.textContent).not.toMatch(/Rules update|rules_update|Change this/);
  });

  it.each(["allow", "deny"])("names the member's change on the %s receipt", (answer) => {
    show(approval(change("append", answer)));
    expect(host.querySelector("[data-testid='proposal-receipt']")?.textContent).toContain("Ajouter la règle : Après");
  });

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

it("leaves the composer alone after a tap, so no keyboard comes up", () => {
  show(approval(card({ tool: "Bash", toolInput: '{"command":"ls"}', allowSession: true, requestId: "r-tap" })));
  const deny = host.querySelector<HTMLButtonElement>("[data-decision='deny']")!;
  act(() => { deny.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })); });
  expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: "decideRequest", behavior: "deny" }));
  expect(document.activeElement).not.toBe(composer);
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

describe("conversation approval line (#9890)", () => {
  beforeEach(() => { interfaceLayoutChoice.set("grok"); });
  afterEach(() => {
    act(() => {
      interfaceLayoutChoice.set("sagax");
      approvalLine.set("on");
      positions.approvalLine.set("start");
    });
  });

  it.each([{}, { answered: "allow" }, { answered: "deny" }, { expired: true }])("opens the request in a sheet, %j", (state) => {
    show(approval(card({ requestId: "line", tool: "Bash", subtitle: COMMAND, toolInput: JSON.stringify({ command: COMMAND }), ...state })));
    const trigger = host.querySelector<HTMLButtonElement>("[data-approval-detail]");
    expect(trigger).toBeTruthy();
    act(() => { trigger!.focus(); trigger!.click(); });
    const sheet = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(sheet.textContent).toContain(COMMAND);
    expect(Boolean(sheet.querySelector("[data-decision=allow]"))).toBe(!Object.keys(state).length);
    act(() => { sheet.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it("opens the whole request before a review can be answered", () => {
    show(approval(card({ requestId: "line", tool: "Bash", subtitle: COMMAND, wholeText: COMMAND })));
    expect(host.querySelector("[data-approval-detail]")).toBeTruthy();
    expect(host.querySelector("[data-decision=allow]")).toBeNull();
  });

  it("can move or hide the line without losing a waiting request", () => {
    show(approval(card({ requestId: "custom", tool: "Bash", subtitle: COMMAND })));
    act(() => positions.approvalLine.set("end"));
    expect(host.querySelector("[data-approval-detail]")?.parentElement?.classList.contains("ms-auto")).toBe(true);
    act(() => approvalLine.set("off"));
    expect(host.querySelector("[data-approval-detail]")).toBeNull();
    expect(host.querySelector("[data-decision=allow]")).toBeTruthy();
    expect(host.textContent).toContain(COMMAND);
  });

  it("keeps both requests and sends just the one reviewed in the sheet", () => {
    const ask = (id: string) => approval({ ...card({ requestId: id, tool: "Bash", subtitle: COMMAND }), id });
    show(createElement("div", null, ask("first"), ask("second")));
    const rows = host.querySelectorAll<HTMLElement>("[data-inline-approval]");
    expect(rows).toHaveLength(2);
    const row = rows[1]!;
    const subject = row.querySelector<HTMLElement>("[data-approval-detail] span")!;
    Object.defineProperty(subject, "scrollWidth", { value: 500 });
    act(() => row.querySelector<HTMLButtonElement>("[data-decision=allow]")!.click());
    expect(dispatch).not.toHaveBeenCalled();
    const sheet = document.querySelector('[role="dialog"]')!;
    expect(sheet.textContent).toContain(COMMAND);
    act(() => sheet.querySelector<HTMLButtonElement>("[data-decision=allow]")!.click());
    expect(dispatch).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ type: "decideRequest", requestId: "second", behavior: "allow" }));
    expect(rows[0]!.querySelector("[data-approval-buttons]")?.hasAttribute("inert")).toBe(false);
  });

  it("does not grant a different command from a short label", () => {
    show(approval(card({ requestId: "short", tool: "Bash", subtitle: "Publish", toolInput: JSON.stringify({ command: COMMAND }) })));
    act(() => host.querySelector<HTMLButtonElement>("[data-decision=allow]")!.click());
    expect(dispatch).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(COMMAND);
  });
});
