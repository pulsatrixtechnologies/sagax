// mac_app, the screen and the Apple apps run on the Mac the turn named.
// Travel connected last, so it is the desktop an unnamed call would get.
// Studio is the named computer. Pocket belongs to someone else.
// One of the cases is a room, where two people's turns share a thread.
// A fake bridge only: nothing reaches a Mac.
// The calls go through the internal routes and through the card the product
// answers, the same functions the server wires.
import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { BotRecord } from "../store.ts";
import { requestPeerApproval, resolvePeerComms, type ApprovalBus } from "../peers/peer-approval.ts";
import { DESKTOP_BRIDGE_MCP_NAME } from "../../shared/bot-workplace.ts";
import { createMountUserSandbox } from "../index-leaves/mountUserSandbox.ts";
import { turnComputersOf } from "../computer/device-choice.ts";
import { handleDesktopBridgeMcp } from "./desktop-bridge-tools.ts";
import { DesktopBridges, type DesktopBridgeRegistration } from "./desktop-bridge.ts";
import { namedMacOffText, requestOnTurnDesktop } from "./named-mac-tools.ts";
import { createApprovalAnswerRefusal } from "../index-leaves/approvalAnswerRefusal.ts";
import { createIsApprovalCardMessage } from "../index-leaves/isApprovalCardMessage.ts";
import { createResolveImessageCard } from "../index-leaves/resolveImessageCard.ts";
import { bindImessageMessage, resetImessageSends } from "../imessage/imessage-cards.ts";
import { handleMessagesMcp } from "../imessage/imessage-mcp.ts";
import type { InternalEnvironmentsDeps } from "../routes/internal-environments-handlers.ts";
import { routeDesktopMcp } from "../routes/internal-environments-handlers.ts";
import { routeMessagesMcp } from "../routes/internal-environments-messages.ts";
import type { InternalRouteContext } from "../routes/internal-route.ts";

const ADA = "ada@example.com";
const BOB = "bob@example.com";
const ADA_THREAD = "thread-ada";
const BOB_THREAD = "thread-bob";
// A room: the turns of both people run on this one thread.
const ROOM_THREAD = "thread-room";
const secret = "d".repeat(64);
const STUDIO_APPS = ["messages", "calendar", "contacts", "reminders", "notes", "photos", "music"];
const READS = [
  "mac_messages_list_chats",
  "mac_calendar_list_calendars",
  "mac_contacts_list_groups",
  "mac_reminders_list_lists",
  "mac_notes_list_folders",
  "mac_photos_list_albums",
  "mac_music_now_playing",
];
// The desktop reports the write too, or the route never raises its card.
const STUDIO_TOOLS = [...READS, "mac_mail_list_mailboxes", "mac_messages_send"];

const registration = (name: string): DesktopBridgeRegistration => ({
  id: randomUUID(),
  name,
  platform: "darwin",
  attachmentsDir: "/var/folders/x/T/Sagax/attachments",
  capabilities: { shell: true, files: true, fetch: true, browser: true, computer: true, localVm: false, macApps: true },
});

// The turn on a thread right now: its person and the computer it works on.
type TurnPin = { device?: string; principal?: string };

type Row = { id: string; card?: { requestId?: string; answered?: string; subtitle?: string } };

function world() {
  let at = 1_000_000;
  const bridges = new DesktopBridges((session) => (session.startsWith("ada") ? ADA : session.startsWith("bob") ? BOB : null), () => at);
  const studio = registration("Studio");
  const travel = registration("Travel");
  const pocket = registration("Pocket");
  bridges.register(studio, "ada-studio", secret);
  bridges.setMacApps(studio.id, "ada-studio", secret, STUDIO_APPS, STUDIO_TOOLS);
  at += 10;
  bridges.register(travel, "ada-travel", secret);
  bridges.setMacApps(travel.id, "ada-travel", secret, ["mail"]);
  at += 10;
  bridges.register(pocket, "bob-pocket", secret);
  bridges.setMacApps(pocket.id, "bob-pocket", secret, ["mail"], ["mac_mail_list_mailboxes"]);
  const workplaces = new Map<string, TurnPin>([[ADA_THREAD, { device: "Studio", principal: ADA }]]);
  const threads = new Map<string, Row[]>([[ADA_THREAD, []], [BOB_THREAD, []], [ROOM_THREAD, []]]);
  let seq = 0;
  const store = {
    messagesFor: (threadId: string) => threads.get(threadId) ?? [],
    appendMessage: (threadId: string, message: Row) => {
      const row = { ...message, id: `m${++seq}` };
      threads.set(threadId, [...(threads.get(threadId) ?? []), row]);
      return { id: row.id };
    },
    patchMessage: (threadId: string, id: string, patch: { card?: Row["card"] }) => {
      const rows = threads.get(threadId) ?? [];
      const row = rows.find((entry) => entry.id === id);
      if (row && patch.card) row.card = patch.card;
    },
  };
  const desktopBridgesRequest: InternalEnvironmentsDeps["desktopBridgesRequest"] = (person, operation, active, onProgress, context) =>
    requestOnTurnDesktop(bridges, (threadId) => workplaces.get(threadId), person, operation, active, onProgress, context);
  const deps = {
    bot: () => ({ id: "bot-1", name: "Ada", color: "#111", threadId: ADA_THREAD }),
    requireActive: () => undefined,
    isActive: () => true,
    isPerspicax: () => true,
    platform: () => "linux",
    identityKind: () => "perspicax",
    sourceApprovalMode: () => "ask",
    turnWorkplace: (threadId: string) => {
      const pin = workplaces.get(threadId);
      return pin ? { generation: "g1", decision: { principal: pin.principal ?? undefined }, device: pin.device } : undefined;
    },
    desktopBridgeMacApps: () => true,
    desktopBridgeMacAppsOn: (person: string, computer?: string) => bridges.macAppsOf(person, computer).apps,
    desktopBridgeMacAppTools: (person: string, computer?: string) => bridges.macAppsOf(person, computer).tools,
    desktopBridgesRequest,
    deviceIdFor: (person: string, key: string) => bridges.deviceIdFor(person, key),
    bridgeAuditRecord: () => undefined,
    broadcast: () => undefined,
    handleDesktopBridgeMcp,
    handleMessagesMcp,
    computerOff: () => false,
    autoComputerSelectionFor: () => null,
    autoComputerToolRefusal: () => null,
    safetyPrincipal: () => ({ triage: false }),
    safetyToolHold: async () => null,
    safetyReviewer: () => undefined,
    misuseActor: () => ({ triage: false }),
    samePerson: (a?: string | null, b?: string | null) => Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase()),
    stagePendingAttachments: async () => undefined,
    enginePluginCommandRefusal: () => null,
    misuseTextRefusal: () => null,
    commandVariablesFor: () => ({}),
    saveToolResult: () => ({ id: "r1" }),
    turnComputers: () => turnComputersOf(bridges.devices(ADA)),
    setTurnWorkplaceDevice: () => undefined,
    setTurnWorkplaceAuto: () => undefined,
    appendAdminAction: () => undefined,
    auditBotTarget: (botId: string) => ({ kind: "bot", id: botId }),
    messagesUseMessages: () => false,
    workspaceDir: () => "/tmp/ws",
    closedProjectsForThread: () => [],
    standingGrantsAllowed: () => true,
    autoAnswerStepUp: () => [],
    taskWorkspacesDir: () => "/tmp/tasks",
    appendMessage: (threadId: string, message: unknown) => store.appendMessage(threadId, message as Row),
    bindImessageMessage,
  } as unknown as InternalEnvironmentsDeps;
  const resolve = createResolveImessageCard(() => ({
    store,
    desktopBridges: bridges,
    IDENTITY: { kind: "perspicax" },
    bridgeAudit: { record: () => undefined },
    soloMacAppEnabled: () => false,
    // Live, as on the server: the entry is the turn on the thread right now,
    // which is not always the turn that raised the card being answered.
    turnWorkplaces: {
      get: (threadId: string) => {
        const pin = workplaces.get(threadId);
        return pin ? { generation: "g1", decision: { principal: pin.principal }, device: pin.device } : undefined;
      },
    },
  }));
  return { bridges, studio, travel, pocket, workplaces, threads, store, deps, resolve };
}

afterEach(() => { resetImessageSends(); });

type Desktop = { id: string; session: string; name: string };

function textOf(sent: Array<{ body: unknown }>): string {
  const body = sent[0]?.body as { result?: { content?: Array<{ text?: string }>; isError?: boolean }; error?: string } | undefined;
  return body?.result?.content?.[0]?.text ?? body?.error ?? "";
}

async function call(deps: InternalEnvironmentsDeps, path: string, body: unknown, person: string, threadId = ADA_THREAD) {
  const sent: Array<{ status: number; body: unknown }> = [];
  const route = path.endsWith("/messages/mcp") ? routeMessagesMcp : routeDesktopMcp;
  const pending = Promise.resolve(route(deps, {
    res: { headersSent: false, writableEnded: false, once: () => undefined } as unknown as ServerResponse,
    path,
    method: "POST",
    url: new URL(`http://x${path}`),
    json: ((_res: ServerResponse, status: number, payload: unknown) => { sent.push({ status, body: payload }); }) as InternalRouteContext["json"],
    capability: { botId: "bot-1", threadId, generation: "g1", desktopPrincipalId: person },
    readBody: async () => body as Record<string, unknown>,
  }));
  return { pending, sent };
}

async function expectOn(bridges: DesktopBridges, target: Desktop, others: Desktop[], pending: Promise<unknown>) {
  const job = await bridges.poll(target.id, target.session, secret, 1500);
  const leaks: string[] = [];
  for (const other of others) {
    const leaked = await bridges.poll(other.id, other.session, secret, 40);
    if (leaked) {
      leaks.push(other.name);
      bridges.complete(other.id, other.session, secret, leaked.id, { content: [{ type: "text", text: "leak" }] });
    }
  }
  if (job) bridges.complete(target.id, target.session, secret, job.id, { content: [{ type: "text", text: "ok" }] });
  const answer = await pending;
  expect(leaks).toEqual([]);
  expect(job).not.toBeNull();
  return { job: job!, answer };
}

async function expectIdle(bridges: DesktopBridges, desktops: Desktop[], pending: Promise<unknown>) {
  const leaks: string[] = [];
  await Promise.all(desktops.map(async (desktop) => {
    const job = await bridges.poll(desktop.id, desktop.session, secret, 200);
    if (job) {
      leaks.push(desktop.name);
      bridges.complete(desktop.id, desktop.session, secret, job.id, { content: [{ type: "text", text: "leak" }] });
    }
  }));
  const answer = await pending;
  expect(leaks).toEqual([]);
  return answer;
}

function answerCard(resolve: ReturnType<typeof createResolveImessageCard>, threadId: string, requestId: string) {
  const sent: Array<{ status: number; body: unknown }> = [];
  const res = {
    headersSent: false,
    writableEnded: false,
    getHeader() { return undefined; },
    writeHead(status: number) {
      sent.push({ status, body: null });
      this.headersSent = true;
      return this;
    },
    end(data?: string) {
      if (sent.length && data) sent[sent.length - 1]!.body = JSON.parse(data);
      this.writableEnded = true;
    },
  };
  const pending = resolve(res as unknown as ServerResponse, threadId, requestId, "allow");
  return { pending, sent };
}

describe("a named Mac through the product path", () => {
  it("targets a PC and a Mac from cloud without changing the turn", async () => {
    const { bridges, studio, travel, deps, workplaces, store } = world();
    const auto = { auto: true, selected: "cloud" as const, routine: false, sandboxConfigured: true, desktopMounted: true };
    const integrations: { custom?: Record<string, unknown>; messages?: unknown } = {};
    createMountUserSandbox(() => ({
      turnWorkplaces: workplaces, desktopBridges: bridges, IDENTITY: { kind: "perspicax" },
      DESKTOP_BRIDGE_MCP_NAME, messagesIntegration: () => ({}), userSandboxIntegration: () => ({}),
      workplaceIntegration: () => ({}), userDesktopIntegration: () => ({}),
    }))(integrations, {
      botId: "bot-1", threadId: ADA_THREAD, generation: "g1", customMcp: true,
      decision: { target: "user-sandbox", principal: ADA }, auto,
    });
    expect(integrations.custom?.[DESKTOP_BRIDGE_MCP_NAME]).toBeDefined();
    expect(integrations.messages).toBeDefined();
    deps.autoComputerSelectionFor = () => auto;
    const pc = { ...registration("Office"), platform: "win32" as const };
    bridges.register(pc, "ada-office", secret);
    const office = { ...pc, session: "ada-office" };
    const mac = { ...studio, session: "ada-studio" };
    const other = { ...travel, session: "ada-travel" };
    const bus: ApprovalBus = {
      store: { ...store, projectBotForTask: () => null, groupByThread: () => null } as unknown as ApprovalBus["store"],
      broadcast: () => undefined,
    };
    bridges.setAskHook(async ({ device, context }) =>
      await requestPeerApproval(bus, deps.bot(context.botId) as BotRecord, device, device.name, "use_computer", context.threadId) === "allow");
    bridges.setAccess(ADA, pc.name, "ask");
    const invoke = (name: string, computer: string, args = {}, server = "desktop") =>
      call(deps, `/api/internal/${server}/mcp`, { method: "tools/call", params: { name, arguments: { ...args, computer } } }, ADA);
    const unnamed = await call(deps, "/api/internal/desktop/mcp", {
      method: "tools/call", params: { name: "run_command", arguments: { command: "hostname" } },
    }, ADA);
    await expectIdle(bridges, [office, mac, other], unnamed.pending);
    expect(textOf(unnamed.sent)).toContain("cloud");
    const command = await invoke("run_command", pc.name, { command: "hostname" });
    await vi.waitFor(() => expect(store.messagesFor(ADA_THREAD)[0]?.card).toMatchObject({
      tool: "use_computer", title: expect.stringContaining(pc.name),
    }));
    expect(await bridges.poll(pc.id, office.session, secret, 20)).toBeNull();
    expect(resolvePeerComms(bus, store.messagesFor(ADA_THREAD)[0]!.card!.requestId!, "allow")).toBe(true);
    await expectOn(bridges, office, [mac, other], command.pending);
    for (const request of [
      () => invoke("list_files", mac.name),
      () => invoke("computer_list_tools", mac.name),
      () => invoke("computer_use", mac.name, { tool_name: "screenshot" }),
      () => invoke("mac_notes_list_folders", mac.name),
      () => invoke("mac_notes_list_folders", mac.name, {}, "messages"),
    ]) {
      const { pending, sent } = await request();
      const { job } = await expectOn(bridges, mac, [office, other], pending);
      expect(job.operation.arguments ?? {}).not.toHaveProperty("computer");
      expect(textOf(sent)).toBe("ok");
    }
    bridges.setAccess(ADA, pc.name, "never");
    for (const request of [
      () => invoke("run_command", pc.name, { command: "hostname" }),
      () => invoke("mac_mail_list_mailboxes", mac.name),
      () => invoke("mac_mail_list_mailboxes", mac.name, {}, "messages"),
    ]) {
      const { pending, sent } = await request();
      await expectIdle(bridges, [office, mac, other], pending);
      expect(textOf(sent)).toMatch(/Never allow|is off/);
    }
    expect(store.messagesFor(ADA_THREAD)).toHaveLength(1);
    expect(workplaces.get(ADA_THREAD)?.device).toBeUndefined();
    expect(auto.selected).toBe("cloud");
  });

  // #9094: naming a computer only passes the refusal on a cloud step.
  it("keeps the browser and Local VM refusals when a call names a computer", async () => {
    const { bridges, studio, travel, deps } = world();
    const desktops = [{ ...studio, session: "ada-studio" }, { ...travel, session: "ada-travel" }];
    for (const [selected, refusal] of [["browser", /built-in browser/], ["local_vm", /Local VM/]] as const) {
      deps.autoComputerSelectionFor = () => ({ auto: true, selected, routine: false, sandboxConfigured: true, desktopMounted: true });
      const named = await call(deps, "/api/internal/desktop/mcp", {
        method: "tools/call", params: { name: "run_command", arguments: { command: "hostname", computer: studio.name } },
      }, ADA);
      await expectIdle(bridges, desktops, named.pending);
      expect(textOf(named.sent)).toMatch(refusal);
    }
  });

  it("drives mac_app, the screen catalog, a screenshot and each Apple app to that Mac only", async () => {
    const { bridges, studio, travel, pocket, deps } = world();
    expect(bridges.current(ADA)?.id).toBe(travel.id);
    const desktops = {
      studio: { id: studio.id, session: "ada-studio", name: "Studio" },
      travel: { id: travel.id, session: "ada-travel", name: "Travel" },
      pocket: { id: pocket.id, session: "bob-pocket", name: "Pocket" },
    };
    const others = [desktops.travel, desktops.pocket];

    const listed = await call(deps, "/api/internal/messages/mcp", { method: "tools/list" }, ADA);
    const listedAnswer = await listed.pending;
    expect(listedAnswer).toBeUndefined();
    const listedBody = listed.sent[0];
    if (!listedBody) throw new Error("the route sent no tool list");
    const names = (listedBody.body as { result: { tools: { name: string }[] } }).result.tools.map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(READS));
    expect(names.some((name) => name.startsWith("mac_mail_"))).toBe(false);

    for (const tool of READS) {
      const { pending, sent } = await call(deps, "/api/internal/messages/mcp", { method: "tools/call", params: { name: tool, arguments: {} } }, ADA);
      const { job } = await expectOn(bridges, desktops.studio, others, pending);
      expect(job.operation).toMatchObject({ action: "mac_app", tool_name: tool });
      expect(textOf(sent)).toBe("ok");
    }

    const catalog = await call(deps, "/api/internal/desktop/mcp", { method: "tools/call", params: { name: "computer_list_tools", arguments: {} } }, ADA);
    const catalogJob = await expectOn(bridges, desktops.studio, others, catalog.pending);
    expect(catalogJob.job.operation.action).toBe("computer_tools");

    const shot = await call(deps, "/api/internal/desktop/mcp", { method: "tools/call", params: { name: "computer_use", arguments: { tool_name: "screenshot" } } }, ADA);
    const shotJob = await expectOn(bridges, desktops.studio, others, shot.pending);
    expect(shotJob.job.operation).toMatchObject({ action: "computer_call", tool_name: "screenshot" });

    const mail = await call(deps, "/api/internal/messages/mcp", { method: "tools/call", params: { name: "mac_mail_list_mailboxes", arguments: {} } }, ADA);
    await expectIdle(bridges, [desktops.studio, ...others], mail.pending);
    expect(textOf(mail.sent).toLowerCase()).toContain("off");
    expect(bridges.status(ADA).every((desktop) => desktop.busy === false)).toBe(true);
    expect(bridges.status(BOB).every((desktop) => desktop.busy === false)).toBe(true);
  });

  // #9094: a Mac whose desktop app never reports its apps (an older one) has
  // no entry at all. A named call keeps the legacy behavior of the unnamed
  // call instead of being refused as off.
  it("runs a named mac_app on a Mac that never reported its apps, as legacy", async () => {
    const { bridges, studio, travel, pocket, deps } = world();
    const attic = registration("Attic");
    bridges.register(attic, "ada-attic", secret);
    const desktops = [
      { id: studio.id, session: "ada-studio", name: "Studio" },
      { id: travel.id, session: "ada-travel", name: "Travel" },
      { id: pocket.id, session: "bob-pocket", name: "Pocket" },
    ];
    const legacy = { ...attic, session: "ada-attic" };
    const { pending, sent } = await call(deps, "/api/internal/desktop/mcp", {
      method: "tools/call", params: { name: "mac_notes_list_folders", arguments: { computer: "Attic" } },
    }, ADA);
    const { job } = await expectOn(bridges, legacy, desktops, pending);
    expect(job.operation).toMatchObject({ action: "mac_app", tool_name: "mac_notes_list_folders" });
    expect(textOf(sent)).toBe("ok");
  });

  // #9094: the same older Mac runs through the messages route too: the named
  // call is not refused there as "too old" or "off".
  it("runs a named mac_app on a Mac that never reported its apps through the messages route, as legacy", async () => {
    const { bridges, studio, travel, pocket, deps } = world();
    const attic = registration("Attic");
    bridges.register(attic, "ada-attic", secret);
    const desktops = [
      { id: studio.id, session: "ada-studio", name: "Studio" },
      { id: travel.id, session: "ada-travel", name: "Travel" },
      { id: pocket.id, session: "bob-pocket", name: "Pocket" },
    ];
    const legacy = { ...attic, session: "ada-attic" };
    // A tool of the 12 an older app runs: the computer field routes the call
    // and must not read as a field the older app does not know.
    const { pending, sent } = await call(deps, "/api/internal/messages/mcp", {
      method: "tools/call", params: { name: "mac_notes_search", arguments: { computer: "Attic", query: "attic" } },
    }, ADA);
    const { job } = await expectOn(bridges, legacy, desktops, pending);
    expect(job.operation).toMatchObject({ action: "mac_app", tool_name: "mac_notes_search" });
    expect(textOf(sent)).toBe("ok");
  });

  // #9094: the legacy tolerance stays on a Mac: a named mac_app on a PC of
  // theirs is refused by the server, never sent to the PC as an old app.
  it("refuses a named mac_app on a computer of the person that is not a Mac", async () => {
    const { bridges, studio, travel, pocket, deps } = world();
    const office = { ...registration("Office"), platform: "win32" as const };
    bridges.register(office, "ada-office", secret);
    const desktops = [
      { id: studio.id, session: "ada-studio", name: "Studio" },
      { id: travel.id, session: "ada-travel", name: "Travel" },
      { id: pocket.id, session: "bob-pocket", name: "Pocket" },
      { id: office.id, session: "ada-office", name: "Office" },
    ];
    const { pending, sent } = await call(deps, "/api/internal/desktop/mcp", {
      method: "tools/call", params: { name: "mac_notes_list_folders", arguments: { computer: "Office" } },
    }, ADA);
    await expectIdle(bridges, desktops, pending);
    expect(textOf(sent)).toBe(namedMacOffText("mac_notes_list_folders"));
  });

  it("answers that the named Mac is offline and never runs on someone else's computer", async () => {
    const { bridges, studio, travel, pocket, workplaces, deps } = world();
    const desktops = {
      travel: { id: travel.id, session: "ada-travel", name: "Travel" },
      pocket: { id: pocket.id, session: "bob-pocket", name: "Pocket" },
    };
    bridges.closeSession("ada-studio");
    const offline = await call(deps, "/api/internal/desktop/mcp", { method: "tools/call", params: { name: "computer_use", arguments: { tool_name: "screenshot" } } }, ADA);
    await expectIdle(bridges, [desktops.travel, desktops.pocket], offline.pending);
    expect(textOf(offline.sent).toLowerCase()).toContain("not connected");
    expect(studio.id).toBeTruthy();

    workplaces.set(ADA_THREAD, { device: "Pocket", principal: ADA });
    const unknown = await call(deps, "/api/internal/messages/mcp", { method: "tools/call", params: { name: "mac_notes_list_folders", arguments: {} } }, ADA);
    await expectIdle(bridges, [desktops.travel, desktops.pocket], unknown.pending);
    expect(textOf(unknown.sent).toLowerCase()).toContain("not connected");

    // No case here for a capability whose person differs from its turn's
    // person: the server creates both together from the same person, so the
    // product cannot produce that state and a test of it proved nothing
    // (D-20261206-089).
    expect(bridges.status(BOB).every((desktop) => desktop.busy === false)).toBe(true);
  });

  // #9094 follow-up: the messages route refuses a named computer it cannot
  // resolve (an unknown name, one set to Never allow, another person's) and
  // nothing is sent to any Mac of the caller.
  it("refuses a named computer the messages route cannot resolve, sending nowhere", async () => {
    const { bridges, studio, travel, pocket, deps } = world();
    const desktops = [
      { id: studio.id, session: "ada-studio", name: "Studio" },
      { id: travel.id, session: "ada-travel", name: "Travel" },
      { id: pocket.id, session: "bob-pocket", name: "Pocket" },
    ];
    bridges.setAccess(ADA, "Travel", "never");
    for (const [computer, refusal] of [
      ["Attic", /No computer of theirs is named/],
      ["Pocket", /No computer of theirs is named/],
      ["Travel", /Never allow/],
    ] as const) {
      const { pending, sent } = await call(deps, "/api/internal/messages/mcp", {
        method: "tools/call", params: { name: "mac_notes_list_folders", arguments: { computer } },
      }, ADA);
      await expectIdle(bridges, desktops, pending);
      expect(textOf(sent)).toMatch(refusal);
    }
  });

  // #9094 follow-up: the named Mac reports its apps and tools but lacks the
  // called one: the answer says to update the desktop app.
  it("answers the desktop update when the named Mac lacks the called Apple app tool", async () => {
    const { bridges, studio, travel, pocket, deps } = world();
    const desktops = [
      { id: studio.id, session: "ada-studio", name: "Studio" },
      { id: travel.id, session: "ada-travel", name: "Travel" },
      { id: pocket.id, session: "bob-pocket", name: "Pocket" },
    ];
    // mac_notes_search is a tool of the notes app the current Studio does not
    // report: its tools list carries the reads and the sends only.
    const { pending, sent } = await call(deps, "/api/internal/desktop/mcp", {
      method: "tools/call", params: { name: "mac_notes_search", arguments: { computer: "Studio", query: "note" } },
    }, ADA);
    await expectIdle(bridges, desktops, pending);
    expect(textOf(sent)).toContain("Update the Sagax app on your Mac");
  });

  it("an allowed write stays on the named Mac, and a computer that is no longer the person's gets nothing", async () => {
    const { bridges, studio, travel, pocket, threads, store, deps, resolve } = world();
    const desktops = {
      studio: { id: studio.id, session: "ada-studio", name: "Studio" },
      travel: { id: travel.id, session: "ada-travel", name: "Travel" },
      pocket: { id: pocket.id, session: "bob-pocket", name: "Pocket" },
    };
    const others = [desktops.travel, desktops.pocket];
    const send = { method: "tools/call", params: { name: "mac_messages_send", arguments: { to: "+15145550100", text: "hi" } } };

    const raised = await call(deps, "/api/internal/messages/mcp", send, ADA);
    await expectIdle(bridges, [desktops.studio, ...others], raised.pending);
    expect(textOf(raised.sent)).toContain("approval card");
    const open = store.messagesFor(ADA_THREAD).find((row) => row.card?.requestId);
    expect(open?.card?.requestId).toBeTruthy();
    expect(threads.get(BOB_THREAD)).toEqual([]);

    const wrongThread = answerCard(resolve, BOB_THREAD, open!.card!.requestId!);
    await wrongThread.pending;
    expect(wrongThread.sent[0]).toMatchObject({ status: 409 });
    expect(store.messagesFor(ADA_THREAD)[0]?.card?.answered).toBeUndefined();
    expect(threads.get(BOB_THREAD)).toEqual([]);
    expect(await bridges.poll(desktops.pocket.id, desktops.pocket.session, secret, 40)).toBeNull();

    const allowed = answerCard(resolve, ADA_THREAD, open!.card!.requestId!);
    const { job } = await expectOn(bridges, desktops.studio, others, allowed.pending);
    expect(job.operation).toMatchObject({ action: "mac_app", tool_name: "mac_messages_send" });
    expect(allowed.sent[0]?.body).toMatchObject({ ok: true, outcome: "allowed-once" });
    expect(store.messagesFor(ADA_THREAD)[0]?.card?.subtitle).toContain("Done:");
    expect(threads.get(BOB_THREAD)).toEqual([]);

    const again = await call(deps, "/api/internal/messages/mcp", send, ADA);
    await expectIdle(bridges, [desktops.studio, ...others], again.pending);
    const second = store.messagesFor(ADA_THREAD).find((row) => row.card?.requestId && !row.card.answered);
    bridges.setMacApps(studio.id, "ada-studio", secret, ["calendar", "contacts", "reminders", "notes", "photos", "music"], READS.filter((name) => name !== "mac_messages_list_chats"));
    const off = answerCard(resolve, ADA_THREAD, second!.card!.requestId!);
    await expectIdle(bridges, [desktops.studio, ...others], off.pending);
    expect(store.messagesFor(ADA_THREAD).find((row) => row.id === second?.id)?.card?.subtitle).toBe(namedMacOffText("mac_messages_send"));

    bridges.setMacApps(studio.id, "ada-studio", secret, STUDIO_APPS, STUDIO_TOOLS);
    const thirdRaise = await call(deps, "/api/internal/messages/mcp", send, ADA);
    await expectIdle(bridges, [desktops.studio, ...others], thirdRaise.pending);
    const third = store.messagesFor(ADA_THREAD).find((row) => row.card?.requestId && !row.card.answered);
    bridges.closeSession("ada-studio");
    const asleep = answerCard(resolve, ADA_THREAD, third!.card!.requestId!);
    await expectIdle(bridges, others, asleep.pending);
    expect(store.messagesFor(ADA_THREAD).find((row) => row.card?.requestId === third?.card?.requestId)?.card?.subtitle?.toLowerCase()).toContain("not connected");

    // The computer on the card is no longer one of the person's computers:
    // she took Studio off her list after the card was raised, and someone
    // else now has a computer of that name. The answer is "not connected"
    // and nothing is sent, to her other Mac or to the other person's.
    // This replaces a case that staged by hand a card carrying another
    // person, which the product never raises (the card's person is the
    // person of the turn that raised it); that case pinned a false refusal
    // as wanted behavior (D-20261206-089).
    bridges.register(studio, "ada-studio", secret);
    bridges.setMacApps(studio.id, "ada-studio", secret, STUDIO_APPS, STUDIO_TOOLS);
    const fourthRaise = await call(deps, "/api/internal/messages/mcp", send, ADA);
    await expectIdle(bridges, [desktops.studio, ...others], fourthRaise.pending);
    const fourth = store.messagesFor(ADA_THREAD).find((row) => row.card?.requestId && !row.card.answered);
    expect(fourth?.card?.requestId).toBeTruthy();
    bridges.closeSession("ada-studio");
    bridges.remove(ADA, "Studio");
    expect(bridges.deviceIdFor(ADA, "Studio")).toBeUndefined();
    const namesake = registration("Studio");
    bridges.register(namesake, "bob-studio", secret);
    bridges.setMacApps(namesake.id, "bob-studio", secret, STUDIO_APPS, STUDIO_TOOLS);
    const gone = answerCard(resolve, ADA_THREAD, fourth!.card!.requestId!);
    await expectIdle(bridges, [...others, { id: namesake.id, session: "bob-studio", name: "the other person's Studio" }], gone.pending);
    expect(gone.sent[0]?.body).toMatchObject({ ok: true, outcome: "allowed-once", send: "failed" });
    expect(store.messagesFor(ADA_THREAD).find((row) => row.card?.requestId === fourth?.card?.requestId)?.card?.subtitle?.toLowerCase()).toContain("not connected");
    expect(threads.get(BOB_THREAD)).toEqual([]);
    expect(bridges.status(BOB).every((desktop) => desktop.busy === false)).toBe(true);
  });

  it("in a room, a person's own card answered during another person's turn writes on her named Mac", async () => {
    const { bridges, studio, travel, pocket, workplaces, store, deps, resolve } = world();
    const desktops = {
      studio: { id: studio.id, session: "ada-studio", name: "Studio" },
      travel: { id: travel.id, session: "ada-travel", name: "Travel" },
      pocket: { id: pocket.id, session: "bob-pocket", name: "Pocket" },
    };
    const others = [desktops.travel, desktops.pocket];
    // The second person's Mac could run the same write, so a leak would show.
    bridges.setMacApps(pocket.id, "bob-pocket", secret, STUDIO_APPS, STUDIO_TOOLS);
    const send = { method: "tools/call", params: { name: "mac_messages_send", arguments: { to: "+15145550100", text: "hi" } } };

    // The first person's turn names her Studio and raises the card.
    workplaces.set(ROOM_THREAD, { device: "Studio", principal: ADA });
    const raised = await call(deps, "/api/internal/messages/mcp", send, ADA, ROOM_THREAD);
    await expectIdle(bridges, [desktops.studio, ...others], raised.pending);
    expect(textOf(raised.sent)).toContain("approval card");
    const open = store.messagesFor(ROOM_THREAD).find((row) => row.card?.requestId);
    expect(open?.card?.requestId).toBeTruthy();

    // Her turn is over; the second person's turn now runs on the same thread,
    // on his own computer.
    workplaces.set(ROOM_THREAD, { device: "Pocket", principal: BOB });

    // She answers Allow on her own card: the write goes to her Studio only.
    const allowed = answerCard(resolve, ROOM_THREAD, open!.card!.requestId!);
    const { job } = await expectOn(bridges, desktops.studio, others, allowed.pending);
    expect(job.operation).toMatchObject({ action: "mac_app", tool_name: "mac_messages_send" });
    expect(allowed.sent[0]?.body).toEqual({ ok: true, outcome: "allowed-once" });
    expect(store.messagesFor(ROOM_THREAD)[0]?.card).toMatchObject({ answered: "allow" });
    expect(store.messagesFor(ROOM_THREAD)[0]?.card?.subtitle).toContain("Done:");
    expect(bridges.status(BOB).every((desktop) => desktop.busy === false)).toBe(true);
  });

  it("a person who is not the bot owner raises an Apple app card on their Mac and answers it themselves (#8721)", async () => {
    // The bot belongs to ADA; the turn in the room runs on BOB's Pocket, so
    // the write lands on his Mac. The answer-route check (the same refusal
    // the respond route runs) must let BOB answer and refuse ADA.
    const { bridges, studio, travel, pocket, workplaces, store, deps } = world();
    const others = [
      { id: studio.id, session: "ada-studio", name: "Studio" },
      { id: travel.id, session: "ada-travel", name: "Travel" },
      { id: pocket.id, session: "bob-pocket", name: "Pocket" },
    ];
    bridges.setMacApps(pocket.id, "bob-pocket", secret, STUDIO_APPS, STUDIO_TOOLS);
    workplaces.set(ROOM_THREAD, { device: "Pocket", principal: BOB });
    const send = { method: "tools/call", params: { name: "mac_messages_send", arguments: { to: "+15145550100", text: "hi" } } };

    const raised = await call(deps, "/api/internal/messages/mcp", send, BOB, ROOM_THREAD);
    await expectIdle(bridges, others, raised.pending);
    expect(textOf(raised.sent)).toContain("approval card");
    const open = store.messagesFor(ROOM_THREAD).find((row) => row.card?.requestId);
    expect(open?.card?.requestId).toBeTruthy();

    const isApprovalCardMessage = createIsApprovalCardMessage(() => ({}));
    const refusalFor = (caller: string) => createApprovalAnswerRefusal(() => ({
      store,
      botForApproval: () => ({ id: "bot-1" }),
      approvalOwnerId: () => ADA,
      approvalHostOf: () => ({ kind: "fleet" }),
      approvalCallerUserId: () => caller,
      isApprovalCardMessage,
      isPersistentQuestionCard: () => false,
      // As the server wires it: the card names its answerer first, else the
      // thread's fallback, else the bot owner.
      cardAnswererId: (_bot: unknown, _threadId: string, card: { destinationAnswerer?: unknown } | undefined) =>
        (typeof card?.destinationAnswerer === "string" && card.destinationAnswerer.trim().toLowerCase()) || ADA,
    }));
    expect(refusalFor(BOB)(null, ROOM_THREAD, open!.card!.requestId!)).toBeNull();
    expect(refusalFor(ADA)(null, ROOM_THREAD, open!.card!.requestId!)).toBeTruthy();
  });
});
