import { describe, expect, it } from "vitest";

import type { MediaProviderSource } from "../media/provider-sources.ts";
import type { VoiceModeDeps, VoiceSpeaker } from "./voice-mode-types.ts";
import { phoneVoiceChains } from "./voice-provider-routing.ts";
import type { VoiceKeyCandidate, VoiceKeys } from "./voice-keys.ts";

const OPENAI_KEY = "sk-test-openai-voice-chain";
const GRANT = "grant-for-tests-only";
const SERVER_KEY = "server-key-for-tests-only";

describe("phoneVoiceChains", () => {
  const speaker: VoiceSpeaker = { principalId: "pr_ada" };
  const resolved: VoiceKeys = {
    ok: true,
    keys: [{ key: "xai-test-key-0001aaaa", via: "speaker-key", source: "perspicax-key", last4: "aaaa" }],
  };

  it("lists each other provider in the route's order and does not issue a computer grant", async () => {
    let issued = false;
    const computer: MediaProviderSource = { id: "computer", label: "This computer", baseUrl: "http://127.0.0.1:9/v1", model: "demo-voice", payer: "computer" };
    const server: MediaProviderSource = { id: "server:lab", label: "Demo lab", baseUrl: "http://127.0.0.1:9/v1", model: "demo-voice", payer: "me" };
    const deps = {
      openai: { synthesize: () => undefined },
      providerKeys: (provider: string) => (provider === "openai"
        ? [{ key: OPENAI_KEY, via: "speaker-key", source: "voice-key", last4: "hain", provider: "openai" } satisfies VoiceKeyCandidate]
        : []),
      mediaSourcesFor: async (_person: string | null, use: string, _context: unknown, options?: { list?: boolean }) => {
        if (use !== "speech") return [];
        if (!options?.list) {
          issued = true;
          return [{ ...computer, key: GRANT }, { ...server, key: SERVER_KEY }];
        }
        return [computer, server];
      },
    } as unknown as VoiceModeDeps;
    const chains = await phoneVoiceChains(deps, speaker, resolved);
    expect(issued).toBe(false);
    expect(chains.map((chain) => chain.provider)).toEqual(["openai", "computer", "server:lab"]);
    expect(chains[0]!.voice_keys).toEqual([{ source: "voice-key", auth: "api-key", key: OPENAI_KEY }]);
    expect(chains[1]!.voice_keys).toEqual([{ source: "computer", auth: "api-key" }]);
    expect(chains[2]!.voice_keys).toEqual([{ source: "server", auth: "api-key" }]);
    expect(chains.some((chain) => chain.provider === "xai")).toBe(false);
    const text = JSON.stringify(chains);
    expect(text).not.toContain(GRANT);
    expect(text).not.toContain(SERVER_KEY);
  });

  it("still lists another provider when no xAI credential serves", async () => {
    const deps = {
      openai: { synthesize: () => undefined },
      providerKeys: (provider: string) => (provider === "openai"
        ? [{ key: OPENAI_KEY, via: "speaker-key", source: "voice-key", last4: "hain" } satisfies VoiceKeyCandidate]
        : []),
      mediaSourcesFor: async () => [],
    } as unknown as VoiceModeDeps;
    const chains = await phoneVoiceChains(deps, speaker, { ok: false, cause: "no_credentials" });
    expect(chains).toEqual([{ provider: "openai", voice_keys: [{ source: "voice-key", auth: "api-key", key: OPENAI_KEY }] }]);
  });

  it("returns nothing when the xAI resolution refused the person", async () => {
    let asked = false;
    const deps = { providerKeys: () => { asked = true; return []; } } as unknown as VoiceModeDeps;
    expect(await phoneVoiceChains(deps, speaker, { ok: false, cause: "payer_disabled" })).toEqual([]);
    expect(asked).toBe(false);
  });
});
