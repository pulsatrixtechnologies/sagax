import { describe, expect, it } from "vitest";

import { catalogVoiceSentence, catalogVoiceWord } from "./catalog-voice-words.ts";
import { openAiRefusal } from "./openai-voice.ts";

describe("a catalog voice provider's sentences", () => {
  it("reads in French and in English, the HTTP status kept", () => {
    const down = openAiRefusal(503, "", true);
    expect(down).toBe(catalogVoiceWord("down", { status: 503 }));
    expect(catalogVoiceSentence(down, "en")).toBe(down);
    expect(catalogVoiceSentence(down, "fr")).toBe("Le fournisseur choisi est injoignable (HTTP 503). Réessaie plus tard.");
    expect(catalogVoiceSentence(openAiRefusal(400, "", true), "fr")).toContain("(HTTP 400)");
    for (const word of ["credits", "key", "busy", "voice", "timedOut", "unreachable", "declined", "emptyAudio"] as const) {
      const french = catalogVoiceSentence(catalogVoiceWord(word), "fr");
      expect(french).toBeTruthy();
      expect(french).not.toBe(catalogVoiceWord(word));
      expect(french).not.toMatch(/[\u2013\u2014]/);
    }
    expect(catalogVoiceSentence("OpenAI is rate-limiting speech. Wait a moment and try again.", "fr")).toBeNull();
  });
});
