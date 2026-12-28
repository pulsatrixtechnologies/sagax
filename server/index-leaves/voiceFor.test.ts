import { describe, expect, it } from "vitest";

import { botNoteVoice } from "./voiceFor.ts";

describe("the voice of a bot's voice note (#9673)", () => {
  const preferences: Record<string, unknown> = { "p-ada": { voice: "rex" }, "p-owner": { voice: "eve" } };
  const host = () => ({
    IDENTITY: { kind: "perspicax" },
    cfg: { tts: { provider: "xai" } },
    voiceModeDeps: { preference: (speaker: { principalId: string }) => preferences[speaker.principalId] },
  });

  it("is each owner's own default", () => {
    expect(botNoteVoice(host(), { id: "b-one" }, "p-owner")).toBe("eve");
    expect(botNoteVoice(host(), { id: "b-two" }, "p-ada")).toBe("rex");
  });

  it("is the voice set on the bot when there is one", () => {
    expect(botNoteVoice(host(), { id: "b-one", voice: "sal" }, "p-owner")).toBe("sal");
  });

  it("reads the owner's new default without replacing a bot's voice (#9675)", () => {
    let voice = "eve";
    const server = { ...host(), voiceModeDeps: { preference: () => ({ voice }) } };
    const own = { id: "b-own", voice: "sal" };
    const plain = { id: "b-plain" };
    const voices = () => [own, plain].map(bot => botNoteVoice(server, bot, "p-owner"));
    expect(voices()).toEqual(["sal", "eve"]);
    voice = "ara";
    expect(voices()).toEqual(["sal", "ara"]);
  });

  it("is left to the server's setting when the owner saved nothing", () => {
    expect(botNoteVoice(host(), { id: "b-one" }, "p-nobody")).toBeUndefined();
  });
});
