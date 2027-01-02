// Every place of the server that writes a line at the person's role says whose words it is (Message.provenance), as it
// writes it: server/messages/written-by.ts reads it back, and what those words may do depends on it. A new writer that
// does not say it fails here, files with @ts-nocheck included: spread what the send said (writtenBy, writtenOf,
// queuedLineMarks), the verdict of the turn that opens (botmailConfined.opening), what set the work off (handedOnBy), or
// name it (`provenance`). The same for what a turn makes that acts later (SAVED), and for what an event from outside
// starts: its words are never the person's. Listed in GUARD_TESTS (scripts/verify/release/guard-tests.mjs), so every PR runs it.
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const root = fileURLToPath(new URL("../..", import.meta.url));
const require = createRequire(import.meta.url);
const { parse } = require(require.resolve("@babel/parser", { paths: [dirname(require.resolve("@babel/core/package.json", { paths: [root] }))] }));

/** What gives a line its provenance when it is spread in it. */
const SAYS = /^(?:wrote|opening|(?:host\.)?botmailConfined\.opening\(|(?:writtenBy|writtenOf|queuedLineMarks|handedOnBy)\()/;
/** Rows that are no writer's: never stored, or given their provenance as the turn they open is admitted. */
const ALLOWED = {
  "server/store.ts": [1, "branchMessage: an edited line, whose turn writes the verdict on it as it opens (openingChanges)"],
  "server/turns/start-turn-prepare-admit.ts": [3, "a warm-up and a card's continuation: rows that are never stored"],
  "server/index-leaves/holdDirectMachineTurn.ts": [1, "a card's continuation: a row that is never stored"],
  "server/threads/title-after-reply.ts": [1, "a row made up to name a conversation, never stored"],
};

const bare = (node) => { while (node?.expression && /^(?:TS|Parenthesized)/.test(node.type)) node = node.expression; return node; };
const keyOf = (property) => property.key?.name ?? property.key?.value;

/** The objects written in `code` that `asks` keeps: `named`, their fields; `spreads`, what is spread in them. */
function objects(code, asks) {
  const found = [];
  const visit = (node) => {
    if (node.type === "ObjectExpression") {
      const named = new Map(node.properties.filter((one) => one.type === "ObjectProperty").map((one) => [keyOf(one), one]));
      const spreads = node.properties.filter((one) => one.type === "SpreadElement").map((one) => code.slice(one.argument.start, one.argument.end));
      if (asks(named, spreads)) found.push(node.loc.start.line);
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "loc" || key.endsWith("Comments")) continue;
      for (const child of Array.isArray(value) ? value : [value]) if (typeof child?.type === "string") visit(child);
    }
  };
  visit(parse(code, { sourceType: "module", plugins: ["typescript"] }).program);
  return found;
}

/** The lines at the person's role that `code` writes with nothing that says whose words they are. */
const undeclared = (code) => objects(code, (named, spreads) => named.has("role") && bare(named.get("role").value)?.value === "user" && named.has("kind")
  && !named.has("provenance") && !spreads.some((one) => SAYS.test(one)));

/** The runs that an event starts, which say neither the part of their words that is the person's (`own`; without it, none
 * is: routines.ts enqueueWebhook) nor, for what a turn asked for, where that came from. */
const events = (code, says) => objects(code, (named, spreads) => named.has("webhookId") && named.has("deliveryId") && named.has("prompt") && !says(named, spreads));

/** What a turn can make that acts once that turn is over. `keeps`: its record says where it comes from as it is made;
 * `gives`: what it starts takes it from there. A new one shows as one more start in
 * server/index-leaves/server-starts.guard.test.ts, or below; a record that says nothing of it is refused here. */
const SAVED = {
  "a routine": { keeps: ["server/routines/routine-origin.ts", "const madeFrom = workSource();"], gives: ["server/routines/routines.ts", "...startsFrom(routine.madeFrom)"] },
  "a routine written again": { keeps: ["server/routines/routine-origin.ts", "keptSource(from, routine.madeFrom)"], gives: ["server/routines/routines.ts", "...startsFrom(owned?.madeFrom)"] },
  "a routine asked for on a card": { keeps: ["server/routines/routine-requests.ts", "{ madeFrom: workSource() }"], gives: ["server/routines/routine-requests.ts", "card.subtitle.length <= (args.shown ?? Infinity) && this.cardAsShown(card, payload) ? undefined : payload.madeFrom"] },
  "a routine given back by Undo": { keeps: ["server/routines/routine-requests.ts", "madeFrom ? { madeFrom }"], gives: ["server/routines/routine-requests.ts", "workingFor(before.madeFrom"] },
  "an entry of the calendar": { keeps: ["server/calendar/calendar-calls.ts", "const madeFrom = workSource();"], gives: ["server/index-leaves/deliverCalendarCall.ts", "call.madeFrom ?? BOT_ACT_HANDED"] },
  "an entry of the calendar written again": { keeps: ["server/calendar/calendar-calls.ts", "keptSource(from, previous.madeFrom)"], gives: ["server/index-leaves/deliverCalendarCall.ts", "unprovenSource(call.madeFrom)"] },
  "a wait": { keeps: ["server/waits/waits.ts", "const madeFrom = workSource()"], gives: ["server/waits/wait-host.ts", "...startsFrom(wait.madeFrom)"] },
  "a webhook": { keeps: ["server/triggers/webhooks.ts", "{ madeFrom: workSource() }"], gives: ["server/triggers/webhooks.ts", "trigger.madeFrom)"] },
  "a subscription to a bot's events": { keeps: ["server/bot-events/bot-event-subscriptions.ts", "{ madeFrom: workSource() }"], gives: ["server/bot-events/bot-event-subscriptions.ts", "...startsFrom(sub.madeFrom)"] },
  "a line of the checklist": { keeps: ["server/heartbeat/heartbeat.ts", "writtenConfined"], gives: ["server/heartbeat/heartbeat.ts", "holdsConfined"] },
  "a line that waits for a bot": { keeps: ["server/turns/steer-queue.ts", "lineSource() ? { provenance:"], gives: ["server/turns/steer-queue.ts", "queuedLineMarks("] },
  "a line that waits for a room": { keeps: ["server/routes/groups-http-messages.ts", "...wrote"], gives: ["server/rooms/channel-queue.ts", "writtenOf("] },
  "a room message posted later": { keeps: ["server/index-leaves/scheduledRoomMessageRoutes.ts", "...writtenBy(body, req.headers)"], gives: ["server/scheduled-sends/scheduled-room-message-service.ts", "...writtenOf(payload)"] },
  "a goal of a room": { keeps: ["server/routes/groups-http-messages.ts", "threadId, ...wrote }"], gives: ["server/index-leaves/startGroupTurn.ts", "writtenOf(options)"] },
  "a parallel task": { keeps: ["server/index-leaves/startParallelTask.ts", "handedOnBy(confined)"], gives: ["server/index-leaves/botmailConfined.ts", "madeOfOutside(turn))"] },
  "work handed to a teammate": { keeps: ["server/index-leaves/botmailConfined.ts", "notOnlyTheirs(root)"], gives: ["server/index-leaves/botmailConfined.ts", "madeOfOutside(turn))"] },
};
/** What a bot writes in one run and reads again in a later one, whoever asked for the work: never the person's word, so out
 * of the part of a run's words that is (`own`). All of it goes through runPrompt; a new part shows below. */
const WRITTEN_BY_THE_BOT = {
  "its report of the run before": ["server/routines/routine-pass-commit.ts", "return own ? composeExecutionPrompt(prompt, run.attachments, null, run.retried, undefined, reads.goal(true), reads.problems(true))\n"],
  "its note on the goal": ["server/routines/routines.ts", "own ? { ...goal, progress: undefined } : goal"],
  "its problems": ["server/routines/routines.ts", "earlier.length && !ruleOnly"],
  "what it said it would do after a wait": ["server/waits/wait-host.ts", 'prompt, own: "", '],
};
/** All that a run is told, in the order of composeExecutionPrompt. */
const TOLD = ["prompt", "attachments", "carry", "retried", "watchNote", "goal", "previousProblems", "answers"];
/** Events that carry nothing of the person's: what they say of `own` is nothing. */
const NOTHING_OF_THEIRS = { "server/reach-me/host.ts": "a check of the person's own Teams messages, by this server" };
/** Whose own words started it, or the routine's record says it: no other source to give. */
const NO_SOURCE = ["server/mail/inbound-area.ts", "server/reach-me/host.ts"];

const files = readdirSync(join(root, "server"), { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith(".ts") && !/\.(?:test|d)\.ts$/.test(entry.name))
  .map((entry) => relative(root, join(entry.parentPath, entry.name)).replaceAll("\\", "/"))
  .filter((path) => !/\/(?:testing|fixtures|node_modules|routine-smoke)\//.test(path));
const read = (path) => readFileSync(join(root, path), "utf8");

it("every writer of a line at the person's role says whose words it is", { timeout: 60_000 }, () => {
  const writers = files.filter((path) => /\brole: ?["']user["']/.test(read(path)));
  expect(writers.length).toBeGreaterThan(20);
  const found = Object.fromEntries(writers.flatMap((path) => { const lines = undeclared(read(path)); return lines.length ? [[path, lines]] : []; }));
  for (const [path, lines] of Object.entries(found)) expect(lines.length, `${path}:${lines}`).toBe(ALLOWED[path]?.[0] ?? 0);
  expect(Object.keys(found).sort(), "this place is gone: take it out of ALLOWED").toEqual(Object.keys(ALLOWED).sort());
});

it("conversations that come from a file, whole, are taken in here only, with the provenance their lines have", () => {
  const callers = files.filter((path) => /\.importTranscript\(/.test(read(path)));
  expect(callers.sort()).toEqual(["server/backup/team-backup.ts", "server/bots/bot-zip.ts"]);
});

it("everything a turn can make that acts later keeps whose words it is, and gives it to what it starts", () => {
  for (const [what, { keeps, gives }] of Object.entries(SAVED)) for (const [path, code] of [keeps, gives]) expect(read(path), `${what}: ${path} no longer says ${code}`).toContain(code);
});

it("what a bot wrote in an earlier run and reads again is never the person's word", () => {
  for (const [what, [path, code]] of Object.entries(WRITTEN_BY_THE_BOT)) expect(read(path), `${what}: ${path} no longer says ${code}`).toContain(code);
  const told = /\nfunction composeExecutionPrompt\(([^)]*)\)/.exec(read("server/routines/routine-pass-commit.ts"))[1];
  expect([...told.matchAll(/^ {2}(\w+)\??:/gm)].map(([, name]) => name), "a new part of what a run reads: say in runPrompt whose words it is, then name it here").toEqual(TOLD);
});

it("a run that an event starts says which of its words are the person's, and where what asked for it came from", { timeout: 60_000 }, () => {
  const starters = files.filter((path) => /\bdeliveryId\b/.test(read(path)) && /\bwebhookId\b/.test(read(path)));
  const say = (says) => starters.filter((path) => events(read(path), says).length).sort();
  const known = starters.filter((path) => events(read(path), () => false).length);
  expect(known.sort(), "a new event that starts a run: read whose words it carries, then name it here").toEqual(["server/bot-events/bot-event-subscriptions.ts", "server/mail/inbound-area.ts", "server/reach-me/host.ts",
    "server/routines/routines.ts", "server/triggers/webhooks.ts", "server/waits/wait-host.ts"]);
  expect(say((named) => named.has("own"))).toEqual(Object.keys(NOTHING_OF_THEIRS));
  expect(say((_named, spreads) => spreads.some((one) => one.startsWith("startsFrom(")))).toEqual(NO_SOURCE);
});

/** Turns that go on with no line of their own. `outside`: from what other people said, so they say it (`provenance`). The
 * others go on with the turn before them, with the work of a bot of the person's, or with nobody's words at all. */
const CONTINUES = {
  outside: ["server/index-leaves/startMeetingSummary.ts", "server/mail/inbound-area.ts"],
  else: ["server/host/automation-wiring.ts", "server/index-leaves/agentReplyWakes.ts", "server/index-leaves/dispatchComputerResume.ts", "server/index-leaves/dispatchDelegationWake.ts",
    "server/index-leaves/dispatchSecretResume.ts", // a call that ended says it to this one (createWakeFromOutbound)
    "server/index-leaves/deliverMcpResult.ts", "server/index-leaves/dispatchTeamSetupResume.ts", "server/index-leaves/prewarmNamedTeammates.ts", "server/index-leaves/prewarmThread.ts",
    "server/index-leaves/resumeHeldSteersAfterCrash.ts", "server/index-leaves/resumeTurnsCutByRestart.ts", "server/index-leaves/runRootTurn.ts", "server/index-leaves/scheduleFinishUntilRound.ts",
    "server/index-leaves/scheduleSoloGoalRound.ts", "server/index-leaves/scheduleUnfinishedTurn.ts", "server/index-leaves/wakeFromCloudAgentCompletion.ts", "server/index.ts", "server/routes/bots-messages-edit.ts"],
};
it("a turn that goes on from what other people said, with no line of its own, says it", { timeout: 60_000 }, () => {
  const says = Object.fromEntries(files.filter((path) => /\bcardContinuation: true\b/.test(read(path))).map((path) => [path, objects(read(path), (named) => named.has("cardContinuation") && !named.has("provenance")).length === 0]));
  expect(Object.keys(says).sort(), "a new one: read whose words it goes on from, then name it here").toEqual([...CONTINUES.outside, ...CONTINUES.else].sort());
  expect(Object.keys(says).filter((path) => says[path]).sort()).toEqual(CONTINUES.outside);
  expect(read("server/index-leaves/dispatchSecretResume.ts")).toMatch(/label: "outbound"[^\n]*provenance: "unproven"/);
});

it.each([
  ['store.appendMessage(t, { role: "user", kind: "text", text });', 1],
  ['store.appendMessage(t, { role: "user" as const, kind: "text", text, ...marks });', 1],
  ['store.appendMessage(t, { role: "user", kind: "text", text, provenance: "person" });', 0],
  ['store.appendMessage(t, { role: "user", kind: "text", text, ...writtenOf(item) });', 0],
  ['store.appendMessage(t, { role: "bot", kind: "text", text });', 0],
])("reads %s", (code, count) => {
  expect(undeclared(code)).toHaveLength(count);
});
