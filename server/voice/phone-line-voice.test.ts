import { describe, expect, it } from "vitest";

import { phoneLineVoice } from "./phone-line-voice.ts";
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
});
