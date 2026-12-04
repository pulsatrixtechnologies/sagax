// #5948 review 2: what the provider list reads of the installation's voice
// keys and of who pays, from the same places the voice and GET
// /api/me/engines read them.
import { describe, expect, it, vi } from "vitest";
import { createProviderCatalogDeps } from "./providerCatalogDeps.ts";
import { createVoiceProviderKeys, installationVoiceKeys } from "./voiceProviderKeys.ts";
import { ELEVENLABS_VOICE_SERVER_ENGINE, FISH_VOICE_SERVER_ENGINE } from "../../shared/voice-mode.ts";

const host = (fields: { kind: "perspicax" | "solo"; key?: string; fishKey?: string; allowed?: string[]; orgMedia?: boolean }) => ({
  IDENTITY: { kind: fields.kind },
  voiceModeDeps: { orgMeansForMembers: () => fields.orgMedia === true },
  cfg: { tts: { key: fields.key, fishKey: fields.fishKey } },
  // the cloud plan's included voice stands behind an empty key
  voiceCredential: (own: string | undefined) => ({ token: own || "included-voice" }),
  serverEngineAllowedFor: (principalId: string, engine: string) => fields.kind !== "perspicax" || (principalId === "person-a" && (fields.allowed ?? []).includes(engine)),
  VOICE_SERVER_ENGINE: "grokVoice",
  keyLast4: (key: string) => key.slice(-4),
  providerAccountOwner: () => null,
  providerAccounts: { key: async () => undefined },
});

describe("installationVoiceKeys", () => {
  it("reads ElevenLabs (the cloud plan's included voice too) and Fish as the voice does, under its per-person gate", async () => {
    expect(installationVoiceKeys(host({ kind: "solo", fishKey: "fish-key-demo" }), null)).toEqual(["elevenlabs", "fish"]);
    expect(installationVoiceKeys(host({ kind: "solo" }), null)).toEqual(["elevenlabs"]);
    const org = host({ kind: "perspicax", orgMedia: true, key: "eleven-key-demo", fishKey: "fish-key-demo", allowed: [FISH_VOICE_SERVER_ENGINE] });
    expect(installationVoiceKeys(org, "person-a")).toEqual(["fish"]);
    expect(installationVoiceKeys(org, "person-b")).toEqual([]);
    // the voice serves the same key to the same person
    const voice = createVoiceProviderKeys(() => org);
    expect((await voice("fish", { principalId: "person-a" })).map((key: { via: string }) => key.via)).toEqual(["org-key"]);
    expect(await voice("elevenlabs", { principalId: "person-a" })).toEqual([]);
    // given both, both
    const both = host({ kind: "perspicax", orgMedia: true, key: "eleven-key-demo", fishKey: "fish-key-demo", allowed: [ELEVENLABS_VOICE_SERVER_ENGINE, FISH_VOICE_SERVER_ENGINE] });
    expect(installationVoiceKeys(both, "person-a")).toEqual(["elevenlabs", "fish"]);
  });
  it("withholds organization voice keys with the media setting off, keeping personal keys available", async () => {
    const settings = host({ kind: "perspicax", fishKey: "fish-key-demo", allowed: [ELEVENLABS_VOICE_SERVER_ENGINE, FISH_VOICE_SERVER_ENGINE] });
    const org = { ...settings, providerAccountOwner: (id: string) => ({ id }), providerAccounts: { key: async () => "personal-demo" } };
    expect(installationVoiceKeys(org, "person-a")).toEqual([]);
    const getKeys = createVoiceProviderKeys(() => org);
    for (const provider of ["fish", "elevenlabs"]) {
      expect((await getKeys(provider, { principalId: "person-a" })).map((key: { via: string }) => key.via)).toEqual(["speaker-key"]);
    }
  });

});

describe("createProviderCatalogDeps", () => {
  const session = { kind: "session", session: { principalId: "person-a" } } as never;
  it("says who pays each engine from the person's verdict (myEngineAccess), on an organization server only", () => {
    const myEngineAccess = vi.fn((_person: string, entry: { instanceId: string }) => ({ myTurns: entry.instanceId === "grok-api" ? "org-key" : "key" }));
    const bindings = { IDENTITY: { kind: "perspicax" }, sessionPrincipal: () => "person-a", myEngineAccess, registry: { entries: () => [{ instanceId: "grok-api" }, { instanceId: "codex" }] } };
    const turns = createProviderCatalogDeps(() => bindings).turns!(session)!;
    expect([turns("grok-api"), turns("codex"), turns("gone")]).toEqual(["org-key", "key", undefined]);
    expect(myEngineAccess).toHaveBeenCalledWith("person-a", { instanceId: "grok-api" });
    expect(createProviderCatalogDeps(() => ({ ...bindings, IDENTITY: { kind: "solo" } })).turns!(session)).toBeUndefined();
  });
});
