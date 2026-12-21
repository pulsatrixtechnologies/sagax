import { describe, expect, it } from "vitest";
import { routeInterpreterTurn } from "./interpreter-turn.ts";

const pair = ["fr", "en"] as const;
const french = "Bonjour, comment est ton voyage ?";
const english = "What would you like to do today?";

describe("two-person interpreter", () => {
  it("routes two French turns to English and the English reply to French", () => {
    const targets = [french, "Je voudrais une table pour deux.", english].map((text) =>
      routeInterpreterTurn(pair, { origin: "microphone", text }).target
    );
    expect(targets).toEqual(["en", "en", "fr"]);
  });

  it("allows a correction for one ambiguous turn without changing the next one", () => {
    const turn = { origin: "microphone", text: "OK" } as const;
    expect(routeInterpreterTurn(pair, turn)).toEqual({ status: "needs-correction" });
    expect(routeInterpreterTurn(pair, { ...turn, correctedSource: "en" }))
      .toEqual({ status: "ready", source: "en", target: "fr" });
    expect(routeInterpreterTurn(pair, { ...turn, text: french }).target).toBe("en");
  });

  it("keeps the selected region and does not guess outside the pair", () => {
    const languages = ["en", "pt-PT"] as const;
    const turn = { origin: "microphone", text: "Como posso fazer isso hoje?" } as const;
    expect(routeInterpreterTurn(languages, turn))
      .toEqual({ status: "ready", source: "pt-PT", target: "en" });
    expect(routeInterpreterTurn(languages, { ...turn, text: french }).status).toBe("needs-correction");
  });

  it("ignores synthesized speech and late corrections after interruption", () => {
    expect(routeInterpreterTurn(pair, { origin: "synthesis", text: english }))
      .toEqual({ status: "ignored" });
    expect(routeInterpreterTurn(pair, {
      origin: "microphone", text: french, interrupted: true, correctedSource: "fr",
    })).toEqual({ status: "ignored" });
  });
});
