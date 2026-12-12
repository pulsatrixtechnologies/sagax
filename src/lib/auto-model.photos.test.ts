// The one line a conversation shows when the bot's photo model answered a
// message (upstream #8669), in the reader's language.
import { beforeEach, describe, expect, it } from "vitest";

import { statusActivity } from "./activity-runs";
import { autoReasonSentence, photoModelLine } from "./auto-model";
import { setLocale } from "./i18n";
import type { Message } from "@/state/store";
import type { AutoModelRecord } from "../../shared/auto-model";

const record: AutoModelRecord = {
  instanceId: "computer", model: "acme-vision", engineLabel: "This computer", modelLabel: "Acme Vision",
  role: "orchestration", tier: "vision", taskClass: "vision", reason: "photos", fromEngineLabel: "Nimbus", at: 1,
};
const row = (autoModel: AutoModelRecord) => ({
  id: "m1", at: 1, role: "bot", kind: "activity", text: "", autoModel,
  tool: { name: "notice: Photos: Acme Vision on This computer reads this message's photos; Nimbus keeps writing the rest.", ok: true },
}) as unknown as Message;

describe("the photo model's line", () => {
  beforeEach(() => setLocale("en"));

  it("names the model that read the photos and the one that keeps writing", () => {
    expect(photoModelLine(record)).toBe("Photos: Acme Vision on This computer reads this message's photos; Nimbus keeps writing the rest.");
    expect(autoReasonSentence(record)).toBe(photoModelLine(record));
  });

  it("names no other engine when the photo model is on the bot's own", () => {
    const { fromEngineLabel: _, ...own } = record;
    expect(photoModelLine(own)).toBe("Photos: Acme Vision reads this message's photos; the bot's own model keeps writing the rest.");
  });

  it("reads in French in the conversation, never as the server's English words", () => {
    setLocale("fr");
    expect(statusActivity(row(record))).toEqual({ kind: "notice", text: "Photos : Acme Vision sur This computer lit les photos de ce message; Nimbus continue d'écrire le reste." });
  });
});
