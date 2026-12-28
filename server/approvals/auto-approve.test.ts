// The harness's part in a provider's permission request: pass it through.
// These pin that nothing here judges an action, that Full access answers
// everything, that Approve for me also allows a web search, and that every
// note a card can show has a catalog key.
import { describe, expect, it, vi } from "vitest";

import englishCatalog from "../../src/locales/en.json" with { type: "json" };

import {
  HELD_NOTE,
  approvalHeldNote,
  approvalHeldReason,
  approvalModeForOrigin,
  asksAPerson,
  autoVerdict,
  deliverFullAccessApproval,
  delegatedApprovalMode,
  delegationInheritsFullAccess,
  botSendsWithoutAsking,
  isSagaxPeerSend,
} from "./auto-approve.ts";
import { setOrgApprovalPolicySource } from "../rules/custom-rules-org.ts";

describe("Full access delivery", () => {
  it.each(["allowed-once", "rejected", "unavailable"] as const)("preserves %s without interrupting or inventing an approval", async outcome => {
    const adapter = { respondToRequest: vi.fn().mockResolvedValue(outcome), interruptTurn: vi.fn() };
    expect(await deliverFullAccessApproval(adapter, "thread", "request", "turn")).toBe(outcome);
    expect(adapter.respondToRequest).toHaveBeenCalledWith("thread", "request", { behavior: "allow" });
    expect(adapter.interruptTurn).not.toHaveBeenCalled();
  });
  it("reports transport failure and interrupts only the failed turn", async () => {
    const adapter = { respondToRequest: vi.fn().mockRejectedValue(new Error("connection lost")), interruptTurn: vi.fn().mockResolvedValue(undefined) };
    expect(await deliverFullAccessApproval(adapter, "thread", "request", "original-turn", () => true)).toBe("failed");
    expect(adapter.interruptTurn).toHaveBeenCalledWith("thread", "original-turn");
    adapter.interruptTurn.mockClear();
    expect(await deliverFullAccessApproval(adapter, "thread", "request")).toBe("failed");
    expect(adapter.interruptTurn).not.toHaveBeenCalled();
    expect(await deliverFullAccessApproval(adapter, "thread", "request", "old-turn", () => false)).toBe("failed");
    expect(adapter.interruptTurn).not.toHaveBeenCalled();
    expect(await deliverFullAccessApproval(undefined, "thread", "request")).toBe("failed");
  });
});

describe("autoVerdict", () => {
  it("answers a read of the person's own account connector at every level, never a write (2026-10-30)", () => {
    for (const mode of ["ask", "edits", "auto", "custom", "full"] as const) {
      expect(autoVerdict(mode, "other", { toolName: "outlook__search", connectorRead: true }).source).toBe("connector-read");
      // the person's own words, a safety hold and a security key come first
      expect(autoVerdict(mode, "other", { toolName: "outlook__search", connectorRead: true, customRule: { behavior: "ask", id: "r" } }).approve).toBeNull();
      // #1905: at Full the person already accepted what the safety review would hold
      if (mode !== "full") expect(autoVerdict(mode, "other", { toolName: "outlook__search", connectorRead: true, safetyHold: true }).approve).toBeNull();
      else expect(autoVerdict(mode, "other", { toolName: "outlook__search", connectorRead: true, safetyHold: true }).approve).not.toBeNull();
      if (mode !== "full") expect(autoVerdict(mode, "other", { toolName: "outlook__search", connectorRead: true, stepUpRequired: ["mail"] }).approve).toBeNull();
      // an outward call is never a read, whatever the flag says
      expect(autoVerdict(mode, "other", { toolName: "outlook__send_message", connectorRead: true, outbound: true }).source).toBe(mode === "full" ? "full-access" : "email-draft-required");
    }
  });

  it("#1943 a delegated mailbox call goes through under Full access and follows Ask/Deny like any tool", () => {
    expect(autoVerdict("full", "outlook__list_messages", {
      toolName: "outlook__list_messages",
      connectorRead: true,
    }).source).toBe("connector-read");
    expect(autoVerdict("full", "outlook__list_messages").source).toBe("full-access");
    expect(autoVerdict("full", "outlook__list_messages", {
      connectorRead: true,
      customRule: { behavior: "ask", id: "r" },
    })).toEqual({ approve: null, source: "custom-rule-ask" });
    expect(autoVerdict("full", "outlook__list_messages", {
      customRule: { behavior: "deny", id: "r" },
    })).toEqual({ approve: null, source: "custom-rule-deny" });
    expect(autoVerdict("ask", "outlook__list_messages").source).toBe("no-grant");
  });

  it("forces a draft card for unrequested mail sends and lets person-asked mail follow the level", () => {
    for (const mode of ["ask", "edits", "auto", "custom"] as const) {
      expect(autoVerdict(mode, "outlook__send_email", { outbound: true }).source).toBe("email-draft-required");
      expect(autoVerdict(mode, "outlook__send_email", { outbound: true, personAskedMail: true, ownerTurn: true }).source).toBe(
        mode === "auto" || mode === "custom" ? "native-approval" : "no-grant",
      );
    }
    expect(autoVerdict("full", "outlook__send_email", { outbound: true, personAskedMail: true, ownerTurn: true }).source).toBe("full-access");
    expect(approvalHeldNote({ source: "email-draft-required", permission: true })).toBe("approval.held.emailDraft");
  });
  it("answers a read-only command on the person's own computer at every level (Owner 2026-10-20)", () => {
    const tool = "mcp__sagax-environment__run_command";
    for (const mode of ["ask", "edits", "auto", "custom"] as const) {
      expect(autoVerdict(mode, tool, { ownReadOnlyCommand: true }).source).toBe("own-read-only");
      // the person's own words, a safety hold and a security key come first
      expect(autoVerdict(mode, tool, { ownReadOnlyCommand: true, customRule: { behavior: "ask", id: "r" } }).approve).toBeNull();
      expect(autoVerdict(mode, tool, { ownReadOnlyCommand: true, safetyHold: true }).approve).toBeNull();
      expect(autoVerdict(mode, tool, { ownReadOnlyCommand: true, stepUpRequired: ["shell"] }).approve).toBeNull();
      expect(autoVerdict(mode, tool, { ownReadOnlyCommand: true, requiresExplicitApproval: true }).approve).toBeNull();
    }
  });
  it("answers a bot's plain read of its own files at every level, but never a sandbox widening or a question", () => {
    for (const mode of ["ask", "edits", "auto", "custom"] as const) {
      expect(autoVerdict(mode, "Bash", { ownFilesRead: true }), mode).toEqual({ approve: "approved Bash (its own files)", source: "own-files" });
    }
    expect(autoVerdict("ask", "Read", { ownFilesRead: true })).toEqual({ approve: "approved Read (its own files)", source: "own-files" });
    expect(autoVerdict("ask", "Bash", { ownFilesRead: true, requiresExplicitApproval: true })).toEqual({ approve: null, source: "explicit-approval-block" });
    expect(autoVerdict("ask", "AskUserQuestion", { ownFilesRead: true })).toEqual({ approve: null, source: "no-grant" });
    // Sagax answers own-files before Full (same order as own-read-only); the call still runs with no card.
    expect(autoVerdict("full", "Read", { ownFilesRead: true }).source).toBe("own-files");
    expect(autoVerdict("ask", "Bash", { ownFilesRead: false })).toEqual({ approve: null, source: "no-grant" });
  });
  it("answers, on a phone call's turn, a read the engine runs unasked at Ask, after the rules, a hold and a key", () => {
    expect(autoVerdict("ask", "Read", { launchFolderRead: true })).toEqual({ approve: "approved Read (a read it makes unasked at Ask)", source: "launch-folder-read" });
    expect(autoVerdict("ask", "Bash", { launchFolderRead: true, customRule: { behavior: "ask", id: "orule_harbor" } }).approve).toBeNull();
    expect(autoVerdict("ask", "Bash", { launchFolderRead: true, customRule: { behavior: "ask", id: "person_harbor" } }).approve).toBeNull();
    expect(autoVerdict("ask", "Read", { launchFolderRead: true, safetyHold: true }).approve).toBeNull();
    expect(autoVerdict("ask", "Read", { launchFolderRead: true, stepUpRequired: ["files"] }).approve).toBeNull();
    expect(autoVerdict("ask", "Bash", { launchFolderRead: true, requiresExplicitApproval: true }).approve).toBeNull();
    expect(autoVerdict("ask", "Read", { launchFolderRead: false })).toEqual({ approve: null, source: "no-grant" });
  });
  it("keeps an organization rule in front of a read of files already attached to this chat", () => {
    expect(autoVerdict("ask", "Bash", { ownFilesRead: true, customRule: { behavior: "ask", id: "orule_harbor" } })).toEqual({ approve: null, source: "custom-rule-ask" });
    expect(autoVerdict("full", "Read", { ownFilesRead: true, customRule: { behavior: "deny", id: "orule_harbor" } })).toEqual({ approve: null, source: "custom-rule-deny" });
    expect(autoVerdict("auto", "Bash", { ownFilesRead: true, customRule: { behavior: "ask", id: "person_harbor" } }).approve).toBeNull();
  });
  it("a send the person saved with Always allow runs; without it the outbound card stays (2026-11-06)", () => {
    for (const mode of ["ask", "edits", "auto", "custom"] as const) {
      expect(autoVerdict(mode, "mcp__composio__GMAIL_SEND_DRAFT", { commandAllowed: true }).source).toBe("command-allowlist");
      expect(autoVerdict(mode, "mcp__X__create_posts", { toolAllowed: true }).source).toBe("tool-allowlist");
      expect(autoVerdict(mode, "mcp__composio__GMAIL_SEND_DRAFT")).toEqual({ approve: null, source: "outbound-guard" });
      // an organization rule Demander d'abord / Refuser still wins
      expect(autoVerdict(mode, "mcp__X__create_posts", { toolAllowed: true, customRule: { behavior: "ask", id: "orule_1" } }).approve).toBeNull();
      expect(autoVerdict(mode, "mcp__X__create_posts", { toolAllowed: true, customRule: { behavior: "deny", id: "orule_1" } }).approve).toBeNull();
    }
    // Native Full still belongs to the provider; Composio's relay enforces its independent gate.
    expect(autoVerdict("full", "GMAIL_SEND_EMAIL").source).toBe("full-access");
  });
  it("applies an explicit exact command grant without changing Full or answering questions/elevations", () => {
    for (const mode of ["ask", "edits", "auto", "custom"] as const) {
      expect(autoVerdict(mode, "Bash", { commandAllowed: true }).source).toBe("command-allowlist");
      expect(autoVerdict(mode, "Bash", { commandAllowed: true }).approve).toBeTruthy();
      expect(autoVerdict(mode, "Bash", { commandAllowed: true, requiresExplicitApproval: true }).approve).toBeNull();
      expect(autoVerdict(mode, "AskUserQuestion", { commandAllowed: true }).approve).toBeNull();
    }
    expect(autoVerdict("full", "Bash", { commandAllowed: true, requiresExplicitApproval: true }).source).toBe("full-access");
  });
  it("applies an exact saved MCP grant, a send included, never past an explicit hold", () => {
    for (const mode of ["ask", "edits", "auto", "custom"] as const) {
      expect(autoVerdict(mode, "mcp__linear__list_issues", { toolAllowed: true })).toEqual({
        approve: "approved mcp__linear__list_issues (always allowed)",
        source: "tool-allowlist",
      });
      expect(autoVerdict(mode, "mcp__linear__list_issues", { toolAllowed: true, requiresExplicitApproval: true }).approve).toBeNull();
      expect(autoVerdict(mode, "mcp__linear__create_comment", { toolAllowed: true }).source).toBe("tool-allowlist");
      expect(autoVerdict(mode, "AskUserQuestion", { toolAllowed: true }).approve).toBeNull();
    }
  });
  it("answers only for Full access, and then answers everything", () => {
    expect(autoVerdict("full", "Bash")).toEqual({ approve: "approved Bash (full access)", source: "full-access" });
    expect(autoVerdict("full", "Bash", { requiresExplicitApproval: true })).toEqual({
      approve: "approved Bash (full access)",
      source: "full-access",
    });
  });

  it("keeps an Ask every time or Deny rule ahead of Full access (#1169)", () => {
    expect(autoVerdict("full", "Read", { customRule: { behavior: "ask", id: "r" } })).toEqual({ approve: null, source: "custom-rule-ask" });
    expect(autoVerdict("full", "Read", { customRule: { behavior: "deny", id: "r" } })).toEqual({ approve: null, source: "custom-rule-deny" });
    expect(autoVerdict("ask", "Read")).toEqual({ approve: null, source: "no-grant" });
  });

  it("leaves an Auto or Custom request with the person as the provider's own reviewer did", () => {
    expect(autoVerdict("auto", "Bash")).toEqual({ approve: null, source: "native-approval" });
    expect(autoVerdict("custom", "Bash")).toEqual({ approve: null, source: "native-approval" });
  });

  it("never judges the action itself: Ask and Edits card everything the provider asks about", () => {
    for (const summary of ["wc -l notes.md", "rm -rf build", "cat ~/.ssh/id_rsa"]) {
      expect(autoVerdict("ask", summary)).toEqual({ approve: null, source: "no-grant" });
      expect(autoVerdict("edits", summary)).toEqual({ approve: null, source: "no-grant" });
    }
  });

  it("holds a sandbox widening for the person in every mode but Full", () => {
    for (const mode of ["ask", "edits", "auto", "custom"] as const) {
      expect(autoVerdict(mode, "shell", { requiresExplicitApproval: true }))
        .toEqual({ approve: null, source: "explicit-approval-block" });
    }
  });

  it("allows a web search under Approve for me, by the tool's bare name", () => {
    for (const tool of ["WebSearch", "web_search", "mcp__claude__WebSearch", "search_web"]) {
      expect(autoVerdict("auto", tool), tool).toEqual({
        approve: `approved ${tool} (web search)`,
        source: "web-search",
      });
    }
  });

  it("still cards a fetch, a bare search, and a command under Approve for me", () => {
    for (const tool of ["WebFetch", "web_fetch", "fetch", "search", "Bash"]) {
      expect(autoVerdict("auto", tool), tool).toEqual({ approve: null, source: "native-approval" });
    }
  });

  it("does not grant a web search in Ask, Edits, or Custom", () => {
    expect(autoVerdict("ask", "WebSearch")).toEqual({ approve: null, source: "no-grant" });
    expect(autoVerdict("edits", "WebSearch")).toEqual({ approve: null, source: "no-grant" });
    expect(autoVerdict("custom", "WebSearch")).toEqual({ approve: null, source: "native-approval" });
  });

  it("holds a safety review for an explicit accept below Full, and auto-approves a read", () => {
    // #1905 (2026-11-02): at Full the person's choice is that accept; the
    // saved Allow rule answers the gate card as it would without the hold
    expect(autoVerdict("full", "Bash", { safetyHold: true, sagaxGate: true, ruleAllowed: true })).toEqual({
      approve: "approved Bash (your Allow rule)",
      source: "allow-rule",
    });
    expect(autoVerdict("full", "Bash", { safetyHold: true })).toEqual({ approve: "approved Bash (full access)", source: "full-access" });
    expect(autoVerdict("auto", "Bash", { safetyHold: true, sagaxGate: true, ruleAllowed: true })).toEqual({ approve: null, source: "safety-hold" });
    expect(autoVerdict("auto", "Bash", { safetyHold: true })).toEqual({ approve: null, source: "safety-hold" });
    expect(autoVerdict("ask", "read_file", { safetyAllow: true })).toEqual({
      approve: "approved read_file (read-only)",
      source: "safety-read",
    });
    expect(approvalHeldNote({ source: "safety-hold", permission: true })).toBe("approval.held.native");
  });

  it("lets Full access, a sandbox block, and a saved command beat the web-search grant", () => {
    expect(autoVerdict("full", "WebSearch")).toEqual({
      approve: "approved WebSearch (full access)",
      source: "full-access",
    });
    expect(autoVerdict("auto", "WebSearch", { requiresExplicitApproval: true })).toEqual({
      approve: null,
      source: "explicit-approval-block",
    });
    expect(autoVerdict("auto", "WebSearch", { commandAllowed: true })).toEqual({
      approve: "approved WebSearch (saved command)",
      source: "command-allowlist",
    });
  });
});

describe("allowed recipients (parité 1C)", () => {
  it("sends with no card when every recipient is listed, at any level", () => {
    for (const mode of ["ask", "edits", "auto"] as const) {
      expect(autoVerdict(mode, "mcp__composio__GMAIL_SEND_EMAIL", { recipientsAllowed: true })).toEqual({
        approve: "approved mcp__composio__GMAIL_SEND_EMAIL (allowed recipients)",
        source: "allowed-recipient",
      });
    }
  });

  it("keeps the card for a gate's sandbox widening, a security key, a safety hold or the person's ask rule", () => {
    const tool = "mcp__composio__GMAIL_SEND_EMAIL";
    expect(autoVerdict("auto", tool, { recipientsAllowed: true, requiresExplicitApproval: true }).approve).toBeNull();
    expect(autoVerdict("auto", tool, { recipientsAllowed: true, stepUpRequired: ["external-send"] }).approve).toBeNull();
    expect(autoVerdict("auto", tool, { recipientsAllowed: true, safetyHold: true }).approve).toBeNull();
    expect(autoVerdict("auto", tool, { recipientsAllowed: true, customRule: { behavior: "ask", id: "r1" } }).approve).toBeNull();
    expect(autoVerdict("auto", tool, { recipientsAllowed: false })).toEqual({ approve: null, source: "email-draft-required" });
  });
});

describe("Send without asking (#8065, D-20261215-006)", () => {
  const mail = "mcp__composio__GMAIL_SEND_EMAIL";
  it("a bot set to Send without asking sends its own mail, message or connector send with no card, below Full", () => {
    for (const mode of ["ask", "edits", "auto", "custom"] as const) {
      expect(autoVerdict(mode, mail, { sendWithoutAsking: true, personAskedMail: true, ownerTurn: true }))
        .toEqual({ approve: `approved ${mail} (send without asking)`, source: "send-without-asking" });
    }
    // an unrequested mail (a routine, another bot) is no draft card either
    expect(autoVerdict("ask", mail, { sendWithoutAsking: true }).source).toBe("send-without-asking");
    expect(autoVerdict("ask", "mcp__slack__post_message", { sendWithoutAsking: true }).source).toBe("send-without-asking");
    // an engine connector write the driver read as outward
    expect(autoVerdict("ask", "other", { sendWithoutAsking: true, outbound: true, toolName: "outlook__create_event" }).source).toBe("send-without-asking");
  });

  it("Ask every time still asks every time, for the same send", () => {
    expect(autoVerdict("ask", mail, { sendWithoutAsking: true }).approve).not.toBeNull();
    expect(autoVerdict("ask", mail, { sendWithoutAsking: false })).toEqual({ approve: null, source: "email-draft-required" });
    expect(autoVerdict("ask", "mcp__slack__post_message", { sendWithoutAsking: false })).toEqual({ approve: null, source: "outbound-guard" });
    expect(botSendsWithoutAsking({ policy: "ask" }, { strictCard: false, guestDriven: false, foreignDestination: false, origin: "owner" })).toBe(false);
    expect(botSendsWithoutAsking(undefined, { strictCard: false, guestDriven: false, foreignDestination: false, origin: "owner" })).toBe(false);
    expect(botSendsWithoutAsking({ policy: "allow" }, { strictCard: false, guestDriven: false, foreignDestination: false, origin: "owner" })).toBe(true);
  });

  it("the organization's Refuse and Ask first rules come first and win, and so do the person's own", () => {
    expect(autoVerdict("ask", mail, { sendWithoutAsking: true }).approve).not.toBeNull();
    expect(autoVerdict("ask", mail, { sendWithoutAsking: true, customRule: { behavior: "deny", id: "orule_no_mail" } })).toEqual({ approve: null, source: "custom-rule-deny" });
    expect(autoVerdict("ask", mail, { sendWithoutAsking: true, customRule: { behavior: "ask", id: "orule_ask_mail" } })).toEqual({ approve: null, source: "custom-rule-ask" });
    expect(autoVerdict("ask", mail, { sendWithoutAsking: true, customRule: { behavior: "ask", id: "r1" } })).toEqual({ approve: null, source: "custom-rule-ask" });
    // the organization turned Always allow off: each send is approved on its card
    setOrgApprovalPolicySource(() => ({ alwaysAllow: false }));
    try {
      expect(autoVerdict("ask", mail, { sendWithoutAsking: true, personAskedMail: true, ownerTurn: true }).approve).toBeNull();
      expect(autoVerdict("ask", "mcp__slack__post_message", { sendWithoutAsking: true })).toEqual({ approve: null, source: "outbound-guard" });
    } finally {
      setOrgApprovalPolicySource(null);
    }
  });

  it("answers sends only, and never a sandbox widening, a security key class or a safety hold", () => {
    expect(autoVerdict("ask", mail, { sendWithoutAsking: true }).approve).not.toBeNull();
    expect(autoVerdict("ask", "Bash", { sendWithoutAsking: true })).toEqual({ approve: null, source: "no-grant" });
    expect(autoVerdict("ask", mail, { sendWithoutAsking: true, requiresExplicitApproval: true }).approve).toBeNull();
    expect(autoVerdict("ask", mail, { sendWithoutAsking: true, stepUpRequired: ["external-send"] }).approve).toBeNull();
    expect(autoVerdict("ask", mail, { sendWithoutAsking: true, safetyHold: true }).approve).toBeNull();
  });

  it("never reaches another person: a guest's turn, another person's place or an admin's card keeps its card", () => {
    const allow = { policy: "allow" } as const;
    expect(botSendsWithoutAsking(allow, { strictCard: false, guestDriven: false, foreignDestination: false, origin: "owner" })).toBe(true);
    expect(botSendsWithoutAsking(allow, { strictCard: false, guestDriven: true, foreignDestination: false, origin: "owner" })).toBe(false);
    expect(botSendsWithoutAsking(allow, { strictCard: false, guestDriven: false, foreignDestination: true, origin: "owner" })).toBe(false);
    expect(botSendsWithoutAsking(allow, { strictCard: true, guestDriven: false, foreignDestination: false, origin: "owner" })).toBe(false);
  });
});

// [D-20261215-019]: "Send without asking" answers only the turns the bot's
// person started themselves. A turn another member opened the bot to, or a
// hop from another member's bot (origin "other"), keeps today's card: the
// outbound-guard, or the draft card for unrequested mail.
describe("Send without asking only on the person's own turn (#8087, D-20261215-019)", () => {
  const mail = "mcp__composio__GMAIL_SEND_EMAIL";
  const turn = (origin: "owner" | "other") => ({ strictCard: false, guestDriven: false, foreignDestination: false, origin });
  const allow = { policy: "allow" } as const;
  it("a member the owner opened the bot to (a turn of origin 'other') keeps its card", () => {
    expect(botSendsWithoutAsking(allow, turn("other"))).toBe(false);
    expect(autoVerdict("ask", mail, { sendWithoutAsking: botSendsWithoutAsking(allow, turn("other")) })).toEqual({ approve: null, source: "email-draft-required" });
    expect(autoVerdict("ask", "mcp__slack__post_message", { sendWithoutAsking: botSendsWithoutAsking(allow, turn("other")) })).toEqual({ approve: null, source: "outbound-guard" });
  });
  it("a hop from another member's bot (a turn of origin 'other') keeps its card", () => {
    expect(botSendsWithoutAsking(allow, turn("other"))).toBe(false);
    expect(autoVerdict("ask", "mcp__slack__post_message", { sendWithoutAsking: botSendsWithoutAsking(allow, turn("other")) })).toEqual({ approve: null, source: "outbound-guard" });
  });
  it("the person's own turn (origin 'owner') still sends without a card", () => {
    expect(botSendsWithoutAsking(allow, turn("owner"))).toBe(true);
    expect(autoVerdict("ask", mail, { sendWithoutAsking: botSendsWithoutAsking(allow, turn("owner")), personAskedMail: true, ownerTurn: true }))
      .toEqual({ approve: `approved ${mail} (send without asking)`, source: "send-without-asking" });
  });
  it("the organization's Refuse and Ask first still win on the person's own turn", () => {
    expect(autoVerdict("ask", mail, { sendWithoutAsking: true, customRule: { behavior: "deny", id: "orule_no_mail" } })).toEqual({ approve: null, source: "custom-rule-deny" });
    expect(autoVerdict("ask", mail, { sendWithoutAsking: true, customRule: { behavior: "ask", id: "orule_ask_mail" } })).toEqual({ approve: null, source: "custom-rule-ask" });
  });
});

describe("Reach me: the person's own Teams chat (2026-10-26)", () => {
  const tool = "mcp__microsoft_teams__send_chat_message";
  it("the one self-send of a Reach me run goes with no card, at Ask too", () => {
    expect(autoVerdict("ask", tool, { reachMeSelf: true })).toEqual({ approve: `approved ${tool} (Reach me: your own Teams chat)`, source: "reach-me" });
  });
  it("relaxes nothing else: a security key, an explicit approval, a safety hold, the person's rules", () => {
    expect(autoVerdict("ask", tool, { reachMeSelf: true, stepUpRequired: ["external-send"] }).approve).toBeNull();
    expect(autoVerdict("ask", tool, { reachMeSelf: true, requiresExplicitApproval: true }).approve).toBeNull();
    expect(autoVerdict("ask", tool, { reachMeSelf: true, safetyHold: true }).approve).toBeNull();
    expect(autoVerdict("ask", tool, { reachMeSelf: true, customRule: { behavior: "deny", id: "r1" } }).approve).toBeNull();
    expect(autoVerdict("ask", tool, { reachMeSelf: false })).toEqual({ approve: null, source: "outbound-guard" });
  });
});

describe("Sagax's own bot-to-bot sends (2026-11-02)", () => {
  // Grok asks for every use_tool: send_to_bot in a routine waited 15 minutes
  // on an outbound card nobody answered. The server's own route applies the
  // peer policy (approvePeerComms, reachable bots), so the outbound guard does not.
  it("knows send_to_bot and post_to_room of the agents server, in either spelling", () => {
    expect(isSagaxPeerSend("agents__send_to_bot")).toBe(true);
    expect(isSagaxPeerSend("mcp__agents__post_to_room")).toBe(true);
    expect(isSagaxPeerSend("acme__send_to_bot")).toBe(false);
    expect(isSagaxPeerSend("agents__send_voice_note")).toBe(false);
    expect(isSagaxPeerSend(undefined)).toBe(false);
  });
  it("a Sagax peer send answers itself like the other Sagax tools, at Ask too", () => {
    expect(autoVerdict("ask", "other", { sagaxInternal: true, toolName: "agents__send_to_bot", outbound: true }))
      .toEqual({ approve: "approved other (Sagax tool)", source: "sagax-internal" });
  });
  it("relaxes nothing else: not Sagax's own, a security key, an explicit approval, the person's rules", () => {
    expect(autoVerdict("ask", "other", { toolName: "agents__send_to_bot", outbound: true })).toEqual({ approve: null, source: "outbound-guard" });
    expect(autoVerdict("ask", "other", { sagaxInternal: true, toolName: "agents__send_to_bot", stepUpRequired: ["external-send"] }).approve).toBeNull();
    expect(autoVerdict("ask", "other", { sagaxInternal: true, toolName: "agents__send_to_bot", requiresExplicitApproval: true }).approve).toBeNull();
    expect(autoVerdict("ask", "other", { sagaxInternal: true, toolName: "agents__send_to_bot", customRule: { behavior: "ask", id: "r1" } }).approve).toBeNull();
    expect(autoVerdict("ask", "other", { sagaxInternal: true, toolName: "agents__send_voice_note" }).approve).toBeNull();
  });
});

describe("approvalModeForOrigin", () => {
  it("runs peer-started Custom turns as Auto and leaves every other mode alone", () => {
    expect(approvalModeForOrigin("custom", { peerInitiated: true })).toBe("auto");
    expect(approvalModeForOrigin("custom", { peerInitiated: false })).toBe("custom");
    for (const mode of ["ask", "edits", "auto", "full"] as const) {
      expect(approvalModeForOrigin(mode, { peerInitiated: true })).toBe(mode);
    }
  });
});

describe("held notes", () => {
  it("explains a provider's own request and a sandbox change, and nothing else", () => {
    expect(approvalHeldNote({ source: "native-approval", permission: true })).toBe("approval.held.native");
    expect(approvalHeldNote({ source: "explicit-approval-block", permission: true })).toBe("approval.held.sandbox");
    expect(approvalHeldNote({ source: "web-search", permission: true })).toBeUndefined();
    expect(approvalHeldNote({ source: "no-grant", permission: true })).toBeUndefined();
    expect(approvalHeldNote({ source: undefined, permission: true })).toBeUndefined();
    // questions are never held for a mode reason
    expect(approvalHeldNote({ source: "native-approval", permission: false })).toBeUndefined();
    expect(approvalHeldReason({ source: "native-approval", permission: true }))
      .toBe("The provider requires your approval for this action.");
  });

  // Both ways: every note the server can send has a catalog entry, so the
  // client translates by key, and the catalog holds no note the server no
  // longer sends. A note left behind describes behaviour that has gone.
  it("the catalog's held notes are exactly the ones the server sends", () => {
    const catalog = Object.fromEntries(Object.entries(englishCatalog).filter(([key]) => key.startsWith("approval.held.")));
    expect(catalog).toEqual(HELD_NOTE);
  });
});

describe("tools that ask a person", () => {
  // A question normally arrives typed as a question and never reaches a
  // verdict. This is the backstop for the path where one arrives typed as a
  // permission: no mode may answer it, because approving does not answer
  // anything — the CLI runs the tool with no answers and the model is told
  // "The user did not answer the questions."
  const modes = ["ask", "edits", "auto", "custom", "full"] as const;

  it("never answers AskUserQuestion for the person, even under Full access", () => {
    for (const mode of modes) {
      expect(autoVerdict(mode, "AskUserQuestion"), mode).toEqual({ approve: null, source: "no-grant" });
    }
  });

  it("never answers ask_user, bare or MCP-prefixed", () => {
    for (const mode of modes) {
      expect(autoVerdict(mode, "ask_user").approve, mode).toBeNull();
      expect(autoVerdict(mode, "mcp__ogb__ask_user").approve, mode).toBeNull();
    }
  });

  it("keeps a flat engine name for the person, and does not block a resolved tool that only ends the same way", () => {
    expect(autoVerdict("full", "mcp_agents_ask_user")).toEqual({ approve: null, source: "no-grant" });
    expect(asksAPerson("mcp_agents_ask_user")).toBe(true);
    expect(asksAPerson("mcp_agents_weekly_ask_user", { resolvedTool: "weekly_ask_user" })).toBe(false);
    expect(autoVerdict("full", "mcp_agents_weekly_ask_user", { resolvedTool: "weekly_ask_user" }).approve).toBeTruthy();
    expect(autoVerdict("full", "mcp_agents_ask_user", { resolvedTool: "ask_user" }).approve).toBeNull();
  });

  it("preserves an explicit question even when a server name contains a double underscore", () => {
    expect(autoVerdict("full", "mcp__a__b__ask_user", { resolvedTool: "b__ask_user" }).approve).toBeNull();
    expect(autoVerdict("full", "other", { summary: "Run mcp_team_docs_ask_user" }).approve).toBeNull();
    expect(autoVerdict("full", "other", { mcpTool: "mcp_team_AskUserQuestion" }).approve).toBeNull();
  });

  it("still answers an ordinary tool under Full access", () => {
    expect(autoVerdict("full", "Read").approve).toBeTruthy();
  });
});

describe("an MCP tool's bare name", () => {
  // A server's own name routinely carries `_`: a hosted connector server, or a
  // person's server named with underscores. The prefix has to be read past one,
  // or the ask-a-person guard and the one web-search grant never see the tool
  // they are meant to decide about.
  it("reads the tool of a server whose own name has underscores", () => {
    for (const tool of ["mcp__brave__web_search", "mcp__acme_docs__web_search", "mcp__acme_docs_team__search_web"]) {
      expect(autoVerdict("auto", tool).source, tool).toBe("web-search");
    }
  });

  it("keeps a question for the person under Full access, whatever the server is called", () => {
    for (const tool of ["AskUserQuestion", "mcp__my_agent__ask_user", "mcp__acme_docs_team__ask_user"]) {
      expect(autoVerdict("full", tool), tool).toEqual({ approve: null, source: "no-grant" });
    }
  });
});

describe("an MCP server whose own name is awkward", () => {
  const names = ["mcp__a__b__ask_user", "mcp__acme___ask_user", "mcp__acme_docs__AskUserQuestion", "mcp__my_agent__ask_user"];
  it("still sees a question for a person behind a double or trailing underscore", () => {
    for (const tool of names) {
      expect(asksAPerson(tool), tool).toBe(true);
      expect(autoVerdict("full", tool), tool).toEqual({ approve: null, source: "no-grant" });
    }
    expect(asksAPerson("mcp__acme_docs__send_message")).toBe(false);
    expect(asksAPerson(undefined)).toBe(false);
  });

  it("still sees the web search behind a double or trailing underscore", () => {
    for (const tool of ["mcp__a__b__web_search", "mcp__acme___web_search"]) {
      expect(autoVerdict("auto", tool).source, tool).toBe("web-search");
    }
  });
});

describe("delegatedApprovalMode", () => {
  const base = { senderIsChief: true, senderMode: "full" as const, sameBot: false, recipientMode: "ask" as const, recipientDriverKind: "claudeAgent" };
  it("passes a Full-access Chief's access to the teammate it delegates to", () => {
    expect(delegatedApprovalMode(base)).toBe("full");
    for (const recipientDriverKind of ["codex", "claudeAgent", "antigravityAgent", "cursorAgent", "grokAgent", "opencodeGo"]) {
      expect(delegatedApprovalMode({ ...base, recipientDriverKind })).toBe("full");
    }
  });
  it("passes an Approve-for-me or Auto-accept-edits Chief's level on too", () => {
    expect(delegatedApprovalMode({ ...base, senderMode: "auto" })).toBe("auto");
    expect(delegatedApprovalMode({ ...base, senderMode: "edits" })).toBe("edits");
    // A Chief's own Custom config reads as Approve for me for a teammate.
    expect(delegatedApprovalMode({ ...base, senderMode: "custom", recipientDriverKind: "codex" })).toBe("auto");
  });
  it("passes nothing on from an ordinary bot, a Chief on Ask, or a bot to itself", () => {
    expect(delegatedApprovalMode({ ...base, senderIsChief: false })).toBeNull();
    expect(delegatedApprovalMode({ ...base, senderMode: "ask" })).toBeNull();
    expect(delegatedApprovalMode({ ...base, sameBot: true })).toBeNull();
  });
  it("never lowers a teammate, and leaves one on Custom with its own config", () => {
    expect(delegatedApprovalMode({ ...base, senderMode: "auto", recipientMode: "full" })).toBeNull();
    expect(delegatedApprovalMode({ ...base, senderMode: "auto", recipientMode: "auto" })).toBeNull();
    expect(delegatedApprovalMode({ ...base, senderMode: "full", recipientMode: "auto" })).toBe("full");
    expect(delegatedApprovalMode({ ...base, senderMode: "edits", recipientMode: "auto" })).toBeNull();
    expect(delegatedApprovalMode({ ...base, recipientMode: "custom", recipientDriverKind: "codex" })).toBeNull();
  });
  it("steps down to the next level the teammate's engine has", () => {
    // Full runs on every engine (omb #2808): the Chief's Full stays Full,
    // including engines with no permissive mode of their own.
    expect(delegatedApprovalMode({ ...base, recipientDriverKind: "hermesAgent" })).toBe("full");
    expect(delegatedApprovalMode({ ...base, recipientDriverKind: undefined })).toBe("full");
    // Codex has no Auto-accept edits (its Ask already writes the workspace).
    expect(delegatedApprovalMode({ ...base, senderMode: "edits", recipientDriverKind: "codex" })).toBeNull();
    expect(delegatedApprovalMode({ ...base, senderMode: "auto", recipientDriverKind: "codex" })).toBe("auto");
  });
  it("never passes Full access to a bot a member owns on an organization server", () => {
    // Owner rule until per-owner containers: an admin's Full Chief handing work
    // to a member's bot, in a Direct or a room, leaves that bot on Ask.
    expect(delegatedApprovalMode({ ...base, recipientMemberOwned: true })).toBe("auto");
    expect(delegatedApprovalMode({ ...base, recipientMemberOwned: true, recipientMode: "auto" })).toBeNull();
    expect(delegationInheritsFullAccess({ senderIsChief: true, senderHasFullAccess: true, sameBot: false, recipientDriverKind: "claudeAgent", recipientMemberOwned: true })).toBe(false);
    expect(delegationInheritsFullAccess({ senderIsChief: true, senderHasFullAccess: true, sameBot: false, recipientDriverKind: "claudeAgent", recipientMemberOwned: false })).toBe(true);
  });
  it("Full answers a Sagax approval-gate card; other levels keep the native decision", () => {
    expect(autoVerdict("full", "other", { sagaxGate: true }).source).toBe("full-access");
    for (const mode of ["auto", "custom", "edits", "ask"] as const) {
      expect(autoVerdict(mode, "other", { sagaxGate: true }).approve).toBeNull();
    }
  });
  it("keeps explicit organization asks, denies and security keys ahead of Full at the gate; a safety hold is the person's to skip at Full (#1905)", () => {
    for (const behavior of ["ask", "deny"] as const) {
      expect(autoVerdict("full", "other", { sagaxGate: true, customRule: { behavior, id: "orule_required" } }).source).toBe(`custom-rule-${behavior}`);
      // a rule names itself even when the review would also hold the call
      expect(autoVerdict("full", "other", { sagaxGate: true, safetyHold: true, customRule: { behavior, id: "orule_required" } }).source).toBe(`custom-rule-${behavior}`);
    }
    expect(autoVerdict("full", "other", { sagaxGate: true, safetyHold: true })).toEqual({ approve: "approved other (full access)", source: "full-access" });
    expect(autoVerdict("full", "other", { sagaxGate: true, stepUpRequired: ["destructive"] }).approve).toBeNull();
  });
  it("answers a gate card only from the person's own saved Allow rule", () => {
    for (const mode of ["full", "auto", "custom", "edits", "ask"] as const) {
      expect(autoVerdict(mode, "other", { sagaxGate: true, ruleAllowed: true }).source).toBe("allow-rule");
      expect(Boolean(autoVerdict(mode, "other", { sagaxGate: true, ruleAllowed: false }).approve)).toBe(mode === "full");
    }
  });
});

describe("an engine connector's outward call (review of #943)", () => {
  it("the driver's outward reading holds the card like a send, at Auto and Ask", () => {
    for (const mode of ["auto", "ask"] as const) {
      expect(autoVerdict(mode, "other", { outbound: true, toolName: "outlook__whatever" })).toEqual({ approve: null, source: "outbound-guard" });
    }
  });
  it("a safety review's read-only verdict never answers an outward call", () => {
    expect(autoVerdict("auto", "other", { outbound: true, safetyAllow: true }).approve).toBeNull();
    expect(autoVerdict("auto", "mcp__claude_ai_Microsoft_365__outlook_create_event", { safetyAllow: true }).approve).toBeNull();
  });
  it("Full access is unchanged (no new exception)", () => {
    expect(autoVerdict("full", "other", { outbound: true }).source).toBe("full-access");
  });
});

describe("in-app peer tools (#1905)", () => {
  it("Approve for me answers send_to_bot as a Sagax tool once it is not outbound", () => {
    for (const tool of ["send_to_bot", "agents__send_to_bot", "mcp__agents__send_to_bot"]) {
      expect(autoVerdict("auto", tool, { sagaxInternal: true, toolName: tool }).source, tool).toBe("sagax-internal");
      expect(autoVerdict("ask", tool, { sagaxInternal: true, toolName: tool }).source, tool).toBe("sagax-internal");
    }
  });
  it("Approve for me answers post_to_room the same way", () => {
    expect(autoVerdict("auto", "agents__post_to_room", { sagaxInternal: true, toolName: "agents__post_to_room" }).source).toBe("sagax-internal");
  });
  it("Full access still answers them", () => {
    expect(autoVerdict("full", "agents__send_to_bot").source).toBe("full-access");
    expect(autoVerdict("full", "agents__post_to_room").source).toBe("full-access");
  });
  it("a real outbound send still holds under Approve for me", () => {
    expect(autoVerdict("auto", "SLACK_SEND_MESSAGE")).toEqual({ approve: null, source: "outbound-guard" });
    // A mail send is held one step earlier, by the draft rule.
    expect(autoVerdict("auto", "GMAIL_SEND_EMAIL")).toEqual({ approve: null, source: "email-draft-required" });
  });
});
