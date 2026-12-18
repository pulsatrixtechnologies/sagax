import { afterEach, describe, expect, it, vi } from "vitest";

import type { AutoEngine } from "../models/model-auto.ts";
import { removeDesktopInjectHost, upsertDesktopInjectHost } from "../drivers/local-inject.ts";
import { startFakeLocalChat, type FakeLocalChat } from "../testing/fake-local-chat.ts";
import {
  CALL_BRAIN_DESCRIPTION_CHARS,
  CALL_BRAIN_LOOK_MARK,
  CallBrainTurns,
  callBrainEffort,
  callBrainInstruction,
  callBrainLocalModelLine,
  callBrainRefusedConnection,
  callBrainRequest,
  callBrainSaid,
  endsTheCall,
  firstName,
  pickCallBrain,
  resolveCallBrainEndpoint,
  streamCallBrain,
} from "./call-brain.ts";

function engine(over: Partial<AutoEngine> & Pick<AutoEngine, "instanceId">): AutoEngine {
  return { driverKind: "openai-compat", displayName: over.instanceId, models: { default: "", options: [] }, ...over };
}

describe("pickCallBrain", () => {
  const cloud = engine({ instanceId: "cloud", models: { default: "big", options: [{ id: "big", label: "Big" }] } });
  const server = engine({
    instanceId: "compat-nimbus",
    models: { default: "nimbus-large", options: [] },
    unranked: [
      { id: "nimbus-small", label: "Nimbus Small", localNetwork: true },
      { id: "nimbus-large", label: "Nimbus Large", localNetwork: true },
    ],
  });
  const harness = engine({
    instanceId: "pi",
    driverKind: "piAgent",
    unranked: [
      { id: "ollama::acme-7b", label: "Acme 7B", local: true },
      { id: "ollama::acme-3b", label: "Acme 3B", local: true, loaded: true },
    ],
  });

  it("takes nothing when the person has no local model", () => {
    expect(pickCallBrain([cloud])).toBeUndefined();
  });

  it("takes a model this computer has loaded first, then a server's own default", () => {
    expect(pickCallBrain([cloud, server, harness])).toEqual({ instanceId: "pi", model: "ollama::acme-3b", label: "Acme 3B" });
    expect(pickCallBrain([cloud, server])).toEqual({ instanceId: "compat-nimbus", model: "nimbus-large", label: "Nimbus Large" });
  });

  it("keeps the call's model while it is listed, and picks again once it is gone", () => {
    const held = { instanceId: "compat-nimbus", model: "nimbus-small", label: "Nimbus Small" };
    expect(pickCallBrain([server, harness], held)).toBe(held);
    expect(pickCallBrain([harness], held)?.model).toBe("ollama::acme-3b");
  });

  it("never takes another computer's model (the desktop bridge is the next lot)", () => {
    const desk = engine({ instanceId: "pi", unranked: [{ id: "deskabc123::acme-3b", label: "Acme 3B", local: true, loaded: true }] });
    expect(pickCallBrain([desk])).toBeUndefined();
  });

  // [M-20261216-004]: the local model's server refused the connection when
  // the call started; the call does not ask it again on every line
  it("keeps a model out of the call once its server refused, until the probe lists it loaded", () => {
    const one = engine({ instanceId: "pi-one", unranked: [{ id: "ollama::x", label: "X", local: true }] });
    const held = { instanceId: "pi-one", model: "ollama::x", label: "X" };
    // refused and not loaded again: out, held or not
    expect(pickCallBrain([one], held, held)).toBeUndefined();
    expect(pickCallBrain([one], undefined, held)).toBeUndefined();
    // the probe lists it loaded again: offered and held alike
    const loaded = engine({ instanceId: "pi-one", unranked: [{ id: "ollama::x", label: "X", local: true, loaded: true }] });
    expect(pickCallBrain([loaded], undefined, held)?.model).toBe("ollama::x");
    expect(pickCallBrain([loaded], held, held)).toBe(held);
    // a refusal is one row, not the whole engine
    expect(pickCallBrain([server], { instanceId: "compat-nimbus", model: "nimbus-large", label: "Nimbus Large" },
      { instanceId: "compat-nimbus", model: "nimbus-large", label: "Nimbus Large" })?.model).toBe("nimbus-small");
  });

  it("sorts a refused connection from an ordinary error ([M-20261216-004])", () => {
    const cause = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:11434"), { code: "ECONNREFUSED" });
    expect(callBrainRefusedConnection(new TypeError("fetch failed", { cause }))).toBe(true);
    expect(callBrainRefusedConnection(new Error("socket hang up"))).toBe(true);
    expect(callBrainRefusedConnection(new Error("HTTP 500 from the model server"))).toBe(false);
    expect(callBrainRefusedConnection(undefined)).toBe(false);
  });

  it("says the one hand-off line in the call's language, once, never the engine's words ([M-20261216-004])", () => {
    expect(callBrainLocalModelLine("en")).toBe("My local model is not answering, so I am using my usual model.");
    expect(callBrainLocalModelLine("fr-CA")).toBe("Mon modèle local ne répond pas, j'utilise mon modèle habituel.");
    expect(callBrainLocalModelLine("pt-BR")).toBe("Meu modelo local não está respondendo, então vou usar meu modelo habitual.");
    expect(callBrainLocalModelLine(undefined)).toBe("My local model is not answering, so I am using my usual model.");
  });
});

describe("resolveCallBrainEndpoint", () => {
  afterEach(() => removeDesktopInjectHost("deskabc123"));

  it("reaches a host::model row through its host on this computer", () => {
    expect(resolveCallBrainEndpoint({ instanceId: "pi", model: "ollama::acme-3b", label: "Acme 3B" }, undefined))
      .toEqual({ baseUrl: "http://127.0.0.1:11434/v1", key: "ollama", model: "acme-3b", via: "direct" });
  });

  it("says a desktop row goes through the bridge", () => {
    upsertDesktopInjectHost({ id: "deskabc123", label: "Desk", baseUrl: "http://127.0.0.1:4100/d/deskabc123/v1" });
    expect(resolveCallBrainEndpoint({ instanceId: "pi", model: "deskabc123::acme-3b", label: "Acme 3B" }, undefined)?.via).toBe("bridge");
  });

  it("reaches a server's own row through its engine, and nothing when it is down", () => {
    const hold = { instanceId: "compat-nimbus", model: "nimbus-large", label: "Nimbus Large" };
    expect(resolveCallBrainEndpoint(hold, { localChatEndpoint: () => ({ baseUrl: "http://127.0.0.1:9/v1" }) }))
      .toEqual({ baseUrl: "http://127.0.0.1:9/v1", key: "", model: "nimbus-large", via: "direct" });
    expect(resolveCallBrainEndpoint(hold, { localChatEndpoint: () => undefined })).toBeUndefined();
    expect(resolveCallBrainEndpoint(hold, {})).toBeUndefined();
  });
});

describe("callBrainEffort (D-20261207-035)", () => {
  it("answers without reasoning unless the person chose an effort, which stays as on any call turn (D-20261206-113)", () => {
    expect(callBrainEffort(undefined)).toBe("none");
    expect(callBrainEffort("none")).toBe("none");
    expect(callBrainEffort("low")).toBe("low");
    expect(callBrainEffort("high")).toBe("high");
    expect(callBrainEffort("ultracode")).toBe("xhigh");
  });
});

describe("the call instruction", () => {
  it("speaks as the bot, to the person by first name, in two sentences, never guessing, never asking back", () => {
    const text = callBrainInstruction({
      bot: { name: "Ada", title: "Chief of staff", description: `Runs the week. ${"x".repeat(900)}` },
      person: "Grace Hopper",
      language: "fr",
    });
    expect(text).toContain("You are Ada, Chief of staff. Runs the week.");
    expect(text).toContain("live phone call with Grace.");
    expect(text).toContain("Two short sentences at most");
    expect(text).toContain("a small natural reaction first");
    expect(text).toContain("Never end with a follow-up question");
    // D-20261207-036: never an answer it would have to read; the mark, then one sentence
    expect(text).toContain("Never answer from yourself what you would have to read or do: their calendar, email");
    expect(text).toContain(`write ${CALL_BRAIN_LOOK_MARK} first, then one short sentence saying you are looking`);
    // M-20261215-044: a request to put content in the chat is a look line too:
    // the hand-off brings it to the usual turn, which has post_to_chat
    expect(text).toContain("or a request to put content in the chat");
    expect(text).toContain("never claim a result you did not get");
    expect(text).toContain("(their call is set to French)");
    expect(text).not.toContain("x".repeat(CALL_BRAIN_DESCRIPTION_CHARS));
  });

  it("calls a person by their first name, an email by its name part", () => {
    expect(firstName("Ada Lovelace")).toBe("Ada");
    expect(firstName("ada@acme.example")).toBe("ada");
    expect(firstName(undefined)).toBe("the person");
  });
});

describe("callBrainRequest", () => {
  const bot = { name: "Ada", title: "Helper", description: "" };
  const row = (role: "user" | "bot", text: string, kind: "text" | "options" = "text") => ({ role, kind, text });

  it("keeps the current request when the person starts without previous messages", () => {
    const rows = [row("user", "Past"), row("bot", "Earlier"), row("user", "Now")];
    const request = (callHistoryMessages: number) => callBrainRequest({ bot: { ...bot, callHistoryMessages }, rows }).messages.slice(1);
    expect(request(0)).toEqual([{ role: "user", content: "Now" }]);
    expect(request(1).map(item => item.content)).toEqual(["Earlier", "Now"]);
  });

  it("sends the last eight text lines, the newest line last, under 8 KB", () => {
    const rows = Array.from({ length: 30 }, (_, index) => row(index % 2 ? "bot" : "user", `line ${index} ${"y".repeat(900)}`));
    rows.push(row("bot", "a card", "options"), row("user", "what about tomorrow"));
    const request = callBrainRequest({ bot, person: "Grace", rows });
    expect(request.messages[0]!.role).toBe("system");
    expect(request.messages.length).toBeLessThanOrEqual(9);
    expect(request.messages.at(-1)).toEqual({ role: "user", content: "what about tomorrow" });
    expect(request.bytes).toBeLessThan(8 * 1024);
    expect(JSON.stringify(request.messages)).not.toContain("a card");
  });

  it("answers a line said while it still thought together with the line before (D-20261207-030)", () => {
    const request = callBrainRequest({ bot, rows: [row("bot", "Hi."), row("user", "what's the weather"), row("user", "in Montreal I mean")] });
    expect(request.messages.slice(1)).toEqual([
      { role: "assistant", content: "Hi." },
      { role: "user", content: "what's the weather\nin Montreal I mean" },
    ]);
  });

  it("keeps the person's newest words whole, however long the earlier lines are cut", () => {
    const long = `so here is the whole story ${"z".repeat(900)} and my question is: which one?`;
    const request = callBrainRequest({ bot, rows: [row("bot", `old ${"q".repeat(900)}`), row("user", long)] });
    expect(request.messages.at(-1)).toEqual({ role: "user", content: long });
    expect(String(request.messages[1]!.content).length).toBeLessThan(700);
  });

  it("drops an answer after the person's words and adds the call notes of the line", () => {
    const request = callBrainRequest({
      bot, rows: [row("user", "and Paris"), row("bot", "Half of an old answer")],
      meta: { callId: "call-0123456789", interrupted: true, continues: true },
    });
    expect(request.messages.at(-1)).toEqual({ role: "user", content: "and Paris" });
    expect(String(request.messages[0]!.content)).toContain("They interrupted your previous answer");
    expect(String(request.messages[0]!.content)).toContain("this message is the complete version of it");
  });
});

describe("callBrainSaid (D-20261207-036)", () => {
  it("says an ordinary answer as it is, holding a bracket that may open the mark", () => {
    expect(callBrainSaid("Oh, nice. It went well.", false)).toEqual({ text: "Oh, nice. It went well.", handOff: false, complete: false });
    expect(callBrainSaid("Oh, nice. [lo", false)).toEqual({ text: "Oh, nice. ", handOff: false, complete: false });
    expect(callBrainSaid("Oh, nice. [sic]", false).text).toBe("Oh, nice. [sic]");
    // once the answer is over, a piece of the mark is never said (#6679)
    expect(callBrainSaid("Oh, nice. [lo", true).text).toBe("Oh, nice. ");
    expect(callBrainSaid("Oh, nice. [sic", true).text).toBe("Oh, nice. [sic");
  });

  it("hands the line over behind the mark, saying its one sentence and nothing it made up after it", () => {
    expect(callBrainSaid("[look] Je regarde ton agenda.", false)).toEqual({ text: "Je regarde ton agenda.", handOff: true, complete: true });
    expect(callBrainSaid("[look] Je regarde ton agenda. Tu as une réunion à deux heures.", false)).toEqual({ text: "Je regarde ton agenda.", handOff: true, complete: true });
    expect(callBrainSaid("[look] Je consulte ton calendrier.\n\nTon prochain rendez-vous est le vingt-quatre.", true).text).toBe("Je consulte ton calendrier.");
    expect(callBrainSaid("[look] Let me check", false)).toEqual({ text: "Let me check", handOff: true, complete: false });
    expect(callBrainSaid("[look] Let me check", true)).toEqual({ text: "Let me check", handOff: true, complete: true });
    expect(callBrainSaid("[look]", true)).toEqual({ text: "", handOff: true, complete: true });
  });

  it("reads the mark spaced, cased, closed or after the sentence, and never says it", () => {
    expect(callBrainSaid("[ LOOK ]Let me open your budget file. [/look]", true)).toEqual({ text: "Let me open your budget file.", handOff: true, complete: true });
    expect(callBrainSaid("Je regarde ta boîte de réception. [look] Tu as deux courriels.", false)).toEqual({ text: "Je regarde ta boîte de réception.", handOff: true, complete: true });
  });

  // #6679: a mark inside a sentence spoke only the words before it ("I'll look")
  it("reads a mark inside a sentence as one clean sentence", () => {
    expect(callBrainSaid("I'll look [look] at that.", true)).toEqual({ text: "I'll look at that.", handOff: true, complete: true });
    expect(callBrainSaid("Sure, I'll look [ LOOK ] at that. You have two meetings.", false)).toEqual({ text: "Sure, I'll look at that.", handOff: true, complete: true });
    expect(callBrainSaid("Oh, nice. Je regarde [look] ton agenda.", false)).toEqual({ text: "Oh, nice. Je regarde ton agenda.", handOff: true, complete: true });
    expect(callBrainSaid("Let me check [look].", true)).toEqual({ text: "Let me check.", handOff: true, complete: true });
    // while it streams, the sentence grows past the mark and waits for its end
    expect(callBrainSaid("I'll look [look] at th", false)).toEqual({ text: "I'll look at th", handOff: true, complete: false });
  });

  // #6679: a new sentence after the mark is what the model made up (D-20261207-036)
  it("says only the words before the mark when a new sentence follows it, and stops the model there", () => {
    expect(callBrainSaid("Let me check [look] You have two meetings at 3.", true)).toEqual({ text: "Let me check", handOff: true, complete: true });
    expect(callBrainSaid("Je regarde [look] Tu as deux réunions à trois heures.", true)).toEqual({ text: "Je regarde", handOff: true, complete: true });
    expect(callBrainSaid("Let me check [look] 2 meetings at 3.", true)).toEqual({ text: "Let me check", handOff: true, complete: true });
    // while it streams: cut at the first word of the new sentence, nothing of it said
    expect(callBrainSaid("Let me check [look] Y", false)).toEqual({ text: "Let me check", handOff: true, complete: true });
    expect(callBrainSaid("Let me check [look] You have two meet", false)).toEqual({ text: "Let me check", handOff: true, complete: true });
    // nothing after the mark yet: the words before it (as they streamed) wait to see how it goes on
    expect(callBrainSaid("Let me check [look] ", false)).toEqual({ text: "Let me check ", handOff: true, complete: false });
    expect(callBrainSaid("Let me check [look]", true)).toEqual({ text: "Let me check", handOff: true, complete: true });
  });

  // #6679: a promise to look written without the mark was an ordinary answer,
  // and nothing followed it
  it("hands the line over behind a promise to look the model wrote without the mark", () => {
    expect(callBrainSaid("Let me look at your calendar.", false)).toEqual({ text: "Let me look at your calendar.", handOff: true, complete: true });
    expect(callBrainSaid("I'll check your inbox. You have two emails.", true)).toEqual({ text: "I'll check your inbox.", handOff: true, complete: true });
    // a reaction before the promise is not part of the sentence handed on
    expect(callBrainSaid("Sure! Let me look at your calendar.", true)).toEqual({ text: "Let me look at your calendar.", handOff: true, complete: true });
    // while it streams, the sentence grows and waits for its end
    expect(callBrainSaid("Let me look at your cal", false)).toEqual({ text: "Let me look at your cal", handOff: true, complete: false });
    expect(callBrainSaid("Let me look at your calendar", true)).toEqual({ text: "Let me look at your calendar", handOff: true, complete: true });
    // a look in another sense is not a promise: the answer stays the answer
    expect(callBrainSaid("I'm looking forward to the weekend.", true)).toEqual({ text: "I'm looking forward to the weekend.", handOff: false, complete: false });
    expect(callBrainSaid("Oh, nice. It went well.", true)).toEqual({ text: "Oh, nice. It went well.", handOff: false, complete: false });
  });

  // #8183: the calls are spoken in the person's language, so the promise is
  // caught in French too
  it("hands the line over behind a French promise to look, and keeps look-alikes out", () => {
    // the promises: their sentence is said and the line handed on
    expect(callBrainSaid("Laisse-moi regarder ton agenda.", true)).toEqual({ text: "Laisse-moi regarder ton agenda.", handOff: true, complete: true });
    expect(callBrainSaid("Je vais vérifier ton horaire. Tu as une réunion à deux heures.", true)).toEqual({ text: "Je vais vérifier ton horaire.", handOff: true, complete: true });
    // while it streams, the sentence grows and waits for its end
    expect(callBrainSaid("Je regarde ça", false)).toEqual({ text: "Je regarde ça", handOff: true, complete: false });
    expect(callBrainSaid("Attends, je lis ton message. Tu as deux courriels.", true)).toEqual({ text: "Attends, je lis ton message.", handOff: true, complete: true });
    expect(callBrainSaid("Un instant, je cherche ton dossier.", true)).toEqual({ text: "Un instant, je cherche ton dossier.", handOff: true, complete: true });
    // accents optional, as speech recognition may drop them
    expect(callBrainSaid("Je vais verifier ton agenda.", true)).toEqual({ text: "Je vais verifier ton agenda.", handOff: true, complete: true });
    expect(callBrainSaid("Laisse-moi verifier ca.", true)).toEqual({ text: "Laisse-moi verifier ca.", handOff: true, complete: true });
    // the look-alikes are not promises: the answer stays the answer
    expect(callBrainSaid("Je regarde souvent le journal.", true)).toEqual({ text: "Je regarde souvent le journal.", handOff: false, complete: false });
    expect(callBrainSaid("Je lis rarement le journal le soir.", true)).toEqual({ text: "Je lis rarement le journal le soir.", handOff: false, complete: false });
    expect(callBrainSaid("Tu devrais vérifier que ton agenda est à jour.", true)).toEqual({ text: "Tu devrais vérifier que ton agenda est à jour.", handOff: false, complete: false });
    expect(callBrainSaid("Le mieux est de lire le contrat avant de signer.", true)).toEqual({ text: "Le mieux est de lire le contrat avant de signer.", handOff: false, complete: false });
    expect(callBrainSaid("Je vais à la réunion maintenant.", true)).toEqual({ text: "Je vais à la réunion maintenant.", handOff: false, complete: false });
    expect(callBrainSaid("J'y pense au plaisir de te voir.", true)).toEqual({ text: "J'y pense au plaisir de te voir.", handOff: false, complete: false });
  });

  // #6679: an unclosed mark at the very end was spoken as it was
  it("never says a mark left open at the end of the answer, and reads it as the mark", () => {
    expect(callBrainSaid("Let me check your calendar. [look", true)).toEqual({ text: "Let me check your calendar.", handOff: true, complete: true });
    expect(callBrainSaid("Let me check your calendar. [ LOOK ", true)).toEqual({ text: "Let me check your calendar.", handOff: true, complete: true });
    expect(callBrainSaid("[look", true)).toEqual({ text: "", handOff: true, complete: true });
    // while it streams, it waits for its bracket
    expect(callBrainSaid("Let me check your calendar. [look", false)).toEqual({ text: "Let me check your calendar. ", handOff: false, complete: false });
  });
});

describe("endsTheCall", () => {
  it.each(["Okay, bye!", "goodbye", "Merci, au revoir.", "bonne journée", "tu peux raccrocher", "That's all, thanks", "c’est tout pour moi", "hang up please"])(
    "reads %j as the end of the call", (text) => expect(endsTheCall(text)).toBe(true));
  it.each(["what's on my calendar", "rappelle-moi demain", "byte order", "toutes les notes", "tell me about Bayonne"])(
    "reads %j as an ordinary line", (text) => expect(endsTheCall(text)).toBe(false));
});

describe("streamCallBrain", () => {
  let fake: FakeLocalChat | undefined;
  afterEach(async () => { await fake?.close(); fake = undefined; });
  const messages = [{ role: "system" as const, content: "Be brief." }, { role: "user" as const, content: "hello" }];

  it("streams the answer, never the thinking, with the effort asked for", async () => {
    fake = await startFakeLocalChat({ thinking: "hmm, a greeting", reply: () => "Oh, hi. Good to hear you." });
    const pieces: string[] = [];
    const result = await streamCallBrain({
      endpoint: { baseUrl: fake.url, key: "", model: "nimbus-mini", via: "direct" },
      messages, effort: "low", signal: new AbortController().signal, onText: (delta) => pieces.push(delta),
    });
    expect(pieces.join("")).toBe("Oh, hi. Good to hear you.");
    expect(result.text).toBe("Oh, hi. Good to hear you.");
    expect(result.effort).toBe("low");
    expect(result.usage?.input).toBe(120);
    expect(fake.requests[0]).toMatchObject({ model: "nimbus-mini", stream: true, reasoning_effort: "low", max_tokens: 400, messages });
  });

  it("asks a server that refuses reasoning_effort again without it, and remembers", async () => {
    fake = await startFakeLocalChat({ refuseEffort: true });
    const endpoint = { baseUrl: fake.url, key: "", model: "nimbus-mini", via: "direct" as const };
    const result = await streamCallBrain({ endpoint, messages, effort: "low", signal: new AbortController().signal, onText: () => {} });
    expect(result.text).toContain("It went well");
    expect(result.effort).toBeUndefined();
    await streamCallBrain({ endpoint, messages, effort: "low", signal: new AbortController().signal, onText: () => {} });
    expect(fake.requests.map((body) => body.reasoning_effort)).toEqual(["low", undefined, undefined]);
  });

  it("stops at once when aborted", async () => {
    fake = await startFakeLocalChat({ firstPieceMs: 5_000 });
    const abort = new AbortController();
    const started = Date.now();
    setTimeout(() => abort.abort(), 50);
    await expect(streamCallBrain({ endpoint: { baseUrl: fake.url, key: "", model: "nimbus-mini", via: "direct" }, messages, signal: abort.signal, onText: () => {} }))
      .rejects.toThrow();
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe("CallBrainTurns", () => {
  it("merges an answer that had not started, and keeps what a started one said", () => {
    const turns = new CallBrainTurns();
    const first = turns.begin("t1");
    const kept = vi.fn();
    first.onCut = kept;
    expect(turns.cut("t1")).toBe("merged");
    expect(first.abort.signal.aborted).toBe(true);
    expect(kept).not.toHaveBeenCalled();
    expect(turns.current("t1")).toBeUndefined();

    const second = turns.begin("t1");
    second.onCut = kept;
    second.state = "speaking";
    second.written = "Sure, the";
    expect(turns.cut("t1")).toBe("cut");
    // #6679: cut tells the answer whether the person's own words cut it
    expect(kept).toHaveBeenCalledWith("Sure, the", false);
    expect(turns.cut("t1")).toBe("none");
  });

  // #6679: the person talked over a promise to look: the usual model takes
  // the line, and the flight stays until it has
  it("hands a promise the person's words cut over to the usual model", () => {
    const turns = new CallBrainTurns();
    const flight = turns.begin("t1");
    flight.state = "speaking";
    flight.written = "Sure, the";
    const handover = vi.fn(() => "handoff" as const);
    flight.onCut = handover;
    expect(turns.cut("t1", true)).toBe("busy");
    expect(handover).toHaveBeenCalledWith("Sure, the", true);
    expect(flight.abort.signal.aborted).toBe(true);
    expect(turns.current("t1")).toBe(flight);
    expect(turns.cut("t1", true)).toBe("busy");
    flight.end();
    expect(turns.current("t1")).toBeUndefined();
    // a Stop is not the person's words over a promise: the answer is cut, and
    // the cut answer never hands over
    const second = turns.begin("t1");
    second.state = "speaking";
    second.written = "Sure, the";
    second.onCut = vi.fn((_written: string, overWords?: boolean) => (overWords ? "handoff" : undefined));
    expect(turns.cut("t1")).toBe("cut");
    expect(turns.current("t1")).toBeUndefined();
  });

  it("never cuts a line the usual model is taking", async () => {
    const turns = new CallBrainTurns();
    const flight = turns.begin("t1");
    flight.state = "fallback";
    expect(turns.cut("t1")).toBe("busy");
    setTimeout(() => flight.end(), 20);
    await turns.settle("t1", 2_000);
    expect(turns.current("t1")).toBeUndefined();
  });

  it("lets another send wait for the answer, then cuts one that runs too long", async () => {
    const turns = new CallBrainTurns();
    const quick = turns.begin("t1");
    quick.state = "speaking";
    setTimeout(() => { quick.state = "done"; quick.end(); }, 20);
    await turns.settle("t1", 2_000);
    expect(quick.abort.signal.aborted).toBe(false);

    const slow = turns.begin("t1");
    slow.state = "speaking";
    slow.onCut = vi.fn();
    expect(await turns.settle("t1", 20)).toBe("cut");
    expect(slow.abort.signal.aborted).toBe(true);
    expect(slow.onCut).toHaveBeenCalled();
  });
});
