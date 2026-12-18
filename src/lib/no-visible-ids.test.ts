// Guard for the owner's rule (2026-10-19): "N'affiche JAMAIS des GUID, on ne
// comprend rien." Key screens and labels are rendered with fixtures whose
// ids are UUIDs (bots, conversations, people, engines, accounts, folders);
// the test fails when a UUID, whole or cut short, reaches visible text. An
// id may stay in a tooltip (title) or a Copy action: attributes are not
// visible text and are left out.
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { containsUuid, isOpaqueId, quotedIdOr, readableOr, sagaxFolder } from "../../shared/human-id";
import { setLocale, t } from "@/lib/i18n";
import type { Bot, Message } from "@/state/store";

vi.mock("@/lib/perspicax-org", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/perspicax-org")>(),
  usePerspicaxOrg: () => null,
}));

const { botLabel, engineLabel, personLabel } = await import("./human-label");
const { humanPath, shortPath } = await import("./short-path");
const { VerifyCard } = await import("@/components/VerifyCard");
await import("@/components/dev-pods/all-pods");
const { devPodDefinitions } = await import("@/components/dev-pods/registry");
const { environmentData } = await import("@/components/dev-pods/pods/environment");
const { folderLabel } = await import("@/components/dev-pods/sources");

const { runAsOptionLabel } = await import("@/components/routines/RunAsField");
const { ownerLabel } = await import("@/components/settings/OrgSharing");
const { recipientLabel } = await import("@/components/bot-settings/AllowedRecipientsRow");
const { ResourceUsageBody } = await import("@/components/resource-usage/ResourceUsageCard");
const { ConnectorSetupBody } = await import("@/components/connector-setup/ConnectorSetupCard");
const { resolveConnectorSetupTarget } = await import("../../shared/connector-setup");
const { OutboundCard } = await import("@/components/OutboundCard");
const { ToolActivity } = await import("@/components/ToolActivity");
const { RoutineChangeLine } = await import("@/components/RoutineToggleLine");
const { BotEmailAddressCard } = await import("@/components/bot-settings/BotEmailAddress");
const { BotMailAddressLine } = await import("@/components/TypedTriggers");
const { BotReachMeCard } = await import("@/components/bot-settings/BotReachMe");
const { reachMeFrom } = await import("@/lib/reach-me");
const { ModeChoice } = await import("@/components/bot-wizard/BotWizard");
const { newWizardDraft } = await import("../../shared/bot-wizard");
const { ApprovalsJournal } = await import("@/components/approvals/ApprovalsJournal");
const { RuleTestResults } = await import("@/components/approvals/RuleTest");
const { OutcomesCard } = await import("@/components/bot-profile/BotProfilePage.tsx-parts/Outcomes");
const { outcomesOf } = await import("../../shared/outcomes");
const { productRows } = await import("@/components/plugins/ProductRows");
const { boardWindow } = await import("@/components/record-window/board/BoardWindow");
const { invoiceWindow } = await import("@/components/record-window/invoice/InvoiceWindow");
const { parseDetailPage } = await import("@/lib/record-detail");
const { parseRecordCard } = await import("../../shared/record-cards");
const { ProductDetailView } = await import("@/components/plugins/ProductDetailView");
const { AccountProfile } = await import("@/components/record-window/account/AccountProfile");
const { cardTicketRows, profileView } = await import("@/components/record-window/account/account-model");
const { TicketGrid } = await import("@/components/record-window/TicketGrid");

const { RemoteSessionRowView } = await import("@/components/remote-session/RemoteSessionsTable");
const { computersFixture } = await import("../gallery/my-profile-computers-fixture");

const BOT_ID = "5752d21c-e77c-4a83-84f0-66048216a5df";
const THREAD_ID = "d4eb1f10-ceef-428a-afdd-d53d1194c2e7";
const PERSON_ID = "pr_0b6f3c1e-2d4a-4c55-9a3b-7e1f00c2d9aa";
const ENGINE_ID = "claude-3f2a9d10-6b7c-4e21-8a0f-5c4d3e2b1a09";
const ACCOUNT_ID = "ca_9Xk2LmQ7pR4tV8wZ1yB3nC6d";
const TASK_FOLDER = `/Users/ann/Library/Application Support/Sagax/task-workspaces/${BOT_ID}/${THREAD_ID}`;

/** The text a person sees: markup without tags or attributes. */
function visibleText(element: ReactElement): string {
  return renderToStaticMarkup(element)
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, "\"")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function expectNoUuid(text: string): void {
  expect(containsUuid(text), `a UUID is visible: ${text}`).toBe(false);
}

describe("shared/human-id", () => {
  it("recognises UUIDs, whole or cut short, and other opaque ids", () => {
    expect(isOpaqueId(THREAD_ID)).toBe(true);
    expect(isOpaqueId(PERSON_ID)).toBe(true);
    expect(isOpaqueId(ENGINE_ID)).toBe(true);
    expect(isOpaqueId(ACCOUNT_ID)).toBe(true);
    expect(isOpaqueId("9f86d081884c7d659a2feaa0c55ad015a3bf4f1b")).toBe(true);
    expect(containsUuid("d4eb1f10-ceef-428a-afdd-d53d119…")).toBe(true);
    expect(containsUuid("Environment d4eb1f10-ceef-428a")).toBe(true);
    expect(isOpaqueId("21m00Tcm4TlvDq8ikWAM")).toBe(true);
    for (const name of ["claude", "Pepper", "sagax", "feat/login-redirect", "ann@example.com", "build-01", "work-2024-10-19", "team_engineeringplatform", "release-candidatebuildnotes", "codex-2", "ara"]) {
      expect(isOpaqueId(name), name).toBe(false);
      expect(containsUuid(name), name).toBe(false);
    }
  });

  it("names the folders Sagax makes after ids", () => {
    expect(sagaxFolder(TASK_FOLDER)).toEqual({ kind: "conversation", rest: [] });
    expect(sagaxFolder(`${TASK_FOLDER}/src/app`)).toEqual({ kind: "conversation", rest: ["src", "app"] });
    expect(sagaxFolder(`/data/parallel-worktrees/${BOT_ID}/${THREAD_ID}`)).toEqual({ kind: "parallel", rest: [] });
    expect(sagaxFolder(`/data/workspaces/${BOT_ID}`)).toEqual({ kind: "bot", rest: [] });
    expect(sagaxFolder("/Users/ann/work/sagax")).toBeNull();
  });

  it("keeps a readable name and replaces an opaque one", () => {
    expect(readableOr("Work", "Account 1")).toBe("Work");
    expect(readableOr(ACCOUNT_ID, "Account 1")).toBe("Account 1");
    expect(quotedIdOr("ghost", "the selected engine")).toBe("\"ghost\"");
    expect(quotedIdOr(ENGINE_ID, "the selected engine")).toBe("the selected engine");
  });
});

describe("no UUID on screen", () => {
  setLocale("en");

  it("My computers names a session even when its host, bot and account are opaque ids", () => {
    const { session } = computersFixture();
    const text = visibleText(createElement(RemoteSessionRowView, {
      profile: true, row: { ...session, host: THREAD_ID, botLabel: BOT_ID, user: PERSON_ID },
      admin: false, now: Date.now(), onControl: () => {}, onLogs: () => {}, onEnd: () => {}, onRevoke: () => {},
    }));
    expectNoUuid(text);
    expect(text).toContain("Computer");
  });

  it("paths read as folders, never as ids", () => {
    expect(shortPath(TASK_FOLDER, "/Users/ann")).toBe(t("folder.conversation"));
    expect(shortPath(`${TASK_FOLDER}/src`, "/Users/ann")).toBe(`${t("folder.conversation")}/src`);
    expect(shortPath("/Users/ann/work", "/Users/ann")).toBe("~/work");
    expectNoUuid(humanPath(`/srv/cache/${THREAD_ID}/out`));
    expect(folderLabel(TASK_FOLDER)).toBe(t("folder.conversation"));
    expect(folderLabel(`${TASK_FOLDER}/web`)).toBe("web");
    expect(folderLabel("/Users/ann/sagax")).toBe("sagax");
  });

  it("the Environment card names the folder and the branch, the id only in tooltips", () => {
    const definition = devPodDefinitions().find((entry) => entry.id === "environment")!;
    const branchRow: Message = {
      id: "m1", role: "bot", kind: "activity", at: 1,
      tool: { name: "Bash", ok: true, summary: `git switch sagax/parallel-${THREAD_ID.slice(0, 12)}`, output: `Switched to branch 'sagax/parallel-${THREAD_ID.slice(0, 12)}'` },
    };
    const bot = { id: BOT_ID, threadId: THREAD_ID, name: "Pepper", cwd: TASK_FOLDER, computer: "local", messages: [branchRow], tasks: [] } as unknown as Bot;
    const data = environmentData({ bot, task: undefined, messages: [branchRow], computerStart: undefined });
    expect(data).not.toBeNull();
    const markup = renderToStaticMarkup(createElement(definition.Body, { data, ctx: { bot, task: undefined, messages: [branchRow], threadKey: `${BOT_ID}:${THREAD_ID}`, computerStart: undefined, dispatch: () => undefined } }));
    const text = visibleText(createElement(definition.Body, { data, ctx: { bot, task: undefined, messages: [branchRow], threadKey: `${BOT_ID}:${THREAD_ID}`, computerStart: undefined, dispatch: () => undefined } }));
    expectNoUuid(text);
    expect(text).toContain(t("folder.conversation"));
    expect(text).toContain(t("folder.parallelBranch"));
    // the full path stays reachable for support, in the tooltip
    expect(markup).toContain(`title="${TASK_FOLDER}"`);
  });

  it("a project place names the computer or says nowhere, never the device id", async () => {
    const { projectPlace } = await import("./project-place");
    const context = { userId: PERSON_ID, placeLabels: {}, desktops: [], currentDesktopId: null };
    const elsewhere = projectPlace(
      { projectId: "nimbus" },
      { computer: "local", host: { kind: "machine" as const, userId: "else", deviceId: THREAD_ID } },
      context,
    );
    expect(elsewhere.kind).toBe("elsewhere");
    expect(elsewhere.name).toBe(null);
    expect(elsewhere.folder).toBe(null);
    const unknown = projectPlace(
      { projectId: "nimbus", cwd: TASK_FOLDER },
      { computer: "local" },
      { ...context, currentDesktopId: THREAD_ID },
    );
    expect(unknown.name).toBe(null);
    expect(unknown.known).toBe(false);
  });

  it("a project's place line names the place and the folder, never the project, bot or device id (#8195)", async () => {
    const { projectPlaceWords } = await import("./project-view");
    const { ProjectPlaceLine } = await import("@/components/projects/ProjectPlaceLine");
    const folder = { id: THREAD_ID, name: "Nimbus", project: { place: { where: "this_computer" as const, device: THREAD_ID, folder: TASK_FOLDER }, updatedAt: 1 } };
    const context = { userId: PERSON_ID, placeLabels: {}, desktops: [], currentDesktopId: null };
    const words = projectPlaceWords(folder, { computer: "local" }, context, "/Users/ann");
    expect(words.label).toBe(`${t("projects.place.otherComputer")} · ${t("folder.conversation")}`);
    expectNoUuid(words.label);
    expectNoUuid(visibleText(createElement(ProjectPlaceLine, { words })));
  });

  it("the This run card shows commands and labels, not step ids", () => {
    const text = visibleText(createElement(VerifyCard, {
      steps: [
        { id: THREAD_ID, label: "ssh", command: "ssh build-01 \"df -h\"", status: "passed", dryRun: false, verified: false },
        { id: BOT_ID, label: "git commit", command: "git commit -m \"Fix\"", status: "running", dryRun: false, verified: false },
      ],
      canSave: true, skill: null, onDismiss: () => undefined, onSave: () => undefined,
    }));
    expectNoUuid(text);
    expect(text).toContain("ssh build-01");
  });

  it("the usage card names the computer, never a sampler id or a UUID in its host name", () => {
    const text = visibleText(createElement(ResourceUsageBody, {
      view: { samplerId: "ru_0123456789abcdef01", target: "host", label: "Serveur web", hostLabel: BOT_ID },
      snapshot: { id: "ru_0123456789abcdef01", state: "live", host: { hostname: `srv ${THREAD_ID}`, os: "Linux" }, frames: [{ t: 1, cpu: { total: 5 }, mem: null, disk: null, net: null, volumes: [{ name: `/mnt/${PERSON_ID}`, used: 1, total: 2 }] }] },
      scheme: "light",
    }));
    expectNoUuid(text);
    expect(text).not.toContain("ru_0123456789abcdef01");
  });

  it("the Connect card names the connector, never its card id, its owner digest or a UUID", () => {
    const view = { id: "cs_0123456789abcdef01", connector: "microsoft-teams", label: "Microsoft Teams", provider: "grok" as const, url: "https://grok.com/connectors", status: "pending" as const, owner: "0123456789abcdef", createdAt: 1 };
    const text = visibleText(createElement(ConnectorSetupBody, { view, checking: false, opened: true, onConnect: () => undefined, onDone: () => undefined }));
    expectNoUuid(text);
    expect(text).toContain("Microsoft Teams");
    expect(text).not.toContain("cs_0123456789abcdef01");
    expect(text).not.toContain("0123456789abcdef");
    // a bot that passes an id as the connector's name gets no card at all
    expect(resolveConnectorSetupTarget(BOT_ID)).toBeNull();
  });

  it("a phone call and a purchase card name the bot and the shop, never the record id (parité R13)", () => {
    setLocale("fr");
    const base = { id: THREAD_ID, role: "bot" as const, kind: "text" as const, text: "", at: 0 };
    const call = { ...base, outbound: { kind: "call" as const, id: "call_0123456789abcdef", status: "pending" as const, botName: "Rocket", destination: "+1 514 555 0142", from: "+1 438 555 0100", purpose: "Confirmer", script: "Bonjour", callback: "+1 438 555 0199" } } as unknown as Message;
    const pay = { ...base, outbound: { kind: "purchase" as const, id: "pay_0123456789abcdef", status: "done" as const, botName: "Rocket", merchant: "Boutique", amount: "45.20", currency: "CAD", items: [{ name: "Câble", quantity: 3 }], orderRef: "A-1" } } as unknown as Message;
    for (const message of [call, pay]) {
      const text = visibleText(createElement(OutboundCard, { message }));
      expectNoUuid(text);
      expect(text).not.toMatch(/(call|pay)_[0-9a-f]{16}/);
    }
    expect(visibleText(createElement(OutboundCard, { message: call }))).toContain("Appel vers +1 514 555 0142");
    expect(visibleText(createElement(OutboundCard, { message: call }))).toContain("Ne pas appeler");
    expect(visibleText(createElement(OutboundCard, { message: pay }))).toMatch(/3 articles achetés · 45,20\s\$/);
    setLocale("en");
  });

  it("a tool card's opened call shows its arguments without the ids (Copy keeps them)", () => {
    const text = visibleText(createElement(ToolActivity, {
      tool: { name: "Read", ok: true, input: JSON.stringify({ bot_id: BOT_ID, threads: [THREAD_ID], note: "kept" }) },
      cardAt: 1, defaultOpen: true,
    }));
    expect(text).toContain("Arguments");
    expect(text).toContain("kept");
    expectNoUuid(text);
  });

  it("the wizard's drafts to resume name the bot, or a plain word, never its id", () => {
    const draft = (botName: string) => ({ ...newWizardDraft({ botId: BOT_ID, owner: PERSON_ID, origin: "new", mode: "manual", now: 1 }), botName, guidedThreadId: THREAD_ID });
    const text = visibleText(createElement(ModeChoice, { busy: null, guideName: "Chef", drafts: [draft("Nova"), draft("")], onChoose: () => {}, onResume: () => {}, onDiscard: () => {} }));
    expect(text).toContain("Nova");
    expect(text).toContain(t("botWizard.unnamed"));
    expect(containsUuid(text)).toBe(false);
  });

  it("a routine change line names the routine, never its id", () => {
    const event = { action: "updated" as const, turnKey: "u1", routines: [{ id: THREAD_ID, name: "Revue des billets ACME", botId: BOT_ID }] };
    for (const action of ["created", "updated", "deleted"] as const) {
      expectNoUuid(visibleText(createElement(RoutineChangeLine, { event: { ...event, action }, canOpen: () => true, onOpen: () => {} })));
    }
  });

  it("allowed recipients name a bot, never its id (parité 1C)", () => {
    const bots = [{ id: BOT_ID, name: "Quasar" }];
    expect(recipientLabel(`bot:${BOT_ID}`, bots)).toEqual({ text: "Quasar", title: BOT_ID });
    expectNoUuid(recipientLabel(`bot:${THREAD_ID}`, bots).text);
    expect(recipientLabel("email:ana@example.com", bots).text).toBe("ana@example.com");
  });

  it("the bot email address row and the trigger's address line show the address, never the bot's id (B21)", () => {
    // an address shows once it receives mail (#3294, #3371: a disabled one is hidden)
    const mail = { available: true, address: "nimbus@bots.example.org", enabled: true };
    for (const element of [createElement(BotEmailAddressCard, { mail }), createElement(BotMailAddressLine, { mail })]) {
      const text = visibleText(element);
      expectNoUuid(text);
      expect(text).toContain("nimbus@bots.example.org");
      expect(text).not.toContain(BOT_ID);
    }
  });

  it("Reach me names channels and the Telegram bot by its @username, never an id (2026-10-26)", () => {
    const view = reachMeFrom({ saved: true, settings: { channels: ["telegram", "sms"], smsNumber: "+15145550123", hours: { always: true } }, channels: { telegram: { ready: true, connected: true, username: "my_sagax_bot" }, sms: { ready: false, reason: `bot ${BOT_ID}` } } });
    const actions = { onSave: async () => ({ ok: true as const }), onTelegramConnect: async () => ({ ok: true as const }), onTelegramDisconnect: async () => {} };
    const text = visibleText(createElement(BotReachMeCard, { view, actions }));
    expectNoUuid(text);
    expect(text).toContain("@my_sagax_bot");
  });

  it("people, bots, engines and accounts read by name or a plain word", () => {
    const labels = [
      personLabel(undefined, PERSON_ID),
      personLabel("", "ann@example.com", PERSON_ID),
      botLabel(undefined, BOT_ID),
      engineLabel(undefined, ENGINE_ID),
      personLabel(undefined, PERSON_ID),
      runAsOptionLabel({ principalId: PERSON_ID, name: "", selectable: false }),
      ownerLabel({ ownerName: "", ownerPrincipalId: PERSON_ID } as Parameters<typeof ownerLabel>[0]),
    ];
    for (const label of labels) {
      expectNoUuid(label);
      expect(isOpaqueId(label), label).toBe(false);
    }
    expect(personLabel(undefined, PERSON_ID)).toBe(t("ids.unknownPerson"));
    expect(personLabel("", "ann@example.com", PERSON_ID)).toBe("ann@example.com");
    expect(botLabel(undefined, BOT_ID)).toBe(t("ids.deletedBot"));
    expect(engineLabel(undefined, ENGINE_ID)).toBe(t("ids.removedEngine"));
    expect(engineLabel(undefined, "claude")).toBe("claude");
  });
  it("the Journal names the bot, the action and the rule, never an id (2026-10-26)", () => {
    const entries = [
      { key: `${THREAD_ID}:${BOT_ID}`, at: "2026-10-26T12:00:00.000Z", botId: BOT_ID, botName: "Quasar", threadId: THREAD_ID, requestId: THREAD_ID,
        tool: "Bash", summary: `rm -rf /srv/${BOT_ID}`, outcome: "denied" as const, decider: "custom-rule" as const, source: "custom-rule-deny",
        ruleText: `supprimer dans /srv/${THREAD_ID}`, ruleId: THREAD_ID, askedBy: "level" as const, askedSource: "no-grant" },
      { key: `run:${THREAD_ID}`, at: "2026-10-26T12:01:00.000Z", botId: BOT_ID, botName: BOT_ID, threadId: THREAD_ID, tool: `mcp__${BOT_ID}__read`,
        outcome: "allowed" as const, decider: "grant" as const, guard: { allow: false, reason: "speaker_not_granted", mode: "shadow", scope: "agents:admin" }, answeredBy: PERSON_ID },
    ];
    expectNoUuid(visibleText(createElement(ApprovalsJournal, { data: { entries, days: 7 }, loading: false, days: 7, query: "", onQuery: () => {} })));
    expectNoUuid(visibleText(createElement(RuleTestResults, { result: {
      days: 7, scanned: 2, matched: 1, counts: { allowed: 0, asked: 0, denied: 1, cardStays: 0, changed: 1 },
      hits: [{ key: THREAD_ID, at: "2026-10-26T12:00:00.000Z", botName: "Quasar", tool: "Bash", summary: `cat /srv/${BOT_ID}`, actual: "allowed", would: "denied", changed: true }],
    } })));
  });

  it("the Outcomes tab names each outcome, routine and run by its words, never an id (#4098)", () => {
    const routines = [
      { id: THREAD_ID, botId: BOT_ID, name: "Morning digest", prompt: "", target: "bot", runOn: "maus", enabled: true, durationMinutes: 10, schedule: { type: "cron", expression: "0 7 * * 1-5", timeZone: "UTC" }, nextRunAt: null, createdAt: 1, updatedAt: 1 },
      { id: BOT_ID, botId: BOT_ID, name: "Vendor follow-up", prompt: "", target: "bot", runOn: "maus", enabled: false, durationMinutes: 10, schedule: { type: "cron", expression: "0 9 * * 1", timeZone: "UTC" }, nextRunAt: null, createdAt: 2, updatedAt: 2, autoPaused: { at: 5, failures: 5, runId: PERSON_ID } },
    ] as never[];
    const runs = [
      { id: PERSON_ID, routineId: BOT_ID, routineName: "Vendor follow-up", botId: BOT_ID, target: "bot", runOn: "maus", manual: false, status: "failed", scheduledFor: 4, createdAt: 4, finishedAt: 5, error: "The mail account is signed out." },
      { id: ACCOUNT_ID, routineId: THREAD_ID, routineName: "Morning digest", botId: BOT_ID, target: "bot", runOn: "maus", manual: false, status: "completed", scheduledFor: 3, createdAt: 3, finishedAt: 3, output: "Twelve emails read." },
    ] as never[];
    const outcomes = outcomesOf(routines, runs, [], 10);
    const actions = { onReply: () => {}, onOpenRoutine: () => {}, onOpenRun: () => {}, onAsk: () => {}, onNewOutcome: () => {} };
    const text = visibleText(createElement(OutcomesCard, { outcomes, routines, runs, loadState: "ready", actions, defaultOpen: outcomes.map((outcome) => outcome.id) }));
    expectNoUuid(text);
    expect(text).toContain("Morning digest");
    expect(text).toContain("Vendor follow-up");
  });
  it("a board's and an invoice's windows name their tickets, companies, people and lines, never their ids (M-20261127-140)", () => {
    const ref = (kind: string, id: string) => ({ product: "nimbus_desk", kind, id });
    const pages: Record<string, unknown> = {
      tickets: parseDetailPage("tickets", { lines: [{
        id: THREAD_ID, ref: ref("ticket", THREAD_ID), number: "#300124", summary: "Partnership", company: "Acme", company_ref: ref("company", BOT_ID), status: "Waiting", status_tone: "waiting",
        priority: "3: Medium", priority_level: "normal", type: "Admin", owner: "Noor Haddad", owner_ref: ref("member", BOT_ID), mine: true, opened: "2026-11-20T10:00:00-05:00",
        next: { state: "planned", start: "2026-12-14T14:30:00-05:00", people: [{ name: "Noor Haddad", ref: ref("member", BOT_ID), seen: true }] },
      }] }, () => () => {}).page,
      stats: parseDetailPage("stats", { lines: [{ week: "2026-11-23", opened: 3, closed: 2 }], first_response: { text: "38 min" } }, () => () => {}).page,
      document: parseDetailPage("document", {
        document: { issued: "2026-10-01", due: "2026-10-31", billed_to: { name: "Acme", ref: ref("company", BOT_ID), attention: "Ada" }, links: [{ label: "#300124", ref: ref("ticket", THREAD_ID) }], total: "$10.00", balance: "$10.00", owed: true, steps: [{ step: "issued", at: "2026-10-01", done: true }] },
        lines: [{ id: THREAD_ID, label: "Support", detail: "1 h", amount: "$10.00", ref: ref("ticket", THREAD_ID) }],
      }, () => () => {}).page,
      payments: parseDetailPage("payments", { lines: [{ id: THREAD_ID, date: "2026-11-20", type: "Transfer", amount: "$5.00", by: "Noor Haddad" }] }, () => () => {}).page,
      history: parseDetailPage("history", { lines: [{ id: THREAD_ID, at: "2026-11-15T08:00:00-05:00", text: "Reminder sent", tone: "done" }] }, () => () => {}).page,
    };
    const detail = {
      counts: { tickets: 1, payments: 1, history: 1 }, countError: "", ready: true, can: () => true,
      section: (tab: string) => ({ page: pages[tab], loading: false, error: "" }), want: () => {}, write: async () => {}, choices: async () => [],
    } as never;
    const card = (kind: string, title: string) => parseRecordCard({ product: { id: "nimbus_desk", name: "Nimbus Desk" }, kind: { id: kind, name: kind }, id: THREAD_ID, number: kind === "board" ? "Support" : "F-10391", title, notes: { state: "none", items: [] }, cached: false })!;
    const now = Date.parse("2026-11-27T13:50:00-05:00");
    const views = ["list", "columns", "data"].map((tab) => boardWindow({ card: card("board", "Support board"), detail, type: "nimbus_desk/board", now, view: { tab: tab as "list", quick: "all", owner: "", filter: { text: "" } }, onView: () => {} }));
    const invoices = ["invoice", "payments", "history"].map((tab) => invoiceWindow({ card: card("invoice", "Acme"), record: ref("invoice", THREAD_ID), detail, type: "nimbus_desk/invoice", now, view: { tab: tab as "invoice" }, onView: () => {}, onRemind: () => {} }));
    const text = visibleText(createElement("div", null, ...[...views, ...invoices].flatMap((layout, index) => [createElement("div", { key: `t${index}` }, layout.tabs), createElement("div", { key: `b${index}` }, layout.body)])));
    expectNoUuid(text);
    expect(text).toContain("Partnership");
    expect(text).toContain("Noor Haddad");
    expect(text).toContain("Support");
    expect(text).toContain("Reminder sent");
  });
  it("a Perspicax product's row and page name the product and its roles, never its id (#4185)", () => {
    const product = {
      id: BOT_ID, name: "Service Desk", state: "key_refused" as const, stateCode: "unauthorized",
      roles: [{ name: "Technicians", mode: "read", personal: false }, { name: PERSON_ID, mode: "compact", personal: true }], actions: ["set_own_key" as const, "test" as const],
      key: { source: "own" as const, own: true, named: true, kind: "api_key", name: THREAD_ID, ending: "a1b2", endingSlot: "token", lastTest: { at: "2026-11-13T10:00:00.000Z", ok: false, status: 401, code: "unauthorized" } },
      form: { kind: "api_key", fields: [{ slot: "token", label: { en: "API token" }, secret: true, required: true }] },
      consoleUrl: `https://console.example.test/products/${BOT_ID}`,
    };
    const rows = productRows([product], { bots: [], setProducts: () => {}, onOpen: () => {} });
    const text = visibleText(createElement("div", null, rows[0]!.node, createElement(ProductDetailView, { product, onChanged: () => {}, onBack: () => {} })));
    expectNoUuid(text);
    expect(text).toContain("Service Desk");
    expect(text).toContain("Technicians");
  });
  it("a company's window names its contacts and its tickets, never their ids (M-20261127-101)", () => {
    const ref = (kind: string, id: string) => ({ product: "nimbus_desk", kind, id });
    const card = parseRecordCard({
      product: { id: "nimbus_desk", name: "Nimbus Desk" }, kind: { id: "company", name: "Company" }, id: "7310", number: "Acme", title: "Acme",
      people: [{ role: "contact", label: "Main contact", name: "Ada Lindqvist", ref: ref("contact", BOT_ID) }],
      fields: [{ label: "Phone", value: "418 555-0100", type: "phone" }],
      lines: { state: "ok", title: "Open tickets", total: 1, items: [{ label: "Printer offline", detail: "New", ref: ref("ticket", THREAD_ID) }] },
      notes: { state: "none", items: [] }, cached: false,
    })!;
    const view = profileView("company", card, undefined, "en");
    const text = visibleText(createElement("div", null,
      createElement(AccountProfile, { kind: "company", view, when: { now: 0 }, shown: new Set(["sheet", "tickets"] as const), onTab: () => {} }),
      createElement(TicketGrid, { type: "nimbus_desk/company", rows: cardTicketRows(card)!.rows, label: "Tickets", now: 0 })));
    expectNoUuid(text);
    expect(text).toContain("Ada Lindqvist");
    expect(text).toContain("Printer offline");
  });
  it("a computer order row names the computer and Cloud, never the device key (D-20261207-056)", async () => {
    const { MyDevicesList } = await import("@/components/remote-session/MyDevicesList");
    setLocale("en");
    const text = visibleText(createElement(MyDevicesList, {
      devices: [{
        key: THREAD_ID, name: "Laptop", kind: "computer" as const, platform: "darwin", online: false,
        lastSeenAt: 1, access: "ask" as const, current: false, desktopId: THREAD_ID,
      }],
      order: { saved: [`computer:${THREAD_ID}`, "cloud"], onChange: () => {}, cloudLine: "Asleep until a bot needs it" },
    }));
    expectNoUuid(text);
    expect(text).toContain("Laptop");
    expect(text).toContain("Cloud");
  });
  it("the duet layout's Tasks view names each bot, conversation and routine by its words, never an id (#8350)", async () => {
    const { TasksView } = await import("@/components/TasksView");
    const { BotEditorStore, initialState } = await import("@/state/store");
    setLocale("en");
    const now = Date.now();
    const done = "7c1e2d3f-4a5b-4c6d-8e9f-0a1b2c3d4e5f";
    const bot = { id: BOT_ID, threadId: THREAD_ID, name: "Ada", title: "", description: "", color: "green", notifications: true, unread: false,
      modelSelection: { instanceId: ENGINE_ID, model: "m" }, messages: [], tasks: [
        { threadId: THREAD_ID, title: "Weekly tickets", createdAt: now - 7_200_000, updatedAt: now - 3_600_000, activity: "working" },
        { threadId: done, title: "December invoices", createdAt: now - 7_200_000, updatedAt: now - 3_600_000 },
      ] } as unknown as Bot;
    const routine = { id: THREAD_ID, botId: BOT_ID, name: "Morning brief", enabled: true, nextRunAt: now + 3_600_000, schedule: { type: "cron", expression: "0 8 * * *" } };
    const value = {
      state: { ...initialState, connected: true, hydrated: true, selectedId: BOT_ID, config: { profile: { name: "Sample Person" } }, bots: [bot], routines: [routine] },
      dispatch: () => {}, flushBotPatches: async () => null, refreshInstances: async () => {}, refreshModels: async () => {},
    };
    const text = visibleText(createElement(BotEditorStore, { value: value as never, children: createElement(TasksView, { onOpen: () => {} }) }));
    expectNoUuid(text);
    expect(text).toContain("Weekly tickets");
    expect(text).toContain("Morning brief");
    expect(text).toContain("December invoices");
  });
});
