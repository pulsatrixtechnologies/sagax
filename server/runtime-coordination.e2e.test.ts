// Teammate coordination on the job runtime (docs/runtime-contract.md), end
// to end: the real server, the scripted fake Claude
// (server/testing/room-handoff-agent.ts) as every engine. Clive is the Chief
// (Leadership, managing Engineering); Mira is the teammate. Graded on
// runtime state (DATA_DIR/runtime.db read with node:sqlite), the stored
// chats and what each fake turn was told, never on model judgment. Each
// scenario runs on its own isolated server.
import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

import { launchVerificationServer, runControlOmb, verificationServerArgs, verificationServerEnvironment } from "../scripts/control-omb.ts";
import { ENVELOPE_MARK } from "./runtime/envelope.ts";
import { waitForExit } from "./testing/cleanup.ts";
import { hostTimeout } from "./testing/host-timeout.ts";
import { splitLaunchNote } from "./testing/launch-note.ts";
import { ownTurnText } from "./testing/room-handoff-agent.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
/** Every resume of a requester opens with this. */
const SETTLED = "Your downstream room requests have settled.";
/** The report envelope's opening (composeReport). */
const REPORT_FROM_MIRA = "[Sagax report from @Mira";
const REPORT_FROM_THEO = "[Sagax report from @Theo";
/** A resume a teammate's question made due opens with this (composeResume). */
const QUESTION_RESUME = "A teammate you are waiting on stopped on a question for";
/** The question envelope's opening (composeQuestion). */
const QUESTION_FROM_MIRA = "[Sagax question from @Mira";
/** The first line of a turn a restart cut and ran again (restartNote). */
const RERUN_NOTE = "Sagax restarted while your previous turn here was running";
/** What a requester hears about teammates a restart cut. */
const TEAMMATES_CUT = "A restart cut these teammates' turns";

const jsonl = (path: string): any[] => existsSync(path)
  ? readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];

type Row = Record<string, any>;
interface RuntimeDb {
  assignments: Row[];
  events: Array<{ assignmentId: string; kind: string; detail?: string }>;
}

/** One read-only snapshot of DATA_DIR/runtime.db: every assignment record
 * (the json column, as the runtime stores it) and every event. */
function readRuntimeDb(dataDir: string): RuntimeDb {
  const path = join(dataDir, "runtime.db");
  if (!existsSync(path)) return { assignments: [], events: [] };
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const assignments = (db.prepare("SELECT json FROM assignments ORDER BY created_at, id").all() as Array<{ json: string }>)
      .map((row) => JSON.parse(row.json) as Row);
    const events = (db.prepare("SELECT assignment_id, kind, detail FROM assignment_events ORDER BY id").all() as Array<{ assignment_id: string; kind: string; detail: string | null }>)
      .map((row) => ({ assignmentId: row.assignment_id, kind: row.kind, ...(row.detail == null ? {} : { detail: row.detail }) }));
    return { assignments, events };
  } finally {
    db.close();
  }
}

/** Every text a chat row carries: its label, its output, its words. */
const chipText = (message: any): string => [message.tool?.name, message.tool?.output, message.text].filter(Boolean).join("\n");

async function scenario(test: (f: any) => Promise<void>) {
  // The runtime path, through launchVerificationServer's passthrough; the
  // same env restarts the fixture server on the same data.
  const parentEnv: NodeJS.ProcessEnv = { ...process.env };
  const session = await launchVerificationServer(parentEnv, undefined, undefined, undefined, undefined, { scripted: true });
  const url = session.info.url;
  const dataDir = session.info.dataDir;
  let server: ChildProcess = session.child;
  let restarted = false;
  try {
    const api = async (method: string, path: string, body?: unknown) => {
      const response = await fetch(`${url}${path}`, { method, headers: { "content-type": "application/json", origin: url },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20_000) });
      const raw = await response.text();
      let parsed: any = raw;
      try { parsed = JSON.parse(raw); } catch { /* text */ }
      return { status: response.status, body: parsed };
    };
    const cli = (...args: string[]) => runControlOmb([...args, "--url", url]) as Promise<any>;
    const bot = async (name: string, section: string) => (await cli("new-bot", "--name", name, "--section", section)).bot;
    const clive = await bot("Clive", "Leadership");
    const mira = await bot("Mira", "Engineering");
    expect((await api("PATCH", `/api/bots/${clive.id}`, { chiefOfStaff: true, managedSections: ["Engineering"], acknowledgePeerScope: true })).status).toBe(200);
    const planPath = join(dataDir, "room-plan.json");
    const plan: Record<string, { script: unknown[] }> = { [clive.id]: { script: [] }, [mira.id]: { script: [] } };
    const script = (botId: string, ...entries: unknown[]) => {
      (plan[botId] ??= { script: [] }).script.push(...entries);
      writeFileSync(planPath, JSON.stringify(plan));
    };
    writeFileSync(planPath, JSON.stringify(plan));

    /** The person's own line, from the app, into a bot's conversation. */
    const say = async (botId: string, threadId: string, text: string) => {
      const sent = await api("POST", `/api/bots/${botId}/messages`, { text, threadId });
      expect(sent.status, JSON.stringify(sent.body)).toBeLessThan(300);
      return sent.body;
    };
    const db = () => readRuntimeDb(dataDir);
    // The Chief's own roots: every person's turn is a root now, a teammate's
    // standing turn (S4's hold) included.
    const roots = () => db().assignments.filter((row) => !row.parentId && row.assignee?.botId === clive.id);
    const children = () => db().assignments.filter((row) => row.parentId);
    const eventsOf = (id: string) => db().events.filter((event) => event.assignmentId === id);
    /** Every scripted turn a fake Claude bot ran, in order. */
    const turns = (botId?: string): any[] => jsonl(`${planPath}.evidence.jsonl`).filter((turn) => !botId || turn.botId === botId);
    const turn = (key: string) => turns().find((candidate) => candidate.planKey === key);
    /** What a turn itself was asked, after any replayed history. */
    const own = (record: any): string => ownTurnText(record?.prompt);
    /** The same, after the harness's own time line that opens every turn:
     * what the coordinator composed, from its first line. */
    const body = (record: any): string => {
      const stripped = splitLaunchNote({ message: { content: own(record) } }).prompt.message.content as string;
      return stripped.replace(/^\s*Current time when this message was sent:[^\n]*\n+/, "");
    };
    /** Everything the turn's process could read: its instructions and its prompt. */
    const told = (record: any): string => `${record?.system ?? ""}\n${JSON.stringify(record?.prompt ?? "")}`;
    const messages = async (threadId: string): Promise<any[]> => (await api("GET", `/api/threads/${threadId}/messages?limit=300`)).body.messages ?? [];
    const chips = async (threadId: string, text: string) => (await messages(threadId)).filter((message) => chipText(message).includes(text));
    const said = async (threadId: string, text: string) => (await messages(threadId))
      .filter((message) => message.role === "bot" && message.kind === "text" && String(message.text).includes(text)).length;
    /** The Chief's one final reply landed; a root that ends any other way
     * fails this at once, with its outcome, instead of after the poll. */
    const final = async (threadId: string, text: string, timeout = 30_000) => {
      const ended = () => roots().find((row) => row.status === "failed" || row.status === "cancelled");
      await expect.poll(async () => (await said(threadId, text)) === 1 || ended() !== undefined, { timeout }).toBe(true);
      const root = ended();
      expect(await said(threadId, text), root ? `root ${root.status} (${root.outcome}): ${root.result}` : "").toBe(1);
    };
    const gate = (name: string) => join(dataDir, `${name}.gate`);
    const open = (name: string) => writeFileSync(gate(name), "open");
    const ready = (name: string) => join(dataDir, `${name}.ready`);
    const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    /** Stop this server as a quit or update would (SIGTERM) and start it
     * again on the same data and port. */
    const restart = async (signal: NodeJS.Signals, beforeStart?: () => void) => {
      await waitForExit(server, { signal });
      beforeStart?.();
      const env = verificationServerEnvironment(parentEnv, dataDir, Number(new URL(url).port));
      const log = openSync(session.info.logPath, "a", 0o600);
      server = spawn(process.execPath, verificationServerArgs(env), { cwd: ROOT, env, stdio: ["ignore", log, log] });
      restarted = true;
      closeSync(log);
      await expect.poll(async () => {
        try { return (await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1_000) })).ok; } catch { return false; }
      }, { timeout: 30_000 }).toBe(true);
    };
    try {
      await test({ api, bot, clive, mira, dataDir, logPath: session.info.logPath, script, say, db, roots, children, eventsOf, turns, turn, own, body, told, messages, chips, said, final,
        gate, open, ready, settle, restart });
    } catch (error) {
      // What the fakes were told and what the chats hold, for a failure
      // that only says a poll never matched.
      const names: Record<string, string> = { [clive.id]: "Clive", [mira.id]: "Mira" };
      const summary = {
        turns: turns().map((record) => ({ bot: names[record.botId] ?? record.botId, planKey: record.planKey, unplanned: record.unplanned,
          resumed: record.resumed, threadId: record.threadId, own: own(record).slice(0, 700) })),
        assignments: db().assignments.map(({ id, parentId, status, outcome, outcomeDetail, executions, restarts, restart, result, question, answer, reportedAt }) =>
          ({ id, parentId, status, outcome, outcomeDetail, executions, restarts, restart, result, question, answer, reported: reportedAt !== undefined })),
        events: db().events,
        chief: (await messages(clive.activeTaskId).catch(() => [])).map((message) => ({ role: message.role, kind: message.kind, text: message.text, tool: message.tool?.name })),
      };
      console.error(`runtime coordination fixture state:\n${JSON.stringify(summary, null, 1)}`);
      throw error;
    }
    // No bot ever ran a turn its script did not plan: no duplicate
    // dispatch, no resume nobody expected.
    expect(turns().filter((record) => record.unplanned).map((record) => own(record).slice(0, 300))).toEqual([]);
  } finally {
    if (restarted) await waitForExit(server, { signal: "SIGTERM" });
    await session.close();
  }
}

// S1. The person asks Clive for a small job; Clive hands it to Mira; Mira's
// turn opens with the harness-written assignment envelope; her reply comes
// back as one report in one resume of Clive, and the record says so.
it("S1 assigns a teammate under the envelope and resumes the Chief once with the report", () => scenario(async (f) => {
  const request = "S1-JOB: have Mira export the invoices to CSV and own the result.";
  const brief = "S1-BRIEF: export the invoices to CSV and report the row count.";
  f.script(f.clive.id,
    { key: "C0", match: ["S1-JOB"], steps: [{ arguments: { bot_ids: [f.mira.id], message: brief } }], reply: "C0: Mira is on it." },
    { key: "C1", match: [SETTLED, REPORT_FROM_MIRA], reply: "S1-FINAL: Mira exported the invoices." });
  f.script(f.mira.id, { key: "M1", match: ["S1-BRIEF"], reply: "S1-RESULT: exported 42 rows to invoices.csv." });
  const job = f.clive.activeTaskId;
  await f.say(f.clive.id, job, request);

  // Mira's turn opened with the envelope: the mark, who asked, the brief.
  await expect.poll(() => f.turns(f.mira.id).map((record: any) => record.planKey), { timeout: 30_000 }).toEqual(["M1"]);
  const assignment = f.own(f.turn("M1"));
  expect(assignment).toContain(ENVELOPE_MARK);
  expect(assignment).toContain("Clive");
  expect(assignment).toContain(brief);
  // The person's chat shows the result chip once, and Clive gives one final answer.
  await expect.poll(async () => (await f.messages(job)).filter((message: any) => message.tool?.name === "Mira replied").length, { timeout: 30_000 }).toBe(1);
  await f.final(job, "S1-FINAL", 45_000);
  await expect.poll(() => f.roots()[0]?.status, { timeout: 15_000 }).toBe("completed");
  expect(f.turns(f.mira.id).map((record: any) => record.planKey)).toEqual(["M1"]);
  // Clive ran exactly twice: the assignment, then one resume with the report.
  expect(f.turns(f.clive.id).map((record: any) => [record.planKey, record.resumed])).toEqual([["C0", false], ["C1", true]]);
  const resume = f.told(f.turn("C1"));
  expect(resume).toContain(SETTLED);
  expect(resume).toContain(REPORT_FROM_MIRA);
  expect(resume).toContain("S1-RESULT: exported 42 rows");
  // The person's chat shows the result chip once.
  expect((await f.messages(job)).filter((message: any) => message.tool?.name === "Mira replied")).toHaveLength(1);
  // The record: one root, one child, both completed, both with events.
  expect(existsSync(join(f.dataDir, "runtime.db"))).toBe(true);
  const { assignments } = f.db();
  expect(assignments).toHaveLength(2);
  const root = f.roots()[0];
  const child = f.children()[0];
  expect(root).toMatchObject({ status: "completed", outcome: "done", depth: 0, assignee: { botId: f.clive.id } });
  expect(child).toMatchObject({ status: "completed", outcome: "done", depth: 1, parentId: root.id, rootId: root.id,
    assignee: { botId: f.mira.id }, requester: { botId: f.clive.id, threadId: job }, brief, result: "S1-RESULT: exported 42 rows to invoices.csv." });
  expect(child.reportedAt).toEqual(expect.any(Number));
  expect(f.eventsOf(root.id).map((event: any) => event.kind)).toEqual(expect.arrayContaining(["enqueued", "settled"]));
  expect(f.eventsOf(child.id).map((event: any) => event.kind)).toEqual(expect.arrayContaining(["enqueued", "started", "settled", "reported"]));
}), hostTimeout(60_000));

// S2. Mira ends on a question. The person sees it where the work was asked
// for, Mira's record parks on it, and the answer typed into her work thread
// is carried into her next turn as a harness-written quote, never as an
// ordinary turn of its own. Her finished reply then resumes Clive once.
it("S2 parks a teammate on NEEDS INPUT, passes her question to the Chief once, carries the person's answer into her next turn, and resumes the Chief with the result", () => scenario(async (f) => {
  const brief = "S2-BRIEF: tag the release in the repository and report the tag.";
  f.script(f.clive.id,
    { key: "C0", match: ["S2-JOB"], steps: [{ arguments: { bot_ids: [f.mira.id], message: brief } }], reply: "C0: Mira is tagging it." },
    { key: "C-ASKED", match: [QUESTION_RESUME, QUESTION_FROM_MIRA, "which repository?"], reply: "C-ASKED: Mira needs the repository." },
    { key: "C1", match: [SETTLED, REPORT_FROM_MIRA], reply: "S2-FINAL: the release is tagged." });
  f.script(f.mira.id,
    { key: "M2", match: ["S2-BRIEF", "The person answered"], reply: "S2-RESULT: tagged v1.2.0 in the main repository." },
    { key: "M1", match: ["S2-BRIEF"], reply: "I can tag it once I know where.\nNEEDS INPUT: which repository?" });
  const job = f.clive.activeTaskId;
  await f.say(f.clive.id, job, "S2-JOB: have Mira tag the release and own the result.");

  // Mira's record parks; the person's chat says what she needs.
  await expect.poll(() => f.children()[0]?.status, { timeout: 30_000 }).toBe("needs_input");
  const parked = f.children()[0];
  expect(parked).toMatchObject({ status: "needs_input", question: expect.stringContaining("which repository?") });
  expect(parked.outcome).toBeUndefined();
  const work = parked.assignee.destination.threadId as string;
  expect(work).not.toBe(f.mira.activeTaskId);
  await expect.poll(async () => (await f.chips(job, "needs your input")).length, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  expect((await f.chips(job, "needs your input")).some((message: any) => chipText(message).includes("which repository?"))).toBe(true);
  // D-20261210-019: Clive and Mira are the same person's bots, and the card
  // is the one a hand-over between two people's bots posts: answered in
  // place, it names Mira's waiting work.
  const card = (await f.chips(job, "needs your input")).find((message: any) => chipText(message).includes("which repository?"));
  expect(card.inputRequest).toMatchObject({ botId: f.mira.id, threadId: work, question: expect.stringContaining("which repository?") });
  // Clive is resumed once with her question, says what it needs, and waits again.
  await expect.poll(async () => await f.said(job, "C-ASKED: Mira needs the repository.") === 1 && f.roots()[0]?.status === "waiting", { timeout: 30_000 }).toBe(true);
  const chiefTurns = () => (f.turns(f.clive.id) as Array<{ planKey?: string; resumed?: boolean }>).map((record) => [record.planKey, record.resumed]);
  expect(chiefTurns()).toEqual([["C0", false], ["C-ASKED", false]]);
  expect((await f.messages(job)).filter((message: any) => message.tool?.name === "Resumed with a question from Mira, reviewing")).toHaveLength(1);
  // Its wake sends the person to that card, never to Mira's conversation.
  expect(f.own(f.turn("C-ASKED"))).toContain("as a card where you asked for that work");
  expect(f.own(f.turn("C-ASKED"))).not.toContain("teammate's conversation");

  // The person answers on the card (InputRequestCard): their line goes into
  // the thread it names, Mira's work thread. The answer rides her next
  // assignment turn.
  await f.say(card.inputRequest.botId, card.inputRequest.threadId, "the main one");
  await expect.poll(() => f.turns(f.mira.id).map((record: any) => record.planKey), { timeout: 30_000 }).toEqual(["M1", "M2"]);
  expect(f.turns(f.mira.id).map((record: any) => record.threadId)).toEqual([work, work]);
  const answered = f.own(f.turn("M2"));
  expect(answered).toContain(ENVELOPE_MARK);
  expect(answered).toContain('The person answered: "the main one"');
  await f.final(job, "S2-FINAL", 45_000);
  await expect.poll(() => f.roots()[0]?.status, { timeout: 15_000 }).toBe("completed");
  // No ordinary turn ran on her thread for the person's words: two turns, both assignment turns.
  expect(f.turns(f.mira.id).map((record: any) => record.planKey)).toEqual(["M1", "M2"]);
  // Clive resumed once more, with the report and not the question again; the record settled.
  expect(chiefTurns()).toEqual([["C0", false], ["C-ASKED", false], ["C1", true]]);
  expect(f.told(f.turn("C1"))).not.toContain(QUESTION_FROM_MIRA);
  expect(f.told(f.turn("C1"))).toContain(REPORT_FROM_MIRA);
  expect(f.told(f.turn("C1"))).toContain("S2-RESULT: tagged v1.2.0");
  // The answer travelled in that turn and is cleared with it; the events keep the record.
  expect(f.children()[0]).toMatchObject({ status: "completed", outcome: "done", executions: 2 });
  expect(f.children()[0].answer).toBeUndefined();
  expect(f.children()[0].question).toBeUndefined();
  expect(f.eventsOf(parked.id).map((event: any) => event.kind)).toEqual(expect.arrayContaining(["parked", "answered", "settled", "reported"]));
  expect((await f.messages(job)).filter((message: any) => message.tool?.name === "Mira replied")).toHaveLength(1);
  // the card reads answered
  expect((await f.chips(job, "needs your input")).find((message: any) => message.id === card.id)?.inputRequest).toMatchObject({ answered: true });
}), hostTimeout(60_000));

// S2c. Clive hands work to Mira and Theo. Mira stops on a question, so
// Clive is resumed with it; while that question turn still runs, Theo
// finishes, the person answers Mira and she finishes too. Nothing Clive's
// question turn read says so, so Clive is resumed once more with both
// results, each exactly once, instead of the tree ending on the question turn.
it("S2c resumes the Chief once more with the results that settled during its question turn", () => scenario(async (f) => {
  const theo = await f.bot("Theo", "Engineering");
  const brief = "S2C-BRIEF: tag the release and run the smoke tests, then report.";
  f.script(f.clive.id,
    { key: "C0", match: ["S2C-JOB"], steps: [{ arguments: { bot_ids: [f.mira.id, theo.id], message: brief } }], reply: "C0: Mira and Theo are on it." },
    { key: "C-ASKED", match: [QUESTION_RESUME, QUESTION_FROM_MIRA, "which repository?"], readyFile: f.ready("asked"), gateFile: f.gate("asked"),
      reply: "C-ASKED: Mira needs the repository." },
    { key: "C1", match: [SETTLED, REPORT_FROM_MIRA, REPORT_FROM_THEO], reply: "S2C-FINAL: tagged and tested." });
  f.script(f.mira.id,
    { key: "M2", match: ["S2C-BRIEF", "The person answered"], reply: "S2C-MIRA: tagged v1.2.0 in the main repository." },
    { key: "M1", match: ["S2C-BRIEF"], reply: "I can tag it once I know where.\nNEEDS INPUT: which repository?" });
  f.script(theo.id,
    { key: "T1", match: ["S2C-BRIEF"], readyFile: f.ready("theo"), gateFile: f.gate("theo"), reply: "S2C-THEO: the smoke tests pass." });
  const job = f.clive.activeTaskId;
  await f.say(f.clive.id, job, "S2C-JOB: have Mira tag the release and Theo run the smoke tests, and own the result.");

  // Mira parks; Clive's question turn starts and is held open.
  await expect.poll(() => existsSync(f.ready("asked")), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => existsSync(f.ready("theo")), { timeout: 30_000 }).toBe(true);
  const child = (botId: string) => f.children().find((row: any) => row.assignee.botId === botId);
  expect(child(f.mira.id)).toMatchObject({ status: "needs_input" });
  expect(f.roots()[0].status).toBe("running");

  // While it runs: Theo finishes, the person answers Mira, and she finishes.
  f.open("theo");
  await expect.poll(() => child(theo.id)?.status === "completed" && child(theo.id)?.reportedAt !== undefined, { timeout: 30_000 }).toBe(true);
  const work = child(f.mira.id).assignee.destination.threadId as string;
  await f.say(f.mira.id, work, "the main one");
  await expect.poll(() => child(f.mira.id)?.status === "completed" && child(f.mira.id)?.reportedAt !== undefined, { timeout: 30_000 }).toBe(true);
  expect(f.roots()[0].status).toBe("running");

  // The question turn ends having read neither result: Clive is resumed once more with both.
  f.open("asked");
  await f.final(job, "S2C-FINAL", 45_000);
  await expect.poll(() => f.roots()[0]?.status, { timeout: 15_000 }).toBe("completed");
  const chiefTurns = (f.turns(f.clive.id) as Array<{ planKey?: string; resumed?: boolean }>).map((record) => [record.planKey, record.resumed]);
  expect(chiefTurns).toEqual([["C0", false], ["C-ASKED", false], ["C1", true]]);
  expect(f.told(f.turn("C1"))).toContain("S2C-THEO: the smoke tests pass.");
  expect(f.told(f.turn("C1"))).toContain("S2C-MIRA: tagged v1.2.0");
  expect(f.told(f.turn("C1"))).not.toContain(QUESTION_FROM_MIRA);
  // Each result reached Clive in exactly one turn.
  const carrying = (text: string) => (f.turns(f.clive.id) as any[]).filter((record) => f.own(record).includes(text)).map((record) => record.planKey);
  expect(carrying("S2C-THEO: the smoke tests pass.")).toEqual(["C1"]);
  expect(carrying("S2C-MIRA: tagged v1.2.0")).toEqual(["C1"]);
  expect(f.eventsOf(f.roots()[0].id).filter((event: any) => event.kind === "resume_due").map((event: any) => event.detail))
    .toEqual(["resume: a teammate asks", "resume"]);
}), hostTimeout(90_000));

// S2e (#9796). The request states the date, so Clive answers Mira's question
// about it itself: her work goes on, the card reads as answered. Her question
// that asks for permission is refused to him and stays the person's.
it("S2e lets the Chief answer what the request settled, never a permission", () => scenario(async (f) => {
  const brief = "S2E-BRIEF: write the release notes and publish them.";
  f.script(f.clive.id,
    { key: "C0", match: ["S2E-JOB"], steps: [{ arguments: { bot_ids: [f.mira.id], message: brief, thread: "new" } }], reply: "C0: Mira is writing them." },
    { key: "C-ANSWER", match: [QUESTION_RESUME, QUESTION_FROM_MIRA, "which date?"], steps: [{ arguments: { bot_ids: [f.mira.id], message: "ANSWER: March 3" } }], reply: "C-ANSWER: told Mira the date." },
    { key: "C-PERM", match: [QUESTION_RESUME, QUESTION_FROM_MIRA, "may I publish"], steps: [{ arguments: { bot_ids: [f.mira.id], message: "ANSWER: yes" }, expectError: true }], reply: "C-PERM: that one is yours." });
  f.script(f.mira.id,
    { key: "M2", match: ["S2E-BRIEF", "answered from"], reply: "Dated.\nNEEDS INPUT: may I publish them?" },
    { key: "M1", match: ["S2E-BRIEF"], reply: "Drafted.\nNEEDS INPUT: which date?" });
  const job = f.clive.activeTaskId;
  await f.say(f.clive.id, job, "S2E-JOB: have Mira publish the release notes dated March 3.");

  await expect.poll(async () => await f.said(job, "C-PERM"), { timeout: 45_000 }).toBe(1);
  // The work has a thread of its own and the answer names none: it still reaches the question, and opens no other.
  expect(f.children()).toHaveLength(1);
  expect(((await f.api("GET", "/api/bots?messages=0")).body.bots as any[]).find((bot) => bot.id === f.mira.id).tasks
    .filter((task: any) => task.openedBy).map((task: any) => [task.title, task.openedBy.kind])).toHaveLength(1);
  expect(f.children()[0]).toMatchObject({ status: "needs_input", question: expect.stringContaining("may I publish") });
  expect(f.told(f.turn("M2"))).toContain('That is not');
  const cards = (await f.messages(job)).filter((message: any) => message.inputRequest);
  expect(cards.map((message: any) => [message.inputRequest.question, message.inputRequest.answered === true])).toEqual([
    ["which date?", true], ["may I publish them?", false]]);
}), hostTimeout(90_000));

// S2b. A question parked across a restart is shown once: the restart parks
// it again (contract section 5) but posts no second card and marks nothing
// unread the person already read. While it waits, list_threads and
// close_thread say the thread waits on the person, not that it is queued or
// running.
it("S2b resumes the Chief once with a parked question, keeps one question card across a restart and names the parked thread as waiting on the person", () => scenario(async (f) => {
  const brief = "S2B-BRIEF: tag the release in the repository and report the tag.";
  f.script(f.clive.id,
    { key: "C0", match: ["S2B-JOB"], steps: [{ arguments: { bot_ids: [f.mira.id], message: brief } }], reply: "C0: Mira is tagging it." },
    { key: "C-ASKED", match: [QUESTION_RESUME, QUESTION_FROM_MIRA, "which repository?"], reply: "C-ASKED: Mira needs the repository." });
  f.script(f.mira.id, { key: "M1", match: ["S2B-BRIEF"], reply: "I can tag it once I know where.\nNEEDS INPUT: which repository?" });
  const job = f.clive.activeTaskId;
  await f.say(f.clive.id, job, "S2B-JOB: have Mira tag the release and own the result.");
  await expect.poll(() => f.children()[0]?.status, { timeout: 30_000 }).toBe("needs_input");
  const parked = f.children()[0];
  const work = parked.assignee.destination.threadId as string;
  await expect.poll(async () => (await f.chips(job, "needs your input")).length, { timeout: 15_000 }).toBe(1);
  await expect.poll(async () => await f.said(job, "C-ASKED: Mira needs the repository.") === 1 && f.roots()[0]?.status === "waiting", { timeout: 30_000 }).toBe(true);

  // The person reads both conversations, then the app restarts.
  const unread = async (botId: string, threadId: string) => ((await f.api("GET", "/api/bots?messages=0")).body.bots as any[])
    .find((bot) => bot.id === botId)?.tasks.find((task: any) => task.threadId === threadId)?.unread === true;
  expect((await f.api("POST", `/api/bots/${f.clive.id}/read`, { threadId: job })).status).toBe(200);
  expect((await f.api("POST", `/api/bots/${f.mira.id}/read`, { threadId: work })).status).toBe(200);
  await f.restart("SIGTERM");
  await expect.poll(() => f.eventsOf(parked.id).some((event: any) => event.kind === "restart_reconciled"), { timeout: 15_000 }).toBe(true);
  await f.settle(500);
  expect(f.children()[0]).toMatchObject({ status: "needs_input", question: expect.stringContaining("which repository?") });
  // The restart parked the question again without passing it to Clive a second time.
  expect((f.turns(f.clive.id) as Array<{ planKey?: string }>).filter((record) => record.planKey === "C-ASKED")).toHaveLength(1);
  const resumes = (f.eventsOf(f.roots()[0].id) as Array<{ kind: string; detail?: string }>).filter((event) => event.kind === "resume_due");
  expect(resumes.map((event) => event.detail)).toEqual(["resume: a teammate asks"]);
  expect(await f.chips(job, "needs your input")).toHaveLength(1);
  expect(await unread(f.clive.id, job)).toBe(false);
  expect(await unread(f.mira.id, work)).toBe(false);

  // Clive, asked in a conversation of its own, reads the parked thread's state.
  const check = (await f.api("POST", `/api/bots/${f.clive.id}/tasks`, { title: "Check on Mira" })).body.task.threadId as string;
  f.script(f.clive.id, { key: "C1", match: ["S2B-CHECK"], reply: "C1: checked.", steps: [
    { tool: "list_threads", arguments: {} },
    { tool: "close_thread", arguments: { thread_id: work }, expectError: true },
  ] });
  await f.say(f.clive.id, check, "S2B-CHECK: how is Mira's tagging going?");
  await expect.poll(() => f.turn("C1")?.evidence?.length ?? 0, { timeout: 30_000 }).toBeGreaterThanOrEqual(4);
  const [listed, refused] = f.turn("C1").evidence.slice(-2).map((entry: any) => entry.response.result.content[0].text as string);
  expect(listed).toMatch(new RegExp(`\\(on @Mira, waiting on the person\\) \\[thread id: ${work}\\]`));
  expect(refused).toContain("waiting on the person's answer");
}), hostTimeout(90_000));

// S2d. A restart re-parks an open question while the server module still
// loads: a store write early in boot (a legacy "· Results" thread marked by
// markRoutineResultsThreads) emits a bot frame whose wireBot opens the
// coordinator, and the restored card's message frame reaches the achievement
// observers. They read autoTurnsByThread, declared further down: a
// ReferenceError under strip-types, "change listener threw ... reading 'get'"
// in the packaged bundle (0.8.29 on ACME).
it("S2d re-parks a question during an early boot store write without a listener throwing", () => scenario(async (f) => {
  f.script(f.clive.id,
    { key: "C0", match: ["S2D-JOB"], steps: [{ arguments: { bot_ids: [f.mira.id], message: "S2D-BRIEF: tag the release." } }], reply: "C0: Mira is on it." },
    { key: "C-ASKED", match: [QUESTION_RESUME, QUESTION_FROM_MIRA, "which repository?"], reply: "C-ASKED: Mira needs the repository." });
  f.script(f.mira.id, { key: "M1", match: ["S2D-BRIEF"], reply: "I can tag it once I know where.\nNEEDS INPUT: which repository?" });
  const job = f.clive.activeTaskId;
  await f.say(f.clive.id, job, "S2D-JOB: have Mira tag the release.");
  await expect.poll(() => f.children()[0]?.status, { timeout: 30_000 }).toBe("needs_input");
  const parked = f.children()[0];
  await expect.poll(async () => (await f.chips(job, "needs your input")).length, { timeout: 15_000 }).toBe(1);
  await expect.poll(async () => await f.said(job, "C-ASKED: Mira needs the repository.") === 1 && f.roots()[0]?.status === "waiting", { timeout: 30_000 }).toBe(true);

  // A results thread an older version named "<routine> · Results": the next
  // start marks it, a store write while the module still loads.
  const results = (await f.api("POST", `/api/bots/${f.mira.id}/tasks`, { title: "Nightly · Results" })).body.task;
  expect(results.title).toBe("Nightly · Results");
  const created = await f.api("POST", "/api/routines", { botId: f.mira.id, name: "Nightly", prompt: "Report once.", enabled: false, schedule: { type: "interval", everyMinutes: 60, anchorAt: Date.now() + 86_400_000 } });
  expect(created.status, JSON.stringify(created.body)).toBeLessThan(300);
  const routinesPath = join(f.dataDir, "routines.json");
  const before = readFileSync(f.logPath, "utf8").length;
  await f.restart("SIGTERM", () => {
    const file = JSON.parse(readFileSync(routinesPath, "utf8"));
    for (const routine of file.routines) if (routine.name === "Nightly") routine.resultsThreadId = results.threadId;
    writeFileSync(routinesPath, JSON.stringify(file));
    // The card the person saw reads in an older wording, so the restart
    // posts the question again: a message frame during the early write.
    const messagesDb = new DatabaseSync(join(f.dataDir, "messages.db"));
    try {
      const changed = messagesDb.prepare("UPDATE messages SET json = json_set(json, '$.tool.name', 'Mira asked: which repository? (older wording)') WHERE thread_id = ? AND json LIKE '%needs your input:%'").run(job);
      expect(changed.changes).toBe(1);
    } finally {
      messagesDb.close();
    }
  });
  await expect.poll(() => f.eventsOf(parked.id).some((event: any) => event.kind === "restart_reconciled"), { timeout: 15_000 }).toBe(true);
  await f.settle(500);
  // the early write happened, and the question is still parked once
  const marked = ((await f.api("GET", "/api/bots?messages=0")).body.bots as any[])
    .find((bot) => bot.id === f.mira.id)?.tasks.find((task: any) => task.threadId === results.threadId);
  expect(marked?.routineResults).toBe(true);
  expect(f.children()[0]).toMatchObject({ status: "needs_input" });
  expect(await f.chips(job, "needs your input")).toHaveLength(1);
  expect(await f.chips(job, "(older wording)")).toHaveLength(1);
  // Store catches subscriber exceptions: a healthy server alone proves nothing.
  expect(readFileSync(f.logPath, "utf8").slice(before)).not.toMatch(/ReferenceError|change listener threw/);
}), hostTimeout(90_000));

// S3. A quit or update (SIGTERM) cuts Mira's turn. After the restart she
// runs again exactly once, told to check what she already did; her record
// counts the restart; Clive is resumed once, told which teammate was cut.
it("S3 runs a cut teammate turn again once after a restart and resumes the Chief with the report", () => scenario(async (f) => {
  const brief = "S3-BRIEF: run the migration and report.";
  f.script(f.clive.id,
    { key: "C0", match: ["S3-JOB"], steps: [{ arguments: { bot_ids: [f.mira.id], message: brief } }], reply: "C0: Mira is migrating." },
    { key: "C1", match: [SETTLED, REPORT_FROM_MIRA], reply: "S3-FINAL: migrated after the restart." });
  // The rerun is the more specific entry and sits first, so the cut turn
  // (which may leave no evidence) can never swallow it.
  f.script(f.mira.id,
    { key: "M-RERUN", match: ["S3-BRIEF", RERUN_NOTE], reply: "S3-RESULT: migration applied once." },
    { key: "M-CUT", match: ["S3-BRIEF"], readyFile: f.ready("mira"), gateFile: f.gate("mira"), reply: "never" });
  const job = f.clive.activeTaskId;
  await f.say(f.clive.id, job, "S3-JOB: have Mira run the migration and own the result.");
  await expect.poll(() => existsSync(f.ready("mira")), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => f.children()[0]?.status, { timeout: 15_000 }).toBe("running");
  await expect.poll(() => f.roots()[0]?.status, { timeout: 15_000 }).toBe("waiting");
  const cut = f.children()[0];

  await f.restart("SIGTERM");
  f.open("mira");

  // Mira ran again exactly once, opening on the restart note.
  await expect.poll(() => f.turns(f.mira.id).map((record: any) => record.planKey), { timeout: 30_000 }).toEqual(["M-RERUN"]);
  const rerun = f.body(f.turn("M-RERUN")).trimStart();
  expect(rerun.startsWith(RERUN_NOTE), rerun.slice(0, 300)).toBe(true);
  expect(rerun.indexOf(RERUN_NOTE)).toBeLessThan(rerun.indexOf(ENVELOPE_MARK));
  await expect.poll(() => f.children()[0]?.status, { timeout: 30_000 }).toBe("completed");
  const child = f.children()[0];
  expect(child.id).toBe(cut.id);
  expect(child).toMatchObject({ status: "completed", outcome: "done", restarts: 1, executions: 2, result: "S3-RESULT: migration applied once." });
  expect(f.eventsOf(child.id).some((event: any) => event.kind === "restart_reconciled")).toBe(true);
  await f.final(job, "S3-FINAL", 45_000);
  await expect.poll(() => f.roots()[0]?.status, { timeout: 15_000 }).toBe("completed");
  await f.settle(500);
  expect(f.turns(f.mira.id).map((record: any) => record.planKey)).toEqual(["M-RERUN"]);
  // Clive resumed once, with the report, and heard what the restart did.
  expect(f.turns(f.clive.id).map((record: any) => [record.planKey, record.resumed])).toEqual([["C0", false], ["C1", true]]);
  const resume = f.told(f.turn("C1"));
  expect(resume).toContain(REPORT_FROM_MIRA);
  expect(resume).toContain("S3-RESULT: migration applied once.");
  const root = f.roots()[0];
  const rootHeard = resume.includes(TEAMMATES_CUT)
    || f.eventsOf(root.id).some((event: any) => event.kind === "restart_reconciled" && /teammates/.test(event.detail ?? ""));
  expect(rootHeard, `resume prompt: ${resume.slice(0, 400)}; root events: ${JSON.stringify(f.eventsOf(root.id))}`).toBe(true);
  expect(root).toMatchObject({ status: "completed", outcome: "done" });
  expect((await f.messages(job)).filter((message: any) => message.tool?.name === "Mira replied")).toHaveLength(1);
}), hostTimeout(90_000));

// S4. Mira's one slot is busy, so Clive's assignment to her queues. The
// person stops Clive's conversation: the queued work is cancelled as
// stopped, Clive's own record is cancelled, and nothing resumes him.
it("S4 cancels queued work and the Chief's record when the person stops the conversation, and resumes nothing", () => scenario(async (f) => {
  expect((await f.api("PATCH", "/api/config", { threads: { maxConcurrentPerBot: 1 } })).status).toBe(200);
  f.script(f.clive.id,
    { key: "C0", match: ["S4-JOB"], steps: [{ arguments: { bot_ids: [f.mira.id], message: "S4-BRIEF: audit the dependencies and report." } }], reply: "C0: Mira will audit." },
    { key: "C1", match: [SETTLED], reply: "S4-FINAL: never" });
  f.script(f.mira.id,
    { key: "M-HOLD", match: ["S4-HOLD"], readyFile: f.ready("hold"), gateFile: f.gate("hold"), reply: "S4-HELD: released." },
    { key: "M-AUDIT", match: ["S4-BRIEF"], reply: "S4-RESULT: never" });
  // Mira's standing conversation holds her one slot.
  await f.say(f.mira.id, f.mira.activeTaskId, "S4-HOLD: keep working on this until released.");
  await expect.poll(() => existsSync(f.ready("hold")), { timeout: 30_000 }).toBe(true);
  try {
    const job = f.clive.activeTaskId;
    await f.say(f.clive.id, job, "S4-JOB: have Mira audit the dependencies and own the result.");
    await expect.poll(() => f.children()[0]?.status, { timeout: 30_000 }).toBe("queued");
    await expect.poll(() => f.roots()[0]?.status, { timeout: 15_000 }).toBe("waiting");
    await f.settle(500);
    expect(f.children()[0]).toMatchObject({ status: "queued", executions: 0 });

    // The person stops Clive's conversation.
    expect((await f.api("POST", `/api/bots/${f.clive.id}/interrupt`, { threadId: job })).status).toBe(200);
    await expect.poll(() => f.children()[0]?.status, { timeout: 15_000 }).toBe("cancelled");
    expect(f.children()[0]).toMatchObject({ status: "cancelled", outcome: "stopped", executions: 0 });
    await expect.poll(() => f.roots()[0]?.status, { timeout: 15_000 }).toBe("cancelled");
    expect(f.roots()[0]).toMatchObject({ status: "cancelled", outcome: "stopped" });
    expect(f.eventsOf(f.children()[0].id).map((event: any) => event.kind)).toContain("cancelled");

    // Mira's slot frees; the cancelled work never runs and nothing resumes Clive.
    f.open("hold");
    await expect.poll(() => f.turns(f.mira.id).map((record: any) => record.planKey), { timeout: 30_000 }).toEqual(["M-HOLD"]);
    await f.settle(1_500);
    expect(f.turns(f.mira.id).map((record: any) => record.planKey)).toEqual(["M-HOLD"]);
    expect(f.turns(f.clive.id).map((record: any) => record.planKey)).toEqual(["C0"]);
    expect(await f.said(job, "S4-FINAL")).toBe(0);
    expect((await f.messages(job)).filter((message: any) => message.tool?.name === "Mira replied")).toHaveLength(0);
    expect(f.children()[0]).toMatchObject({ status: "cancelled", outcome: "stopped", executions: 0 });
    expect(f.roots()[0]).toMatchObject({ status: "cancelled", outcome: "stopped" });
  } finally {
    f.open("hold");
  }
}), hostTimeout(60_000));
