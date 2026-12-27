// The offline brief's answer end to end in the server's own terms (#8606,
// lot 3 of #5951's plan): on a solo server with the organization server
// down, the send route hands the line to this leaf, it writes the line,
// streams the brief's model's answer through the same runtime frames every
// turn uses, writes the reply, books the turn at no cost and marks the
// conversation as answered from a brief. The prompt carries the soul and the
// rules and only personal connectors can be offered. The model is a fake server on this machine.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startOrgServer } from "../testing/org-server-harness.ts";
import { createOfflineBriefSync, readOfflineBrief, readOfflineConversation, saveOfflineBrief } from "../offline-brief.ts";
import { listenForOfflineReturn } from "../offline-reconnect.ts";
import type { ParentMessageListener } from "../parent-port.ts";
import { startFakeLocalChat, type FakeChatBody, type FakeLocalChat } from "../testing/fake-local-chat.ts";
import { createStartOfflineBriefTurn, offlineBriefPrompt, type Host } from "./startOfflineBriefTurn.ts";

let fake: FakeLocalChat;
let root: string;
let threadCount = 0;

beforeEach(async () => {
  fake = await startFakeLocalChat({ model: "nimbus-mini" });
  root = mkdtempSync(join(tmpdir(), "offline-brief-leaf-"));
  saveOfflineBrief(root, {
    botId: "b1", name: "Ada", model: "nimbus-mini",
    soul: "Soul of Ada: a chief of staff, warm and brief.",
    rules: "Rules of the house: never invent a result.",
    memoryLines: ["2026-12-18 the week review moved"], skillNames: ["calendar"],
    updatedAt: 1_700_000_000_000,
  });
});
afterEach(async () => { await fake.close(); rmSync(root, { recursive: true, force: true }); });

function setup(over: Record<string, unknown> = {}, taskOver: Record<string, unknown> = {}, storeOver: Record<string, unknown> = {}) {
  const threadId = `t-offline-${++threadCount}`;
  const rows: Array<Record<string, any>> = [
    { id: "m0", at: 1, role: "user", kind: "text", text: "Morning Ada" },
    { id: "m1", at: 2, role: "bot", kind: "text", text: "Morning! What can I do?" },
  ];
  let next = 10;
  const bot = { id: "b1", name: "Ada", modelSelection: { instanceId: "compat-nimbus", model: "nimbus-mini" } };
  const activity: string[] = [];
  let busy = false;
  const host: Host = {
    IDENTITY: { kind: "solo" },
    DATA_DIR: root,
    cfg: {},
    store: {
      appendMessage: (_thread: string, message: Record<string, unknown>) => {
        const row = { id: `m${next++}`, at: next, ...message };
        rows.push(row);
        return row;
      },
      activePath: () => rows,
      projectBotForTask: () => bot,
      taskByThread: (_bot: string, thread: string) => (thread === threadId ? { threadId, title: "Chat", ...taskOver } : undefined),
      groupByThread: () => null,
      setTaskAskedAt: vi.fn(),
      setTaskActivity: (_bot: string, _thread: string, value: string) => {
        if (activity.at(-1) !== value) activity.push(value);
        busy = value === "working";
      },
      ...storeOver,
    },
    autoEnginesFor: vi.fn(() => [{
      instanceId: "compat-nimbus", driverKind: "openai-compat", displayName: "Nimbus",
      models: { default: "nimbus-mini", options: [] }, unranked: [{ id: "nimbus-mini", label: "Nimbus Mini", local: true, loaded: true }],
    }]),
    registry: { get: (id: string) => (id === "compat-nimbus" ? { driverKind: "openai-compat", localChatEndpoint: () => ({ baseUrl: fake.url }) } : undefined) },
    threadBusy: () => busy,
    activeGroupTurnForBot: () => null,
    parksBehindCoordination: () => false,
    hasQueuedSteeredMessages: () => false,
    isShuttingDown: () => false,
    isInternalTurn: () => false,
    clearUnattended: vi.fn(),
    noteBotRead: vi.fn(),
    markTaskContextExternallyUpdated: vi.fn(),
    bookTurnUsage: vi.fn(),
    broadcast: vi.fn(),
    reportBackgroundError: vi.fn(),
    ...over,
  };
  const start = createStartOfflineBriefTurn(() => host);
  const say = (text: string, extra: Record<string, unknown> = {}) =>
    start({ botId: bot.id, threadId, text, sendId: `send-${threadCount}-00000000`, provenance: "person" as const, sender: { name: "Grace Hopper" }, trigger: { kind: "owner" }, speaker: { origin: "person" }, ...extra });
  const replies = () => rows.filter((row) => row.role === "bot" && row.id !== "m1");
  const streamed = () => (host.broadcast as ReturnType<typeof vi.fn>).mock.calls.map(([frame]) => frame.event.delta).join("");
  return { host, threadId, rows, bot, say, replies, streamed, activity, busy: () => busy };
}

describe("startOfflineBriefTurn", () => {
  it("an application's earlier line reads as the application's (#9826)", async () => {
    const t = setup();
    t.rows.push({ id: "m2", at: 3, role: "user", kind: "text", text: "Send the report", application: "Osprey Desk" }, { id: "m3", at: 4, role: "bot", kind: "text", text: "Sent" });
    await t.say("what did you send");
    await vi.waitFor(() => expect(fake.requests).toHaveLength(1));
    expect(JSON.stringify(fake.requests[0]!.messages)).toContain('The application \\"Osprey Desk\\" sent this');
  });

  it("answers from the brief on this computer: soul and rules in the prompt, no tool offered, the conversation marked offline", async () => {
    const owner = { origin: "https://example.org", principalId: "person-1" };
    const t = setup({ ownerIdentity: { get: () => owner } });
    const receipt = await t.say("how's the week looking");
    expect(receipt?.message).toMatchObject({ role: "user", text: "how's the week looking" });
    expect(t.busy()).toBe(true);
    expect(readOfflineConversation(root, t.threadId)).toMatchObject({
      botId: "b1", batches: [{ ...owner, requests: [receipt!.message.id], base: "2026-12-18 the week review moved" }],
    });
    await vi.waitFor(() => expect(t.replies()).toHaveLength(1));
    expect(t.busy()).toBe(false);
    expect(t.activity).toEqual(["working", "idle"]);
    const reply = t.replies()[0]!;
    expect(reply).toMatchObject({ kind: "text", text: "Oh, nice. It went well, thanks.", requestMessageId: receipt!.message.id, turnRun: { instanceId: "compat-nimbus", model: "nimbus-mini" } });
    expect(t.streamed()).toBe("Oh, nice. It went well, thanks.");
    expect((t.host.broadcast as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toMatchObject({ kind: "runtime", event: { type: "content.delta", streamKind: "assistant_text", threadId: t.threadId } });
    // the request: the brief's soul and rules in the system line, the
    // conversation's recent lines, the newest last, and no tools at all
    const sent = fake.requests[0]! as FakeChatBody & Record<string, unknown>;
    expect(sent.model).toBe("nimbus-mini");
    const system = String(sent.messages![0]!.content);
    expect(system).toContain("Soul of Ada: a chief of staff, warm and brief.");
    expect(system).toContain("Rules of the house: never invent a result.");
    expect(system).toContain("- calendar");
    expect(system).toContain("- 2026-12-18 the week review moved");
    expect(sent.tools).toBeUndefined();
    expect(sent.messages!.at(-1)).toMatchObject({ role: "user", content: "how's the week looking" });
    // a turn in the ledger, at no cost: the person's own computer ran it
    expect((t.host.bookTurnUsage as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toMatchObject({ botId: "b1", threadId: t.threadId, model: "nimbus-mini", costUsd: 0 });
  });

  it("refuses connector and room requests locally without offering tools or sending a follow-up", async () => {
    const t = setup();
    const line = "The organization server is offline. Try again once it is back.";
    const connector = "The organization connector is unavailable during the outage.";
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      for (const tool of ["call_connector", "post_to_room"]) {
        fake.options.toolCall = tool;
        const receipt = await t.say("Send an update");
        await vi.waitFor(() => expect(t.busy()).toBe(false));
        expect(t.replies().at(-1)).toMatchObject({ kind: "text", text: tool === "call_connector" ? connector : line, requestMessageId: receipt!.message.id });
      }
      expect(t.streamed()).toBe(connector + line);
      expect(fake.requests).toHaveLength(2);
      for (const request of fake.requests) expect(request).not.toHaveProperty("tools");
      expect(fetchSpy.mock.calls.map(([url]) => String(url))).toEqual(Array(2).fill(fake.url + "/chat/completions"));
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("keeps the same service usable on a personal connection during an outage", async () => {
    const account = { kind: "personal", label: "Personal", provider: "grok-com",
      connectors: [{ name: "Calendar", state: "connected", tools: [{ id: "events" }] }] };
    const call = vi.fn(async () => ({ text: "Meeting at noon" }));
    const hold = vi.fn(() => ({ engine: "local", decision: Promise.resolve({ behavior: "allow" }) }));
    const owner = { origin: "https://example.org", principalId: "ada" };
    let receive: ParentMessageListener = () => {};
    const port = { on: (_: string, listener: ParentMessageListener) => { receive = listener; }, postMessage: vi.fn() };
    const t = setup({
      utilityParentPort: port, ownerIdentity: { get: () => owner },
      cfg: { language: "fr-CA" },
      connectorPlanForTurn: () => ({ principal: "ada", accounts: () => [account] }),
      connectorHub: { callable: () => true, outbound: () => false, ruleTool: () => "calendar__events", call },
      holdConnectorCall: hold,
    });
    listenForOfflineReturn({ root, port }, t.host.store);
    const signal = (type: string) => receive({ data: { type, ...owner } });
    signal("offline:connected");
    expect(await t.say("Online")).toBeNull();
    signal("offline:unreachable");
    fake.options.toolCall = "mcp__calendar__events";
    await t.say("Calendrier de l’organisation");
    await vi.waitFor(() => expect(t.busy()).toBe(false));
    expect(t.streamed()).toBe("Le connecteur de l’organisation est indisponible pendant la panne.");
    expect(fake.requests[0]!.messages![0]!.content).toContain("connecteurs de l’organisation");
    expect(hold).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
    fake.options.toolCall = "call_connector";
    fake.options.toolArguments = { connector: "Calendar", tool: "events", arguments: { day: "today" } };
    await t.say("Calendrier personnel");
    await vi.waitFor(() => expect(t.busy()).toBe(false));
    expect(fake.requests[1]).toMatchObject({ tools: [{ function: { name: "call_connector" } }] });
    expect(hold).toHaveBeenCalledOnce();
    expect(call).toHaveBeenCalledWith(expect.objectContaining({ principalId: "ada", account, arguments: { day: "today" } }));
    expect(t.replies().at(-1)?.text).toBe("Meeting at noon");
    hold.mockReturnValueOnce({ engine: "local", decision: Promise.resolve({ behavior: "deny", message: "Refusé" }) });
    await t.say("Refuser");
    await vi.waitFor(() => expect(t.busy()).toBe(false));
    expect(t.replies().at(-1)?.text).toBe("Refusé");
    expect(call).toHaveBeenCalledOnce();
    fake.options.toolCall = undefined;
    fake.options.refuseTools = true;
    await t.say("Bonjour");
    await vi.waitFor(() => expect(t.busy()).toBe(false));
    expect(t.replies().at(-1)?.text).toBe("Oh, nice. It went well, thanks.");
    expect(fake.requests.at(-1)).not.toHaveProperty("tools");
    signal("offline:connected");
    expect(await t.say("Calendrier de l’organisation")).toBeNull();
  });

  it("gives the line back when it is not this leaf's: an organization server, no brief, a busy thread, a room, a command", async () => {
    expect(await setup({ IDENTITY: { kind: "perspicax" } }).say("hello")).toBeNull();
    expect(await setup({ DATA_DIR: mkdtempSync(join(tmpdir(), "empty-briefs-")) }).say("hello")).toBeNull();
    expect(await setup({ threadBusy: () => true }).say("hello")).toBeNull();
    expect(await setup({}, { parallelOf: "p1" }).say("hello")).toBeNull();
    expect(await setup({}, {}, { groupByThread: () => ({ id: "g1" }) }).say("hello")).toBeNull();
    expect(await setup().say("/goal start something")).toBeNull();
    rmSync(join(root, "offline-briefs"), { recursive: true, force: true });
    expect(await setup().say("hello")).toBeNull();
  });

  it("keeps the brief's prompt to the soul, the rules and what is off", () => {
    const prompt = offlineBriefPrompt({
      botId: "b1", name: "Ada", model: "nimbus-mini", soul: "Soul.", rules: "Rules.",
      memoryLines: ["a line"], skillNames: ["calendar"], updatedAt: 1,
    });
    expect(prompt).toContain("You are Ada");
    expect(prompt).toContain("Soul.");
    expect(prompt).toContain("Rules.");
    expect(prompt).toContain("no organization connectors");
    expect(prompt).toContain("no organization tools");
  });
});
it.skipIf(process.platform === "win32")("answers with a shared bot's last downloaded memory and skills after the organization stops", async () => {
  const owner = { sub: "brief-owner", email: "owner@example.test", name: "Owner", preferred_username: "owner", role: "admin" } as const;
  const member = { sub: "brief-member", email: "member@example.test", name: "Member", preferred_username: "member", role: "employee" } as const;
  const org = await startOrgServer({ user: owner, directory: [owner, member] });
  try {
    const first = await org.signIn(owner);
    const second = await org.signIn(member);
    const id = (await org.api("POST", "/api/bots", first, { name: "Survey" })).body.bot.id;
    const path = `/api/bots/${id}`;
    const get = async (route: string) => {
      const reply = await org.api("GET", route, second);
      expect(reply.status).toBe(200);
      return reply.body;
    };
    const { person } = await get("/api/bots?offlineBriefs=");
    expect(person).toBeTruthy();
    expect([403, 404]).toContain((await org.api("GET", path + "/offline-brief", second)).status);
    expect((await org.api("PUT", path + "/grants", first, { target: "user:" + person, level: "use" })).status).toBe(200);
    expect((await org.api("GET", path + "/offline-brief", second)).status).toBe(403);
    expect((await get("/api/bots?offlineBriefs=")).entries).not.toContainEqual(expect.objectContaining({ id }));
    expect((await org.api("PUT", path + "/grants", first, { target: "user:" + person, level: "edit" })).status).toBe(200);
    const sync = createOfflineBriefSync(root, org.base, get);
    await sync();
    expect(readOfflineBrief(root, id)?.name).toBe("Survey");
    expect((await org.api("PUT", path + "/memory", first, { text: "- Survey due Friday\n" })).status).toBe(200);
    await sync();
    expect(readOfflineBrief(root, id)?.memoryLines.join(" ")).toContain("Survey due Friday");
    const skill = "---\nname: map-review\ndescription: Review maps\n---\nReview maps.\n";
    const spare = "---\nname: tide-log\ndescription: Log the tides\n---\nLog tides.\n";
    expect((await org.api("POST", "/api/skills-library", first, { text: skill })).status).toBe(201);
    // A library skill left unassigned must stay out of the brief: the feed
    // carries the assigned names only, never the whole manifest.
    expect((await org.api("POST", "/api/skills-library", first, { text: spare })).status).toBe(201);
    expect((await org.api("PUT", path + "/skills-library", first, { skills: ["map-review"] })).status).toBe(200);
    await sync();
    expect(readOfflineBrief(root, id)?.skillNames).not.toContain("tide-log");
    await org.kill("SIGTERM");
    const t = setup();
    t.bot.id = id;
    expect(await t.say("What is due?")).toBeTruthy();
    await vi.waitFor(() => expect(t.replies()).toHaveLength(1));
    const prompt = String(fake.requests[0]!.messages![0]!.content);
    expect(prompt).toContain("Survey due Friday");
    expect(prompt).toContain("map-review");
    expect(prompt).not.toContain("tide-log");
  } finally {
    await org.close();
  }
}, 90_000);
