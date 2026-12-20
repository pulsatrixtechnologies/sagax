// An ignored request leaves the main bot's card list, the spoken Today box
// and the connector's waiting list. A key whose request is no longer open
// leaves the ignored set on that read.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { inboxKey, type InboxApproval } from "../../shared/approvals-inbox.ts";
import { waitingEntriesFrom } from "../../shared/waiting-items.ts";
import { createIndexPrimaryApprovals } from "../index-leaves/primaryApprovals.ts";
import { PersonSettingsStore } from "../people/person-settings.ts";
import { createPrimaryApprovals, primaryAnswerable, type PrimaryApprovalsDeps, type PrimaryCard, type PrimaryTurn, type PrimaryWaiting } from "./primary-approvals.ts";

const PERSON = "pr_ada";
const HIDE = inboxKey("t-hide", "hide");
const ARCHIVE = inboxKey("t-archive", "archive");
const GONE = inboxKey("t-gone", "answered");

function cardMessage(requestId: string, title: string, line: string) {
  return {
    id: `m-${requestId}`,
    card: {
      requestId,
      title,
      subtitle: line,
      plain: { title, line },
      options: ["Allow", "Deny"],
    },
  };
}

function permission(threadId: string, requestId: string, title: string, line: string, at: number): InboxApproval {
  return {
    key: inboxKey(threadId, requestId), threadId, requestId, botId: "b1", botName: "Nova",
    scope: "mine", kind: "permission", at, decidable: true, bulk: true,
    messageId: `m-${requestId}`,
    message: cardMessage(requestId, title, line),
  };
}

function offer(threadId: string, requestId: string, text: string, at: number): InboxApproval {
  return {
    key: inboxKey(threadId, requestId), threadId, requestId, botId: "b1", botName: "Nova",
    scope: "mine", kind: "attention", at, decidable: false, bulk: "question",
    messageId: `m-${requestId}`,
    threadTitle: "Notes",
    message: { id: `m-${requestId}`, attention: { items: [{ text }] } },
  };
}

const KEEP_ROW = permission("t-keep", "keep", "Keep the draft", "the draft stays", 1_000);
const HIDE_ROW = permission("t-hide", "hide", "Hide the draft", "the draft goes", 2_000);
const SORT_ROW = offer("t-sort", "sort", "Sort the notes", 3_000);
const ARCHIVE_ROW = offer("t-archive", "archive", "Archive the notes", 4_000);
const ROWS = [KEEP_ROW, HIDE_ROW, SORT_ROW, ARCHIVE_ROW];

const TURN: PrimaryTurn & { actor: { kind: "person"; personKey: string } } = {
  botId: "quasar", botName: "Quasar", person: PERSON,
  message: { id: "m-ask", text: "what is waiting", at: 50_000 },
  actor: { kind: "person", personKey: PERSON },
};

function scene() {
  const dir = mkdtempSync(join(tmpdir(), "ignored-inbox-"));
  const store = new PersonSettingsStore(dir);
  store.setIgnoredApproval(PERSON, HIDE, true);
  store.setIgnoredApproval(PERSON, ARCHIVE, true);
  store.setIgnoredApproval(PERSON, GONE, true);
  const byThread = new Map<string, unknown[]>(ROWS.map((row) => [row.threadId, [row.message]]));
  let pendingOf: (turn: PrimaryTurn) => PrimaryCard[] = () => [];
  let waitingOf: (turn: PrimaryTurn) => PrimaryWaiting[] = () => [];
  const host: Record<string, unknown> = {
    IDENTITY: { kind: "desktop" },
    LOCAL_VAULT_PRINCIPAL: PERSON,
    isPrincipalId: () => true,
    primaryApprovalService: null,
    primaryTurnGate: () => TURN,
    primaryListAuth: () => ({ kind: "loopback" }),
    primaryAnswerable,
    inboxPending: () => ROWS,
    personSettings: store,
    store: {
      messagesFor: (threadId: string) => byThread.get(threadId) ?? [],
      taskByThread: () => undefined,
      isConfidentialThread: () => false,
      bot: () => ({ id: "b1", name: "Nova" }),
    },
    outbound: { primaryPending: () => [] },
    securityKeys: { required: () => [] },
    credentialVault: { pendingPurchases: () => [] },
    createPrimaryApprovals: (deps: PrimaryApprovalsDeps) => {
      pendingOf = deps.pending;
      waitingOf = deps.waiting ?? (() => []);
      return createPrimaryApprovals(deps);
    },
  };
  const service = createIndexPrimaryApprovals(() => host)() as {
    handle: (input: { args: Record<string, unknown>; botId: string; threadId: string; generation: string }) => Promise<{ status: number; body: { text?: string } }>;
  };
  return {
    dir,
    store,
    cards: () => pendingOf(TURN),
    waiting: () => waitingOf(TURN),
    list: () => service.handle({ args: { action: "list" }, botId: TURN.botId, threadId: "t-main", generation: "g" }),
  };
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("an ignored request", () => {
  it("leaves the main bot's card list, and a key of a request that is no longer open leaves the set", () => {
    const open = scene();
    dirs.push(open.dir);
    expect(open.cards().map((card) => card.title)).toEqual(["Keep the draft"]);
    expect(open.store.get(PERSON).ignoredApprovals).toEqual([HIDE, ARCHIVE]);
  });

  it("leaves the spoken Today box: the kept card and the kept offer stay, the ignored ones do not", async () => {
    const open = scene();
    dirs.push(open.dir);
    const listed = await open.list();
    expect(listed.status).toBe(200);
    const text = String(listed.body.text);
    expect(text).toContain("Keep the draft");
    expect(text).toContain("Sort the notes");
    expect(text).not.toContain("Hide the draft");
    expect(text).not.toContain("Archive the notes");
  });

  it("leaves the connector's waiting list", () => {
    const open = scene();
    dirs.push(open.dir);
    const ids = waitingEntriesFrom(open.store.visibleApprovals(PERSON, ROWS), Date.now()).map((entry) => entry.item.id);
    expect(ids).toContain("keep");
    expect(ids).not.toContain("hide");
  });
});
