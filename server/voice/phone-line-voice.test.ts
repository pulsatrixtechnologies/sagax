import { describe, expect, it } from "vitest";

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
});

describe("phonePersonAuth", () => {
  it("acts as the person for a whole call: the one-minute session renews itself, and the last one is revoked", () => {
    let at = 0;
    const opened: Array<{ id: string; principalId: string; idp?: unknown; label: string }> = [];
    const revoked: string[] = [];
    const host = (): PhoneLineHost => ({
      IDENTITY: { kind: "perspicax", issuer: "https://issuer.example.test" },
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
