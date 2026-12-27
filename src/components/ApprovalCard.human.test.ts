import { StoreProvider } from "@/state/store";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { setLocale } from "@/lib/i18n";
import type { Bot, Message } from "@/state/store";
import { ApprovalCard, toolApprovalView, toolLabel } from "./ApprovalCard";
import { RiskChip, TechnicalDetails } from "./ApprovalParts";
import { PendingApprovalPanel, pendingApprovals, readOnlyApprovals, spokenApprovalPrompt, stepperIndex } from "./PendingApproval";

beforeAll(() => {
  process.env.TZ = "America/Toronto";
});
afterEach(() => setLocale("en"));

const TOOL = "mcp__perspicax_example_flow__acme_desk__query_schedule";
const ARGS = JSON.stringify({
  conditions: "member/identifier='amartin' and dateStart >= [2026-10-02T04:00:00Z] and dateStart < [2026-10-04T04:00:00Z]",
  orderBy: "dateStart asc",
}, null, 2);
const bot = { id: "bot-1", name: "Quasar" } as never as Bot;

function ask(id: string, tool: string, input: string, extra: Record<string, unknown> = {}): Message {
  return {
    id,
    role: "bot",
    kind: "options",
    at: 1,
    card: {
      title: "Approval needed",
      subtitle: JSON.stringify(JSON.parse(input)).slice(0, 200),
      toolInput: input,
      options: ["Allow", "Deny"],
      requestId: `req-${id}`,
      tool,
      allowSession: true,
      ...extra,
    },
  };
}

describe("human approval card", () => {
  it("a line a bot would write in the person's name: who reads it in the title, the words under it, the whole of it in the details", () => {
    const words = "Tidy up the reports, then tell me.";
    const card = { ...ask("s", "agents__sagax_act", JSON.stringify({ text: words, target: { bot: "Quill" } })).card!, subtitle: words };
    expect(toolApprovalView(card as never, "Nimbus")).toMatchObject({ title: "Nimbus wants to say this to Quill in your name", summary: words, args: expect.stringContaining(words) });
    setLocale("fr");
    expect(toolApprovalView(card as never, "Nimbus").title).toContain("dire ceci au bot Quill en ton nom");
  });

  it("anything else a bot would do in the person's name reads the same way", () => {
    const view = (target: Record<string, unknown>) => toolApprovalView({ ...ask("s", "agents__sagax_act", JSON.stringify({ prompt: "Tidy up.", target })).card!, subtitle: "Tidy up." } as never, "Nimbus");
    expect(view({ routine: "Night work", does: "create" })).toMatchObject({ title: "Nimbus wants to create the routine “Night work”", summary: "Tidy up." });
    expect(view({ room: "Office", goal: true }).title).toBe("Nimbus wants to start this goal in Office in your name");
    setLocale("fr");
    expect(view({ what: "PATCH bots › Quill" }).title).toContain("faire ceci en ton nom : PATCH bots › Quill");
  });

  it("never names Sagax's own server as a product: no 'Computer select dans Sagax Computer' (prod 0.5.27)", () => {
    setLocale("fr");
    expect(toolLabel("sagax-computer__computer_select")).not.toMatch(/Sagax Computer/);
    expect(toolLabel("mcp__sagax-environment__run_command")).not.toMatch(/Sagax Environment/);
  });

  it("shows a plain title, summary and risk chip in the composer's box, and hides the raw id and JSON", () => {
    setLocale("fr");
    const [pending] = pendingApprovals([ask("a", TOOL, ARGS)]);
    const html = renderToStaticMarkup(createElement(PendingApprovalPanel, { pending: pending!, count: 1, index: 0, bot }));
    expect(html).toContain("Quasar veut consulter l&#x27;horaire dans Acme Desk");
    expect(html).toContain("amartin");
    expect(html).toContain("Lecture seule");
    expect(html).not.toContain(TOOL);
    expect(html).not.toContain("conditions");
    expect(html).not.toContain("mcp perspicax");
  });

  it("shows a single conversation card with its facts and decision buttons", () => {
    setLocale("fr");
    const html = renderToStaticMarkup(createElement(StoreProvider, { children: createElement(ApprovalCard, {
      threadId: "example-thread", bot, message: ask("a", TOOL, ARGS),
    }) }));
    expect(html).toContain('data-inline-approval="a"');
    expect(html).toContain('data-tour="approval"');
    expect(html).toContain("Quasar");
    expect(html).toContain("Lecture seule");
    expect(html).toContain("amartin");
    expect(html).toContain("data-approval-actions");
  });

  it("reads as a one-line receipt once settled, with the details behind it", () => {
    const message = ask("a", TOOL, ARGS);
    message.card!.answered = "allow";
    const html = renderToStaticMarkup(createElement(ApprovalCard, { threadId: "example-thread", bot, message }));
    expect(html).toContain('data-testid="approval-receipt"');
    expect(html).toContain("Allowed once");
    expect(html).toContain("View the schedule in Acme Desk");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("conditions");
  });

  it("keeps a command readable in the composer's box: it is what runs", () => {
    const message: Message = {
      id: "cmd", role: "bot", kind: "options", at: 1,
      card: { title: "Approval needed", subtitle: "pnpm test", options: ["Allow", "Deny"], requestId: "req-cmd", tool: "Bash" },
    };
    const [pending] = pendingApprovals([message]);
    const html = renderToStaticMarkup(createElement(PendingApprovalPanel, { pending: pending!, count: 1, index: 0, bot }));
    expect(html).toContain("Quasar wants to run a command");
    expect(html).toContain("pnpm test");
    expect(html).toContain("Runs an action");
  });
});

describe("risk chips", () => {
  it("labels each level in both languages", () => {
    const en = ["read", "write", "execute", "destructive"].map((risk) => renderToStaticMarkup(createElement(RiskChip, { risk: risk as never })));
    expect(en.join("")).toContain("Read-only");
    expect(en.join("")).toContain("Makes changes");
    expect(en.join("")).toContain("Runs an action");
    expect(en.join("")).toContain("Destructive");
    expect(en[3]).toContain('data-risk="destructive"');
    setLocale("fr");
    expect(renderToStaticMarkup(createElement(RiskChip, { risk: "read" }))).toContain("Lecture seule");
    expect(renderToStaticMarkup(createElement(RiskChip, { risk: "destructive" }))).toContain("Destructif");
  });
});

describe("technical details toggle", () => {
  it("is collapsed by default and shows tool, server and colored JSON when open", () => {
    const closed = renderToStaticMarkup(createElement(TechnicalDetails, { tool: TOOL, server: "perspicax_example_flow", args: ARGS }));
    expect(closed).toContain("View the full request");
    expect(closed).toContain('data-technical-details="closed"');
    expect(closed).not.toContain(TOOL);

    const open = renderToStaticMarkup(createElement(TechnicalDetails, { tool: TOOL, server: "perspicax_example_flow", args: ARGS, defaultOpen: true }));
    expect(open).toContain("Hide the full request");
    expect(open).toContain(TOOL);
    expect(open).toContain("perspicax_example_flow");
    expect(open).toContain('<span class="text-accent">&quot;conditions&quot;</span>');
    expect(open).toContain("Copy");
  });

  it("speaks French", () => {
    setLocale("fr");
    const html = renderToStaticMarkup(createElement(TechnicalDetails, { tool: TOOL, args: ARGS }));
    expect(html).toContain("Voir la demande complète");
  });
});

describe("composer panel and stepper", () => {
  const messages = [
    ask("a", TOOL, ARGS),
    ask("b", "mcp__perspicax_example_flow__acme_desk__write", JSON.stringify({ resource: "time/entries", operation: "create" })),
    ask("c", "mcp__claude_ai_Acme_Desk__acme_desk__query", JSON.stringify({ resource: "tickets" })),
  ];

  it("shows one request with a 1 of 3 stepper and the details collapsed", () => {
    setLocale("fr");
    const approvals = pendingApprovals(messages);
    const html = renderToStaticMarkup(createElement(PendingApprovalPanel, { pending: approvals[0]!, count: 3, index: 0, bot, onNext: () => {} }));
    expect(html).toContain("Quasar veut consulter l&#x27;horaire dans Acme Desk");
    expect(html).toContain("1 sur 3");
    expect(html).toContain('aria-label="Demande précédente"');
    // 2026-10-20 (owner): the details are folded under one short line
    expect(html).toContain('data-approval-preview="closed"');
    expect(html).not.toContain("Voir la demande complète");
    expect(html).not.toContain("conditions");
    expect(html).not.toContain("PENDING");
  });

  it("offers Allow all only for the read-only requests", () => {
    const approvals = pendingApprovals(messages);
    expect(readOnlyApprovals(approvals).map((pending) => pending.requestId)).toEqual(["req-a", "req-c"]);
    const html = renderToStaticMarkup(createElement(PendingApprovalPanel, {
      pending: approvals[1]!, count: 3, index: 1, bot,
      allowAllReadOnly: { count: 2, onAllow: () => {} },
    }));
    expect(html).toContain("2 of 3");
    expect(html).toContain("Allow all read-only (2)");
    expect(html).toContain("Makes changes");
  });

  it("never counts an admin-only or proposal card as read-only", () => {
    const admin = ask("d", TOOL, ARGS, { adminApproval: true });
    const proposal = ask("e", "rules_update", ARGS, {
      mcpTool: TOOL,
      rulesChangeRequest: { action: "append", text: "Send a summary", requestedByName: "Ada" },
    });
    expect(readOnlyApprovals(pendingApprovals([admin, proposal]))).toEqual([]);
  });

  it("follows the picked request by id and falls back to the oldest", () => {
    const approvals = pendingApprovals(messages);
    const same = ["A", "B"].map((threadId) => ({ ...approvals[2]!, threadId }));
    expect(stepperIndex(same, JSON.stringify(["B", "req-c"]))).toBe(1);
    expect(stepperIndex(approvals, "req-c")).toBe(2);
    expect(stepperIndex(approvals, "req-gone")).toBe(0);
    expect(stepperIndex(approvals, undefined)).toBe(0);
  });

  it("speaks the summary, never the raw JSON", () => {
    const [pending] = pendingApprovals([messages[0]!]);
    const spoken = spokenApprovalPrompt(pending!, "Quasar");
    expect(spoken).toContain("Quasar wants to view the schedule in Acme Desk");
    expect(spoken).toContain("amartin");
    expect(spoken).not.toContain("conditions");
  });
});

describe("a Grok gateway connector call (#1931)", () => {
  const ID = "cursor__user-pulsatrix-connectwise-profile_5fuse___23";
  const grokAsk = (): Message => ({
    id: "g", role: "bot", kind: "options", at: 1,
    card: { title: "Approval needed", subtitle: ID, toolInput: '{"profile":"acme"}', options: ["Allow", "Deny"], requestId: "req-g", tool: "other", mcpTool: ID },
  });

  it("names the real connector and tool in the title and the full request, never 'other', 'cursor' or '23'", () => {
    setLocale("fr");
    const view = toolApprovalView(grokAsk().card!, "Quasar");
    expect(view.title).toContain("Pulsatrix Connectwise");
    expect(view.title).not.toMatch(/\b23\b|5f|User /);
    expect(view).toMatchObject({ tool: "profile_use", server: "pulsatrix-connectwise" });
    expect(view.plain).toBeUndefined();
    expect(view.args).toContain("acme");
    const details = renderToStaticMarkup(createElement(TechnicalDetails, { tool: view.tool, server: view.server, args: view.args, defaultOpen: true }));
    expect(details).toContain("profile_use");
    expect(details).not.toContain(">other<");
    expect(details).not.toContain(">cursor<");
  });

  it("reads the same in the composer's box and by voice", () => {
    setLocale("fr");
    const [pending] = pendingApprovals([grokAsk()]);
    const html = renderToStaticMarkup(createElement(PendingApprovalPanel, { pending: pending!, count: 1, index: 0, bot }));
    expect(html).toContain("Pulsatrix Connectwise");
    expect(html).not.toContain(ID);
    expect(spokenApprovalPrompt(pending!, "Quasar")).not.toMatch(/\b23\b|cursor/);
  });
});

it("what reaches out of a turn woken from outside is named in the reader's language, on the card and once answered", () => {
  setLocale("fr");
  for (const [tool, said] of [["message_person", "écrire à une personne de ton organisation"], ["message_user", "écrire à une personne de ton organisation"], ["post_to_room", "écrire à une personne de ton organisation"],
    ["attach_file", "joindre un fichier qui est hors de son dossier"], ["place_phone_call", "lancer un appel téléphonique"], ["phone_call_owner", "lancer un appel téléphonique"]] as const) expect(toolLabel(tool), tool).toBe(said);
});
