// #9918: the sentence a wait's end notice reads in, from the key and the
// values the server stored with it. The sidebar previews and the conversation's
// bubble both draw it through here, so the two always agree, in the reader's
// language; the stored English words are the fallback for a key this build does
// not know.
import { afterEach, describe, expect, it } from "vitest";
import { setLocale } from "@/lib/i18n";
import { waitNoticeSentence } from "./wait-notice";

describe("waitNoticeSentence (#9918)", () => {
  afterEach(() => { setLocale("en"); });

  it("draws the notice in the reader's language from its key and values", () => {
    const words = { key: "chat.wait.botIdle", vars: { label: "Coder's review", bot: "Coder" } };
    setLocale("fr");
    expect(waitNoticeSentence(words, "Coder's review: done. Coder finished.")).toBe("Coder's review : c'est fait. Coder a terminé.");
    setLocale("en");
    expect(waitNoticeSentence(words, "Coder's review: done. Coder finished.")).toBe("Coder's review: done. Coder finished.");
  });

  it("keeps the stored words when this build does not know the key", () => {
    setLocale("fr");
    expect(waitNoticeSentence({ key: "chat.wait.fromTheFuture", vars: { label: "x" } }, "stored English words")).toBe("stored English words");
  });

  it("falls back to the stored words when the message carries no notice", () => {
    setLocale("fr");
    expect(waitNoticeSentence(undefined, "plain words")).toBe("plain words");
  });
});