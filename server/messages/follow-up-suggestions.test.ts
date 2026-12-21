// Suggestions must not offer what the model cannot do: a model that takes no
// pictures never receives a suggestion that names one.
import { describe, expect, it } from "vitest";
import { keptFollowUpSuggestions, splitFollowUpSuggestions, turnPromptMetadata } from "./follow-up-suggestions.ts";
import { SpecialTokenFilter, followUpSuggestionsOf } from "../harness/special-token-filter.ts";
import type { RuntimeEvent } from "../contracts.ts";

const base = { provider: "codex" as const, threadId: "t1", turnId: "turn-1", createdAt: new Date(0).toISOString() };
const three = ["Explain the error log", "What is in this screenshot?", "Summarise the request"];
const raw = ["The ticket is open.", "<next>", ...three, "</next>"].join("\n");

describe("follow-up suggestions and model pictures", () => {
  it("gives a picture-blind model no suggestion that names a picture", () => {
    const out = splitFollowUpSuggestions(raw, false);
    expect(out.suggestions).toEqual(["Explain the error log", "Summarise the request"]);
  });

  it("keeps every suggestion for a model that reads pictures", () => {
    expect(splitFollowUpSuggestions(raw, true).suggestions).toEqual(three);
    expect(splitFollowUpSuggestions(raw).suggestions).toEqual(three);
  });

  it("filters French picture asks too", () => {
    const french = "Bonjour.\n<next>\nEnvoie une capture d'écran de l'erreur\nDécris le ticket\nRelis la note</next>";
    expect(splitFollowUpSuggestions(french, false).suggestions).toEqual(["Décris le ticket", "Relis la note"]);
  });

  it("keeps nothing when only picture asks remain", () => {
    const only = "<next>\nLook at the photo\nSend a screenshot</next>";
    expect(splitFollowUpSuggestions(only, false).suggestions).toBeUndefined();
    expect(keptFollowUpSuggestions(["A photo", "A note"], false)).toEqual(["A note"]);
    expect(keptFollowUpSuggestions(["A photo", "A note"], true)).toEqual(["A photo", "A note"]);
  });

  it("records a picture-blind engine in the turn metadata, and nothing else", () => {
    const prompt = { stable: "s", volatile: "v" };
    expect(turnPromptMetadata(prompt, undefined, false)).toMatchObject({ images: false });
    expect("images" in turnPromptMetadata(prompt, undefined, true)).toBe(false);
    expect("images" in turnPromptMetadata(prompt)).toBe(false);
  });

  it("keeps the filter on the delivery path", () => {
    const blind = new SpecialTokenFilter(() => true, () => false);
    const event: RuntimeEvent = { ...base, eventId: "e1", type: "item.completed", itemType: "assistant_text", text: raw };
    const [clean] = blind.filter(event);
    expect(followUpSuggestionsOf(clean)).toEqual(["Explain the error log", "Summarise the request"]);
  });
});
