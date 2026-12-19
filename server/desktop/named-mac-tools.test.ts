// mac_app, the screen and the Apple apps run on the Mac the turn named.
// Travel connected last, so it is the desktop an unnamed call would get.
// Studio is the named computer. Pocket belongs to someone else.
// A fake bridge only: nothing reaches a Mac.
// The calls go through the internal routes and through the card the product
// answers, the same functions the server wires.
import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { afterEach, describe, expect, it } from "vitest";

import { handleDesktopBridgeMcp } from "./desktop-bridge-tools.ts";
import { DesktopBridges, type DesktopBridgeRegistration } from "./desktop-bridge.ts";
import { namedMacOffText, OTHER_PERSONS_COMPUTER, requestOnTurnDesktop, type TurnDesktopPin } from "./named-mac-tools.ts";
import { createResolveImessageCard } from "../index-leaves/resolveImessageCard.ts";
import { bindImessageMessage, resetImessageSends, stageImessageSend } from "../imessage/imessage-cards.ts";
import { handleMessagesMcp } from "../imessage/imessage-mcp.ts";
import type { InternalEnvironmentsDeps } from "../routes/internal-environments-handlers.ts";
import { routeDesktopMcp } from "../routes/internal-environments-handlers.ts";
import { routeMessagesMcp } from "../routes/internal-environments-messages.ts";
import type { InternalRouteContext } from "../routes/internal-route.ts";

const ADA = "ada@example.com";
const BOB = "bob@example.com";
const ADA_THREAD = "thread-ada";
const BOB_THREAD = "thread-bob";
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
  const workplaces = new Map<string, TurnDesktopPin>([[ADA_THREAD, { device: "Studio", principal: ADA }]]);
  const threads = new Map<string, Row[]>([[ADA_THREAD, []], [BOB_THREAD, []]]);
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
    turnComputers: () => [],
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
    turnWorkplaces: new Map([[ADA_THREAD, { decision: { principal: workplaces.get(ADA_THREAD)?.principal } }]]),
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

    workplaces.set(ADA_THREAD, { device: "Pocket", principal: ADA });
    const foreignRead = await call(deps, "/api/internal/messages/mcp", { method: "tools/list" }, BOB);
    await foreignRead.pending;
    expect(textOf(foreignRead.sent)).toBe(OTHER_PERSONS_COMPUTER);
    const foreignShot = await call(deps, "/api/internal/desktop/mcp", { method: "tools/call", params: { name: "computer_use", arguments: { tool_name: "screenshot" } } }, BOB);
    await expectIdle(bridges, [desktops.travel, desktops.pocket], foreignShot.pending);
    expect(textOf(foreignShot.sent)).toBe(OTHER_PERSONS_COMPUTER);
    expect(bridges.status(BOB).every((desktop) => desktop.busy === false)).toBe(true);
  });

  it("an allowed write stays on the named Mac, and another person's computer is refused", async () => {
    const { bridges, studio, travel, pocket, workplaces, threads, store, deps, resolve } = world();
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

    workplaces.set(ADA_THREAD, { device: "Pocket", principal: ADA });
    const foreign = stageImessageSend({
      threadId: ADA_THREAD,
      botId: "bot-1",
      to: "+15145550199",
      macApp: { tool: "mac_messages_send", args: { to: "+15145550199", text: "no" }, person: BOB, computer: "Pocket" },
    });
    store.appendMessage(ADA_THREAD, { id: "", card: { requestId: foreign.requestId } });
    const refused = answerCard(resolve, ADA_THREAD, foreign.requestId);
    await expectIdle(bridges, others, refused.pending);
    expect(refused.sent[0]?.body).toMatchObject({ ok: true, outcome: "rejected" });
    expect(store.messagesFor(ADA_THREAD).find((row) => row.card?.requestId === foreign.requestId)?.card?.subtitle).toBe(OTHER_PERSONS_COMPUTER);
    expect(threads.get(BOB_THREAD)).toEqual([]);
    expect(bridges.status(BOB).every((desktop) => desktop.busy === false)).toBe(true);
  });
});
