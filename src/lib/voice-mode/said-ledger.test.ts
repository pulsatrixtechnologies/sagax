// What a call gave its voice (M-20261207-025): one message gives the same
// words once, another message may say them again, and an answer left open
// by the next line is found again by its end.
import { describe, expect, it } from "vitest";

import { continuesAnswer, SAID_MEMORY_MS, SaidLedger, saidKey } from "./said-ledger";
import { SentenceStream } from "./sentences";

describe("SaidLedger", () => {
  it("lets a message give the same words once, by their words (case, punctuation and fillers aside)", () => {
    const said = new SaidLedger();
    const answer = said.next();
    expect(said.admit(answer, "It is sunny in Montreal.", 0)).toBe(true);
    expect(said.admit(answer, "it is sunny, in Montreal", 10)).toBe(false);
    expect(said.admit(answer, "Euh, it is sunny in Montreal!", 20)).toBe(false);
    expect(said.admit(answer, "Bring an umbrella.", 30)).toBe(true);
    expect(saidKey("C'est l'été, à Montréal.")).toBe("c est l ete a montreal");
  });

  it("lets a new message say the same words again (a repeat the person asked for)", () => {
    const said = new SaidLedger();
    const first = said.next();
    const again = said.next();
    expect(said.admit(first, "It is sunny.", 0)).toBe(true);
    expect(said.admit(again, "It is sunny.", 5_000)).toBe(true);
  });

  it("forgets after SAID_MEMORY_MS, and never refuses a text without words", () => {
    const said = new SaidLedger();
    const answer = said.next();
    expect(said.admit(answer, "It is sunny.", 0)).toBe(true);
    expect(said.admit(answer, "It is sunny.", SAID_MEMORY_MS)).toBe(false);
    expect(said.admit(answer, "It is sunny.", SAID_MEMORY_MS + 1)).toBe(true);
    expect(said.admit(answer, "...", 0)).toBe(true);
    expect(said.admit(answer, "...", 1)).toBe(true);
  });

  it("finds an answer left open by its end: the oldest one the end carries on, once", () => {
    const said = new SaidLedger();
    const stream = new SentenceStream();
    expect(stream.feed("It is sunny. Bring")).toEqual(["It is sunny."]);
    said.park({ stream, text: "It is sunny. Bring", owner: 1 }, 0);
    said.park({ stream: new SentenceStream(), text: "Something else.", owner: 2 }, 0);
    expect(said.claim("A new answer.", 10, true)).toBeNull();
    const found = said.claim("It is sunny. Bring an umbrella.", 10, true)!;
    expect(found).toMatchObject({ owner: 1, cut: false });
    // it finishes where it was: only what it had not said
    expect(found.stream.finish("It is sunny. Bring an umbrella.")).toEqual(["Bring an umbrella."]);
    expect(said.claim("It is sunny. Bring an umbrella.", 20, true)).toBeNull();
  });

  it("a cut answer is found by its end only, never by a new answer's stream", () => {
    const said = new SaidLedger();
    said.park({ stream: new SentenceStream(), text: "It is sunny.", owner: 1 }, 0);
    said.cut();
    // a new answer that starts with the same words streams as a new one
    expect(said.claim("It is sunny. Again.", 10, false)).toBeNull();
    // the cut answer's own end says nothing
    expect(said.claim("It is sunny. And warm.", 10, true)).toMatchObject({ owner: 1, cut: true });
  });

  it("drops what it parked after SAID_MEMORY_MS", () => {
    const said = new SaidLedger();
    said.park({ stream: new SentenceStream(), text: "It is sunny.", owner: 1 }, 0);
    expect(said.claim("It is sunny. And warm.", SAID_MEMORY_MS + 1, true)).toBeNull();
  });

  it("an answer's text so far carries on when it grows, or when the end is a prefix of it", () => {
    expect(continuesAnswer("It is sunny. ", "It is sunny. Bring")).toBe(true);
    expect(continuesAnswer("It is sunny. Bring an umbrella", "It is sunny.")).toBe(true);
    expect(continuesAnswer("It is sunny.", "Something else.")).toBe(false);
    expect(continuesAnswer("", "Anything")).toBe(true);
  });
});
