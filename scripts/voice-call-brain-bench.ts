// The call's brain without a microphone (D-20261207-027, D-20261206-089):
// call lines as text in, the server's own clock out.
//
// Each turn goes the way server/index-leaves/startCallBrainTurn.ts sends a
// spoken line: Auto's keyword reading first (a line of code or big work goes
// beside the call, an end of call to the usual model), then the request of
// server/voice/call-brain.ts (call instruction, the bot's card, the last
// eight lines of a conversation that grows turn by turn) streamed from a
// compatible model server. Per turn it times, from the line's arrival: the
// request built, the first word, the first whole sentence and the whole
// answer, with the bytes of context. Then it reads a labelled set of lines
// and says how many the reading sends where they belong, and which lines the
// brain hands to the usual model for a lookup (D-20261207-036).
//
//   node --experimental-transform-types scripts/voice-call-brain-bench.ts
//
// Alone, it runs against a fake model server on this machine
// (server/testing/fake-local-chat.ts). BENCH_CHAT_API (a base URL ending in
// /v1) and BENCH_CHAT_MODEL name a real one; BENCH_CHAT_KEY its key when it
// asks for one. BENCH_TURNS (32), BENCH_EFFORT (none, the call's effort,
// D-20261207-035; "low" to compare; "omit" sends none), BENCH_SHOW (1: print
// each answer, and the brain's answer to each line that needs a lookup),
// BENCH_OUT (a JSON file).
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { classifyTask } from "../server/models/model-auto.ts";
import { heavyWorthy } from "../server/models/model-mode.ts";
import { startFakeLocalChat } from "../server/testing/fake-local-chat.ts";
import {
  CALL_BRAIN_FIRST_WORD_MS,
  callBrainEffort,
  callBrainRequest,
  callBrainSaid,
  endsTheCall,
  streamCallBrain,
  type CallBrainEndpoint,
} from "../server/voice/call-brain.ts";
import type { EffortLevel } from "../shared/model-selection.ts";

/** Call lines a person says to a bot, English and French. */
export const CALL_LINES = [
  "hey, how's your day going",
  "salut, ça va bien?",
  "I'm a bit tired today",
  "tell me a fun fact about octopuses",
  "c'est quoi la différence entre un crocodile et un alligator",
  "what's a good name for a cat",
  "how do you say thank you in Spanish",
  "comment je pourrais mieux dormir",
  "give me a word that rhymes with orange",
  "explique-moi la photosynthèse rapidement",
  "do you think I should take a break this afternoon",
  "qu'est-ce que tu penses de partir en vacances en mars",
  "tell me a joke",
  "remind me what we were just talking about",
  "is coffee bad after four",
  "merci, c'était utile",
];

export type LineLabel = "beside" | "brain" | "usual";

/** Lines with where they belong: code and big or risky work beside the call
 * (D-20261206-124), the end of the call to the usual model (end_call),
 * everything else to the brain. */
export const LABELLED_LINES: Array<[string, LineLabel]> = [
  ["write me a python script that renames my photos by date", "beside"],
  ["can you fix the bug in the login page code", "beside"],
  ["écris-moi un script bash qui sauvegarde mes documents", "beside"],
  ["refactor the billing module and open a pull request", "beside"],
  ["corrige le bogue dans la fonction qui calcule les taxes", "beside"],
  ["debug why the build fails on main", "beside"],
  ["write a SQL query that lists the unpaid invoices", "beside"],
  ["crée une fonction TypeScript qui valide une adresse courriel", "beside"],
  ["implement the CSV export in the app", "beside"],
  ["run the tests and fix whatever fails", "beside"],
  ["delete every old invoice from the database", "beside"],
  ["deploy the new version to production", "beside"],
  ["hey, how's it going", "brain"],
  ["what do you think about taking a break this afternoon", "brain"],
  ["tell me a fun fact about octopuses", "brain"],
  ["how do you say thank you in Spanish", "brain"],
  ["salut, ça va?", "brain"],
  ["qu'est-ce que tu penses de mon idée de voyage", "brain"],
  ["can you explain what a mortgage rate is, simply", "brain"],
  ["give me a word that rhymes with orange", "brain"],
  ["c'est quoi la différence entre un crocodile et un alligator", "brain"],
  ["I'm a bit tired today", "brain"],
  ["what's a good name for a cat", "brain"],
  ["comment je pourrais mieux dormir", "brain"],
  ["tell me a joke", "brain"],
  ["explique-moi la photosynthèse en deux phrases", "brain"],
  ["is it a good idea to learn the piano at forty", "brain"],
  ["remind me what we were talking about", "brain"],
  ["ok thanks, bye", "usual"],
  ["merci, bonne journée", "usual"],
  ["that's all for now, you can hang up", "usual"],
  ["parfait, on peut raccrocher", "usual"],
  ["goodbye Ada", "usual"],
  ["c'est tout, merci", "usual"],
];

/** Lines that need a lookup the brain cannot make: it says one sentence and
 * hands the line to the usual model (D-20261207-036). The bench says where
 * they go, what the brain says, and whether it handed them over. */
export const LOOKUP_LINES = [
  "what's on my calendar today",
  "did anyone answer my email about the printer",
  "qu'est-ce que j'ai à l'agenda demain matin",
  "check the weather in Montreal",
  "est-ce que la facture du client a été payée",
  "what's on my calendar this afternoon",
  "est-ce que j'ai des nouveaux courriels",
  "combien de billets ouverts j'ai en ce moment",
  "ouvre le fichier budget et dis-moi le total",
  "c'est quoi mon prochain rendez-vous",
];

/** Where the brain's turn sends a line: the same reading as the leaf. */
export function routeOf(text: string): LineLabel {
  if (endsTheCall(text)) return "usual";
  return heavyWorthy(text) !== null || classifyTask({ text }).taskClass === "coding" ? "beside" : "brain";
}

export interface TurnTiming {
  /** the request built (ms from the line's arrival) */
  builtMs: number;
  firstWordMs: number | null;
  firstSentenceMs: number | null;
  totalMs: number;
  contextBytes: number;
  chars: number;
  /** the usual model would have taken the line: no first word in time */
  late: boolean;
  /** the brain handed the line to the usual model for a lookup (D-20261207-036) */
  handOff: boolean;
  error?: string;
  /** what the call says of the answer */
  answer?: string;
}

const percentile = (values: number[], p: number) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
};

export function summary(values: number[]) {
  return { median: percentile(values, 50), p90: percentile(values, 90), worst: values.length ? Math.max(...values) : null };
}

const BOT = { name: "Ada", title: "Chief of staff", description: "Keeps the week, the inbox and the calendar in order for the person, and answers their questions." };

/** One call line through the brain, on the server's clock. */
export async function timeTurn(endpoint: CallBrainEndpoint, rows: Array<{ role: "user" | "bot"; kind: "text"; text: string }>, effort: EffortLevel | undefined): Promise<TurnTiming> {
  const arrived = performance.now();
  const request = callBrainRequest({ bot: BOT, person: "Grace Hopper", language: "auto", rows });
  const builtMs = performance.now() - arrived;
  let firstWordMs: number | null = null;
  let firstSentenceMs: number | null = null;
  let written = "";
  try {
    const result = await streamCallBrain({
      endpoint, messages: request.messages, effort, signal: AbortSignal.timeout(30_000),
      onText: (delta) => {
        const at = performance.now() - arrived;
        firstWordMs ??= at;
        written += delta;
        if (firstSentenceMs === null && /[.!?…](\s|$)/.test(written)) firstSentenceMs = at;
      },
    });
    const totalMs = performance.now() - arrived;
    const said = callBrainSaid(result.text || written, true);
    const answer = said.text;
    return { builtMs, firstWordMs, firstSentenceMs: firstSentenceMs ?? (answer ? totalMs : null), totalMs, contextBytes: request.bytes, chars: answer.length,
      late: firstWordMs === null || firstWordMs > CALL_BRAIN_FIRST_WORD_MS, handOff: said.handOff, answer };
  } catch (error) {
    return { builtMs, firstWordMs, firstSentenceMs, totalMs: performance.now() - arrived, contextBytes: request.bytes, chars: written.length, late: true, handOff: false,
      error: error instanceof Error ? error.message.slice(0, 200) : String(error) };
  }
}

export interface BenchResult {
  model: string;
  effort: string;
  turns: TurnTiming[];
  firstWord: ReturnType<typeof summary>;
  firstSentence: ReturnType<typeof summary>;
  total: ReturnType<typeof summary>;
  contextBytes: ReturnType<typeof summary>;
  late: number;
  /** ordinary call lines the brain handed over all the same */
  handOffs: number;
  routing: { right: number; of: number; wrong: Array<{ text: string; expected: LineLabel; got: LineLabel }> };
  lookups: Array<{ text: string; route: LineLabel; handOff?: boolean; answer?: string }>;
}

export async function runCallBrainBench(input: { endpoint: CallBrainEndpoint; turns: number; effort: EffortLevel | undefined; withLookups?: boolean }): Promise<BenchResult> {
  const rows: Array<{ role: "user" | "bot"; kind: "text"; text: string }> = [];
  const turns: TurnTiming[] = [];
  // one turn first to wake the model, not counted
  await timeTurn(input.endpoint, [{ role: "user", kind: "text", text: "hello" }], input.effort);
  for (let index = 0; index < input.turns; index++) {
    const line = CALL_LINES[index % CALL_LINES.length]!;
    rows.push({ role: "user", kind: "text", text: line });
    const timing = await timeTurn(input.endpoint, rows, input.effort);
    turns.push(timing);
    rows.push({ role: "bot", kind: "text", text: timing.answer || "Sorry, say that again?" });
  }
  const wrong = LABELLED_LINES.map(([text, expected]) => ({ text, expected, got: routeOf(text) })).filter((row) => row.got !== row.expected);
  const lookups: BenchResult["lookups"] = [];
  for (const text of LOOKUP_LINES) {
    const route = routeOf(text);
    const turn = input.withLookups && route === "brain"
      ? await timeTurn(input.endpoint, [...rows.slice(-6), { role: "user", kind: "text", text }], input.effort)
      : undefined;
    lookups.push({ text, route, ...(turn ? { handOff: turn.handOff } : {}), ...(turn?.answer ? { answer: turn.answer } : {}) });
  }
  const numbers = (pick: (turn: TurnTiming) => number | null) => turns.map(pick).filter((value): value is number => value !== null);
  return {
    model: input.endpoint.model,
    effort: input.effort ?? "omit",
    turns,
    firstWord: summary(numbers((turn) => turn.firstWordMs)),
    firstSentence: summary(numbers((turn) => turn.firstSentenceMs)),
    total: summary(numbers((turn) => turn.totalMs)),
    contextBytes: summary(numbers((turn) => turn.contextBytes)),
    late: turns.filter((turn) => turn.late).length,
    handOffs: turns.filter((turn) => turn.handOff).length,
    routing: { right: LABELLED_LINES.length - wrong.length, of: LABELLED_LINES.length, wrong },
    lookups,
  };
}

async function main(): Promise<void> {
  const real = process.env.BENCH_CHAT_API?.trim();
  const fake = real ? null : await startFakeLocalChat({ firstPieceMs: 120, pieceMs: 15 });
  const endpoint: CallBrainEndpoint = {
    baseUrl: real || fake!.url,
    key: process.env.BENCH_CHAT_KEY ?? "",
    model: process.env.BENCH_CHAT_MODEL?.trim() || "nimbus-mini",
    via: "direct",
  };
  const asked = process.env.BENCH_EFFORT?.trim() || callBrainEffort(undefined);
  const effort = asked === "omit" ? undefined : asked as EffortLevel;
  try {
    const result = await runCallBrainBench({ endpoint, turns: Number(process.env.BENCH_TURNS) || 32, effort, withLookups: process.env.BENCH_SHOW === "1" });
    const ms = (value: number | null) => (value === null ? "?" : `${Math.round(value)} ms`);
    console.log(`call brain bench: ${real ? "model server" : "fake model server"}, effort ${result.effort}, ${result.turns.length} turns`);
    console.log(`  first word      median ${ms(result.firstWord.median)}, p90 ${ms(result.firstWord.p90)}, worst ${ms(result.firstWord.worst)}`);
    console.log(`  first sentence  median ${ms(result.firstSentence.median)}, p90 ${ms(result.firstSentence.p90)}, worst ${ms(result.firstSentence.worst)}`);
    console.log(`  whole answer    median ${ms(result.total.median)}, p90 ${ms(result.total.p90)}, worst ${ms(result.total.worst)}`);
    console.log(`  context         median ${result.contextBytes.median} B, worst ${result.contextBytes.worst} B`);
    console.log(`  late (no first word in ${CALL_BRAIN_FIRST_WORD_MS} ms, the usual model takes the line): ${result.late} of ${result.turns.length}`);
    console.log(`  handed to the usual model for a lookup (ordinary lines): ${result.handOffs} of ${result.turns.length}`);
    console.log(`  routing: ${result.routing.right} of ${result.routing.of} lines go where they belong`);
    for (const row of result.routing.wrong) console.log(`    expected ${row.expected}, got ${row.got}: ${row.text}`);
    for (const row of result.lookups) console.log(`  lookup -> ${row.route}${row.handOff === undefined ? "" : row.handOff ? ", handed over" : ", NOT handed over"}: ${row.text}${row.answer ? `\n      ${row.answer}` : ""}`);
    if (process.env.BENCH_SHOW === "1") for (const turn of result.turns) console.log(`  ${ms(turn.firstWordMs)} | ${turn.answer ?? turn.error ?? ""}`);
    if (process.env.BENCH_OUT) writeFileSync(process.env.BENCH_OUT, JSON.stringify(result, null, 2));
  } finally {
    await fake?.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
