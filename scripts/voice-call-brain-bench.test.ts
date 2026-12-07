// The call's brain bench runs (scripts/voice-call-brain-bench.ts): a few
// turns against the fake model server on this machine, every number
// measured, every labelled line read. The real numbers come from a run
// against a real model server (BENCH_CHAT_API), not from here.
import { afterEach, expect, it } from "vitest";

import { startFakeLocalChat, type FakeLocalChat } from "../server/testing/fake-local-chat.ts";
import { LABELLED_LINES, LOOKUP_LINES, routeOf, runCallBrainBench } from "./voice-call-brain-bench.ts";

let fake: FakeLocalChat | undefined;
afterEach(async () => { await fake?.close(); fake = undefined; });

it("times call turns on the server's clock and reads where each labelled line goes", async () => {
  fake = await startFakeLocalChat({ firstPieceMs: 20, pieceMs: 2 });
  const result = await runCallBrainBench({ endpoint: { baseUrl: fake.url, key: "", model: "nimbus-mini", via: "direct" }, turns: 4, effort: "low" });
  expect(result.turns).toHaveLength(4);
  for (const turn of result.turns) {
    expect(turn.firstWordMs).toBeGreaterThan(0);
    expect(turn.firstSentenceMs).toBeGreaterThanOrEqual(turn.firstWordMs!);
    expect(turn.totalMs).toBeGreaterThanOrEqual(turn.firstSentenceMs!);
    expect(turn.contextBytes).toBeLessThan(8 * 1024);
  }
  expect(result.late).toBe(0);
  expect(result.handOffs).toBe(0);
  expect(result.firstWord.median).not.toBeNull();
  expect(result.routing.of).toBe(LABELLED_LINES.length);
  // every labelled line goes where it belongs, a script asked for beside the call included (D-20261207-037)
  expect(result.routing.wrong).toEqual([]);
  expect(result.lookups).toHaveLength(LOOKUP_LINES.length);
  // the conversation grows: the last turn sends more context than the first
  expect(result.turns.at(-1)!.contextBytes).toBeGreaterThan(result.turns[0]!.contextBytes);
});

it("sends the end of a call to the usual model and a line of code beside it", () => {
  expect(routeOf("ok thanks, bye")).toBe("usual");
  expect(routeOf("can you fix the bug in the login page code")).toBe("beside");
  expect(routeOf("tell me a joke")).toBe("brain");
});

it("sends a script asked for beside the call, in English and French (D-20261207-037)", () => {
  for (const text of ["écris-moi un script", "écris-moi un script qui sauvegarde mes documents", "write me a python script that renames my photos by date", "can you write a bash script for my backups"]) {
    expect(routeOf(text), text).toBe("beside");
  }
});

it("counts the lookup lines the brain hands to the usual model, and says only its sentence (D-20261207-036)", async () => {
  fake = await startFakeLocalChat({ reply: (body) => (/calendar|agenda|email|courriel|weather|billets|fichier|rendez-vous/.test(String(body.messages?.at(-1)?.content))
    ? "[look] One moment, I'm looking. You're free all day."
    : "Oh, nice. It went well, thanks.") });
  const result = await runCallBrainBench({ endpoint: { baseUrl: fake.url, key: "", model: "nimbus-mini", via: "direct" }, turns: 2, effort: "none", withLookups: true });
  const brain = result.lookups.filter((row) => row.route === "brain");
  expect(brain.length).toBeGreaterThan(5);
  for (const row of brain) expect(row).toMatchObject({ handOff: true, answer: "One moment, I'm looking." });
  expect(result.handOffs).toBe(0);
});
