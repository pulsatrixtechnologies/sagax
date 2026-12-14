import { createServer, ServerResponse, type IncomingMessage } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { describe, expect, it } from "vitest";

import { CALL_VOICE_PATH } from "./phone-call-voice.ts";
import { phoneLineVoice, phonePersonAuth, type PhoneLineHost } from "./phone-line-voice.ts";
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

  it("writes a call's summary with the bot's own engine and model, through the server's own one-off call for a bot", async () => {
    const written: unknown[] = [];
    const pending = new Map<IncomingMessage, { socket: Socket; head: Buffer; release(): void }>();
    const deps = {
      organization: true, realtime: {},
      target: (_auth: unknown, botId: string) => (botId === "bot_local" ? { botId, botName: "Nimbus", threadId: "thread_local" } : { status: 404, error: "no such bot" }),
      upgrade: (req: IncomingMessage) => pending.get(req),
      log: () => {},
    } as unknown as VoiceModeDeps;
    const instance = { instanceId: "engine-own", driverKind: "openai-compat", generateText: async () => "unused" };
    // what the server's host gives: the person's session, the bot, its engine and the one-off call
    const host = () => ({
      IDENTITY: {}, principals: { byId: () => ({ name: "Ada" }) },
      sessions: { actAs: () => ({ token: "s1", session: { id: "s1" } }), authenticate: () => ({ id: "s1", principalId: "pr_ada", scopes: ["client"], expiresAt: Date.now() + 60_000 }), revoke: () => {} },
      store: { bot: (botId: string) => (botId === "bot_local" ? { id: botId, name: "Nimbus", modelSelection: { instanceId: "engine-own", model: "own-model" } } : undefined) },
      registry: { get: (instanceId: string) => (instanceId === "engine-own" ? instance : undefined) },
      policyModelRefusal: () => undefined,
      bookedOneShot: (bot: { id: string }, used: { instanceId: string }, purpose: string) => async (prompt: string, options: { model?: string }) => {
        written.push({ bot: bot.id, instance: used.instanceId, purpose, prompt, model: options.model });
        return "Ada asked for the time.";
      },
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
      const socket = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}${CALL_VOICE_PATH}`, { headers: { authorization: `Bearer ${voice.offer("pr_ada")!.ticket}` } } as unknown as string[]);
      const answer = new Promise<unknown>((resolve) => socket.addEventListener("message", (event) => resolve(JSON.parse(String(event.data)))));
      await new Promise((resolve) => socket.addEventListener("open", resolve));
      socket.send(JSON.stringify({ type: "summary", bot: "bot_local", instruction: "Summarize.", text: "user: quelle heure est-il" }));
      expect(await answer).toEqual({ type: "summary", text: "Ada asked for the time." });
      expect(written).toEqual([{ bot: "bot_local", instance: "engine-own", purpose: "call-summary", prompt: "Summarize.\n\nTranscript:\nuser: quelle heure est-il", model: "own-model" }]);
      socket.close();
    } finally {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    }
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
