import { createServer, ServerResponse, type IncomingMessage } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { describe, expect, it } from "vitest";

import { ENGINE_KINDS, engineOperationsShown } from "../runtime/capabilities.ts";
import { holdCallLine } from "./call-line-check.ts";
import { CALL_VOICE_PATH } from "./phone-call-voice.ts";
import { callModel, operationsShown, phoneLineVoice, phonePersonAuth, type CallBotHost, type PhoneLineHost } from "./phone-line-voice.ts";
import type { VoiceModeDeps, VoiceSpeaker } from "./voice-mode-types.ts";

describe("phoneLineVoice", () => {
  it("answers the keys and the chains for the person asked, never another", async () => {
    const asked: string[] = [];
    const speakerOf = (principalId: string): VoiceSpeaker => { asked.push(principalId); return { principalId }; };
    const deps = {
      serverKey: () => "xai-test-key-0001aaaa",
      openai: { synthesize: () => undefined },
      providerKeys: (_provider: string, speaker: VoiceSpeaker) => [{ key: `sk-test-${speaker.principalId}`, via: "speaker-key", source: "voice-key", last4: null, provider: "openai" }],
    } as unknown as VoiceModeDeps;
    const line = phoneLineVoice(deps, speakerOf);
    const resolved = await line.voiceKeys("pr_ada");
    expect(resolved).toMatchObject({ ok: true, keys: [{ source: "server" }] });
    expect(await line.voiceChains("pr_ada", resolved)).toEqual([
      { provider: "openai", voice_keys: [{ source: "voice-key", auth: "api-key", key: "sk-test-pr_ada" }] },
    ]);
    expect(asked).toEqual(["pr_ada", "pr_ada"]);
  });

  it("offers the audio bridge only when the server can act as the person", () => {
    const deps = { realtime: {} } as unknown as VoiceModeDeps;
    expect(phoneLineVoice(deps, (principalId) => ({ principalId })).callVoice).toBeUndefined();
    expect(phoneLineVoice(deps, (principalId) => ({ principalId }), () => ({})).callVoice).toBeDefined();
  });

  // Changed with the second review of this lot: this case used to expect a
  // summary written from the bot id alone, on the bot's settings of the
  // moment. A summary is now written only from what a call this server
  // carried kept (its caller, its conversation, its model), so a summary
  // that names no such call is refused and no model is asked. The summary
  // of a carried call is proven in phone-call-voice.test.ts, and its
  // account rule in phone-call-summary.test.ts.
  it("writes no summary for a call it did not carry: the bot's settings of the moment are never asked in its place", async () => {
    const written: unknown[] = [];
    const pending = new Map<IncomingMessage, { socket: Socket; head: Buffer; release(): void }>();
    const deps = {
      organization: true, realtime: {},
      target: (_auth: unknown, botId: string) => (botId === "bot_local" ? { botId, botName: "Nimbus", threadId: "thread_local" } : { status: 404, error: "no such bot" }),
      upgrade: (req: IncomingMessage) => pending.get(req),
      log: () => {},
    } as unknown as VoiceModeDeps;
    const instance = { instanceId: "engine-own", driverKind: "demo-engine", generateText: async (prompt: string) => { written.push(prompt); return "A summary."; } };
    // what the server's host gives: the person's session, the bot and its engine
    const host = () => ({
      IDENTITY: {}, principals: { byId: () => ({ name: "Ada" }) },
      sessions: { actAs: () => ({ token: "s1", session: { id: "s1" } }), authenticate: () => ({ id: "s1", principalId: "pr_ada", scopes: ["client"], expiresAt: Date.now() + 60_000 }), revoke: () => {} },
      store: { bot: (botId: string) => (botId === "bot_local" ? { id: botId, name: "Nimbus", modelSelection: { instanceId: "engine-own", model: "own-model" } } : undefined), projectBotForTask: () => null },
      registry: { get: (instanceId: string) => (instanceId === "engine-own" ? instance : undefined) },
      policyModelRefusal: () => undefined,
      backgroundUsage: () => undefined,
      speakerAccess: async () => { written.push("resolved"); return {}; },
    });
    const voice = phoneLineVoice(deps, (principalId) => ({ principalId }), host).callVoice!;
    const server = createServer((_req, res) => { res.writeHead(404).end(); });
    server.on("upgrade", (req, socket, head) => {
      const res = new ServerResponse(req);
      res.assignSocket(socket as Socket);
      pending.set(req, { socket: socket as Socket, head, release: () => {} });
      void voice.open(req, res, /^Bearer (\S+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "").then((taken) => { if (!taken) socket.destroy(); });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      for (const calls of [undefined, ["a-call-of-another-server"]]) {
        const socket = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}${CALL_VOICE_PATH}`, { headers: { authorization: `Bearer ${voice.offer("pr_ada")!.ticket}` } } as unknown as string[]);
        const answer = new Promise<unknown>((resolve) => socket.addEventListener("message", (event) => resolve(JSON.parse(String(event.data)))));
        await new Promise((resolve) => socket.addEventListener("open", resolve));
        socket.send(JSON.stringify({ type: "summary", bot: "bot_local", ...(calls ? { calls } : {}), instruction: "Summarize.", text: "user: quelle heure est-il" }));
        expect(await answer).toEqual({ type: "refused", code: "no_summary" });
        socket.close();
      }
      expect(written).toEqual([]);
    } finally {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    }
  });
});

describe("what a call reads of the bot it speaks for", () => {
  const bots: Record<string, { modelSelection: { instanceId: string; model?: string } }> = {
    bot_chat: { modelSelection: { instanceId: "engine-chat", model: "chat-model" } },
    bot_asks: { modelSelection: { instanceId: "engine-asks" } },
    bot_unseen: { modelSelection: { instanceId: "engine-unseen", model: "m" } },
    bot_lost: { modelSelection: { instanceId: "engine-gone", model: "m" } },
  };
  // one engine of each kind the capability table knows (runtime/capabilities.ts), by what the table says of it
  const kindThat = (shown: ReturnType<typeof engineOperationsShown>) => ENGINE_KINDS.find((kind) => engineOperationsShown(kind) === shown)!;
  const kinds: Record<string, string> = { "engine-chat": kindThat("server"), "engine-asks": kindThat("asked"), "engine-unseen": kindThat(undefined), "engine-task": kindThat("server") };
  const host = (level = "full", task?: { modelSelection: { instanceId: string; model?: string } }): CallBotHost => ({
    store: { bot: (botId) => bots[botId], projectBotForTask: () => task ?? null },
    registry: { get: (instanceId) => (kinds[instanceId] ? { driverKind: kinds[instanceId]! } : undefined) },
    approvalModeForTurn: () => level,
  });

  it("says every operation is shown only for an engine that lets this server see each one before it runs", () => {
    // this server runs each tool of a chat engine itself, at every level
    for (const level of ["ask", "auto", "full"]) expect(operationsShown(() => host(level), "bot_chat", "t")).toBe(true);
    // an engine that asks before each one does so at Ask, where a call's turn runs it from Full access
    expect(operationsShown(() => host("full"), "bot_asks", "t")).toBe(true);
    // Changed back with the fifth round of this lot (the third round made this false, which put the
    // keypad code before every sentence of a call with a bot at its own Ask, the default level of an
    // organization server's bots, more than D-20261213-064 asks). At the bot's own Ask the engine's
    // own ask decides what is an action, and a read it runs unasked there, asked on a call's turn
    // only so the line sees it, gets no card (own-file-reads.ts launchFolderRead).
    expect(operationsShown(() => host("ask"), "bot_asks", "t")).toBe(true);
    // at a level where that engine answers some by itself, they are not seen
    expect(operationsShown(() => host("auto"), "bot_asks", "t")).toBe(false);
    // an engine that runs its own file and shell operations with no word here, an engine that is gone, no such bot
    for (const botId of ["bot_unseen", "bot_lost", "bot_unknown"]) expect(operationsShown(() => host("full"), botId, "t"), botId).toBe(false);
    // the conversation's own model wins over the bot's
    expect(operationsShown(() => host("full", bots.bot_unseen), "bot_chat", "t")).toBe(false);
  });

  it("says no for words that would be steered into a turn already running there that is not the call's", () => {
    // a routine's or a typed message's turn runs at its own level, unasked: the line checks the words whole, as before
    const running = (origin?: { kind: string; call?: { id: string; request: string } }): CallBotHost => ({
      ...host("full"),
      store: { ...host("full").store, messagesFor: () => [] },
      directRequestOwners: { get: (threadId) => (threadId === "t" ? { messageId: "m-0", ...(origin ? { origin } : {}) } : undefined) },
    });
    expect(operationsShown(() => running(), "bot_asks", "t")).toBe(false);
    expect(operationsShown(() => running({ kind: "user" }), "bot_asks", "t")).toBe(false);
    const line = holdCallLine("call-steer", "t", async () => ({ run: true }));
    try {
      // the call's own turn runs at Ask from Full access and asks before each operation: the words are talk
      expect(operationsShown(() => running({ kind: "user", call: { id: "call-steer", request: "m-0" } }), "bot_asks", "t")).toBe(true);
      // another call's request, or nothing running there
      expect(operationsShown(() => running({ kind: "user", call: { id: "call-other", request: "m-0" } }), "bot_asks", "t")).toBe(false);
      expect(operationsShown(() => host("full"), "bot_asks", "t")).toBe(true);
      // this server runs each tool of a chat engine itself, whatever turn runs
      expect(operationsShown(() => running(), "bot_chat", "t")).toBe(true);
    } finally {
      line.letGo();
    }
  });

  it("keeps the engine and model the bot's turns run on in that conversation", () => {
    expect(callModel(() => host(), "bot_chat", "t")).toEqual({ instanceId: "engine-chat", model: "chat-model" });
    expect(callModel(() => host(), "bot_asks", "t")).toEqual({ instanceId: "engine-asks" });
    expect(callModel(() => host("full", { modelSelection: { instanceId: "engine-task", model: "task-model" } }), "bot_chat", "t")).toEqual({ instanceId: "engine-task", model: "task-model" });
    expect(callModel(() => host(), "bot_unknown", "t")).toBeUndefined();
  });
});

describe("phonePersonAuth", () => {
  it("acts as the person for a whole call: the one-minute session renews itself, and the last one is revoked", () => {
    let at = 0;
    const opened: Array<{ id: string; principalId: string; idp?: unknown; label: string }> = [];
    const revoked: string[] = [];
    const host = (): PhoneLineHost => ({
      IDENTITY: { issuer: "https://issuer.example.test" },
      principals: { byId: () => ({ name: "Ada" }) },
      sessions: {
        actAs: (input) => {
          const id = `s${opened.length + 1}`;
          opened.push({ id, principalId: input.principalId, label: input.label, ...(input.idp ? { idp: input.idp } : {}) });
          return { token: id, session: { id } };
        },
        authenticate: (token) => ({ id: token, principalId: "pr_ada", scopes: ["client"], expiresAt: at + 60_000 }) as never,
        revoke: (id) => { revoked.push(id); },
      },
    });
    const person = phonePersonAuth(host, { principalId: "pr_ada", sub: "sub-ada" }, () => at)!;
    const session = () => (person.auth.kind === "session" ? person.auth.session.id : "");
    expect(session()).toBe("s1");
    expect(opened[0]).toEqual({ id: "s1", principalId: "pr_ada", label: "Ada", idp: { iss: "https://issuer.example.test", sub: "sub-ada", role: "employee" } });
    at += 30_000;
    expect(session()).toBe("s1");
    // within twenty seconds of its end, the next read is a new live session
    at += 15_000;
    expect(session()).toBe("s2");
    expect(person.auth.scopes).toEqual(["client"]);
    at += 10 * 60_000;
    expect(session()).toBe("s3");
    person.release();
    expect(revoked).toEqual(["s3"]);
    // a person who cannot act on this server gets no call
    expect(phonePersonAuth(() => ({ ...host(), sessions: { ...host().sessions, actAs: () => null } }), { principalId: "pr_off" })).toBeNull();
  });
});
