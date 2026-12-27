// Whose routine a bot writes, changes and starts, on a server several people
// share (routine-asker.ts, routine-turn-submit.ts, server/people/turn-person.ts).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { workingFor } from "../messages/work-source.ts";
import { confirmationResult } from "../drivers/agents-tools/shared.ts";
import { KEEPS_SECRETS_LINE, KEEPS_SECRETS_LINE_FR } from "./routine-card-text.ts";
import type { DirectApply } from "../direct-apply.ts";
import { resolveTurnSpeaker, type TurnSpeaker } from "../engines/engine-access.ts";
import { createTurnPerson } from "../people/turn-person.ts";
import { createRoutineAsker, ROUTINE_NOBODY, ROUTINE_NOT_YOURS, ROUTINE_RUN_NOT_YOURS } from "./routine-asker.ts";
import { RoutineRequestService } from "./routine-requests.ts";
import { createRoutineTurnRule, createRoutineTurnSubmit } from "./routine-turn-submit.ts";
import { RoutineManager } from "./routines.ts";

const [OWNER, MEMBER, RUNNER, PEER] = ["pr_owner", "pr_member", "pr_runner", "pr_peer"];
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** The owner's bot "shared", spoken to in "own" (the owner's conversation),
 * "theirs" (a member's) and "room" (a group). `runner` holds `run` on it. */
function server(options: { language?: string; organization?: boolean; grant?: DirectApply | null; botOwner?: string } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "sagax-routine-asker-"));
  dirs.push(dir);
  const organization = () => options.organization ?? true;
  const bots = [{ id: "shared", ownerUserId: OWNER }, { id: "peerBot", ownerUserId: PEER }];
  const speakers = new Map<string, TurnSpeaker>();
  const cards = new Map<string, any[]>();
  const probed: Array<string | undefined> = [];
  const routines = new RoutineManager({
    file: join(dir, "routines.json"), now: () => Date.parse("2026-12-01T09:00:00Z"),
    botState: () => "busy", goalState: () => "busy", createTask: () => null, startTurn: async () => {},
  });
  let seq = 0;
  const mayRunNow = (person: string | undefined, routine: { runAs?: string }) => person === OWNER || Boolean(person && person === (routine.runAs ?? OWNER));
  const service = new RoutineRequestService({
    store: {
      messagesFor: (id: string) => cards.get(id) ?? [],
      appendMessage: (id: string, message: any) => { const stored = { id: `c${++seq}`, card: message.card }; cards.set(id, [...(cards.get(id) ?? []), stored]); return stored; },
      patchMessage: (id: string, messageId: string, patch: any) => { const found = (cards.get(id) ?? []).find((row) => row.id === messageId); if (found) Object.assign(found, patch); return found ?? null; },
    } as never,
    routines, now: () => Date.parse("2026-12-01T09:00:00Z"), timeZone: () => "UTC",
    autoApply: () => options.grant === undefined ? "full-access" : options.grant,
    language: () => options.language ?? "en", recordsCreator: organization, botOwner: () => OWNER,
    normalizeWatch: async (routine, watch) => { probed.push(routine.runAs); return watch; },
    asker: createRoutineAsker({ organization, mayRunNow, mayRunRoutinesOf: (person) => person === OWNER || person === RUNNER }),
  });
  const deps = {
    organization, bot: (id: string) => bots.find((bot) => bot.id === id),
    turnPerson: createTurnPerson({
      effectiveBotOwner: (bot) => String(bot.ownerUserId ?? ""), bot: (id) => bots.find((bot) => bot.id === id),
      botByThread: (id) => id === "room" ? null : bots[0], taskByThread: (_bot, id) => ({ ownerPrincipalId: id === "theirs" ? MEMBER : undefined }),
      turnSpeaker: (id) => speakers.get(id),
    }),
  };
  const turn = createRoutineTurnSubmit(service, deps);
  const submit = (threadId: string, speaker: TurnSpeaker | undefined, proposal: Record<string, unknown>) => {
    if (speaker) speakers.set(threadId, speaker); else speakers.delete(threadId);
    return turn({ botId: "shared", threadId, proposal });
  };
  const create = (name = "Brief", more: Record<string, unknown> = {}) => ({ action: "create", routine: { name, instructions: `${name}: do it.`, schedule: { type: "weekly", time: "09:00", weekdays: ["monday"] }, ...more } });
  /** A routine that is `person`'s, written in the editor. */
  const routineOf = (person: string | undefined, name = "Brief") => routines.create({ name, prompt: `${name}: do it.`, botId: "shared", schedule: { type: "daily", time: "09:00", weekdays: [1] } }, undefined, person ? { actorPrincipalId: person } : undefined).id;
  return { service, routines, cards, probed, submit, create, routineOf, rule: createRoutineTurnRule(service, deps), runAs: (id: string | undefined) => routines.getRoutine(id!)?.runAs };
}
const person = (principalId?: string): TurnSpeaker => ({ origin: "person", ...(principalId === undefined ? {} : { principalId }) });

describe("a routine a bot writes runs as the person its turn works for", () => {
  it.each<[string, string, TurnSpeaker | undefined, string | undefined]>([
    ["the member in their own conversation", "theirs", person(MEMBER), MEMBER],
    ["the member in a group", "room", person(MEMBER), MEMBER],
    ["the owner in the same group", "room", person(OWNER), OWNER],
    ["another bot's hop, for the person it speaks for", "own", { origin: "peer", fromBotId: "peerBot", principalId: MEMBER }, MEMBER],
    ["another bot's hop with nobody named: that bot's person", "room", { origin: "peer", fromBotId: "peerBot" }, PEER],
    ["a routine of the member's at work", "own", { origin: "owner-routine", principalId: MEMBER }, MEMBER],
    ["the bot's own automation, in its owner's conversation", "own", resolveTurnSpeaker({ automationSource: "webhook" }), OWNER],
    ["the bot's own automation, in the member's conversation", "theirs", resolveTurnSpeaker({ automationSource: "webhook" }), MEMBER],
    ["the bot's own automation in a group", "room", { origin: "owner-routine" }, OWNER],
    ["a conversation with no speaker recorded", "theirs", undefined, MEMBER],
    ["the operator in the owner's conversation", "own", { origin: "operator" }, OWNER],
  ])("%s", async (_what, threadId, speaker, expected) => {
    const s = server();
    const done = await s.submit(threadId, speaker, s.create());
    expect(done.state).toBe("applied");
    expect(s.runAs(done.result!.resultId)).toBe(expected);
  });

  it.each<[string, string, TurnSpeaker]>([
    ["a person nobody knows", "own", person()],
    ["a hop for a person nobody knows", "own", { origin: "peer", fromBotId: "peerBot", principalId: "" }],
    ["a group's automation with no person", "room", { origin: "operator" }],
  ])("%s: nothing applies on its own, and the card is its answerer's", async (_what, threadId, speaker) => {
    const s = server();
    const asked = await s.submit(threadId, speaker, s.create());
    expect(asked.state).toBe("pending");
    expect(s.routines.listRoutines()).toEqual([]);
    // no kept rule answers it either
    expect(s.rule({ botId: "shared", threadId, requestId: asked.requestId, behavior: "allow" })).toEqual({ claimed: false, state: "not_found" });
    expect(s.service.resolve({ botId: "shared", threadId, requestId: asked.requestId, behavior: "allow", through: "bot" })).toMatchObject({ state: "invalid", error: ROUTINE_NOBODY });
    const answered = s.service.resolve({ botId: "shared", threadId, requestId: asked.requestId, behavior: "allow", actorPrincipalId: MEMBER,
      reviewedSha256: s.cards.get(threadId)![0].card.routineRequest.shown });
    expect(answered).toMatchObject({ state: "applied" });
    expect(s.routines.listRoutines()).toEqual([expect.objectContaining({ runAs: MEMBER })]);
  });

  it.each([
    ["en", "This routine was created without the bot’s saved logins and keys.", KEEPS_SECRETS_LINE],
    ["fr", "Cette routine a été créée sans les identifiants et les clés enregistrés du bot.", KEEPS_SECRETS_LINE_FR],
  ])("reports what a saved approval created from a text in %s (#10770)", async (language, limitation, promise) => {
    for (const mode of ["rule", "owner", "solo"]) {
      const s = server({ grant: null, organization: mode !== "solo", language });
      const asked = await workingFor("unproven:text", () => s.submit("own", person(OWNER), s.create()));
      const row = s.cards.get("own")![0];
      if (mode !== "solo") expect(row.card.subtitle).toContain(promise);
      const args = { botId: "shared", threadId: "own", requestId: asked.requestId, behavior: "allow" };
      const result = mode === "owner"
        ? s.service.resolve({ ...args, actorPrincipalId: OWNER, reviewedSha256: row.card.routineRequest.shown })
        : s.rule(args);
      expect(result).toMatchObject({ state: "applied" });
      expect(row.card.answered).toBe("allow");
      const [made] = s.routines.listRoutines();
      expect(s.routines.originOf(made!.id, { owner: OWNER, timeZone: "UTC" })?.approved).toBe(mode === "owner");
      const tool = confirmationResult({ ...asked, state: "applied", appliedBy: "rule", result }, "Brief");
      if (mode === "rule") {
        expect(row.card.subtitle).not.toContain(promise);
        expect(row.card.subtitle.split(limitation)).toHaveLength(2);
        expect(row.card.wholeText).toBe(row.card.subtitle.length);
        expect(result).toMatchObject({ notice: limitation });
        expect(tool.text).toContain(limitation);
      } else {
        expect(row.card.subtitle).toBe(asked.detail);
        expect(tool.text).not.toContain(limitation);
      }
    }
  });

  it("does not announce a saved answer on a closed receipt", async () => {
    const s = server();
    const asked = await workingFor("unproven:text", () => s.submit("own", person(OWNER), s.create()));
    expect(s.cards.get("own")![0].card.dismissed).toBe(true);
    expect(asked.result).toMatchObject({ state: "applied" });
    expect(asked.result).not.toHaveProperty("notice");
  });

  it.each(["typed", "unknown source", "pause"])("keeps the card and gives no creation notice for %s", async (kind) => {
    const s = server({ grant: null });
    const source = kind === "typed" ? undefined : kind === "pause" ? "unproven:text" : "unproven";
    const proposal = kind === "pause"
      ? { action: "pause", routineId: workingFor(source, () => s.routineOf(OWNER)) }
      : s.create();
    const asked = await workingFor(source, () => s.submit("own", person(OWNER), proposal));
    const result = s.rule({ botId: "shared", threadId: "own", requestId: asked.requestId, behavior: "allow" });
    expect(result).toMatchObject({ state: "applied" });
    expect(result).not.toHaveProperty("notice");
    expect(s.cards.get("own")![0].card.subtitle).toBe(asked.detail);
  });

  it("a card a kept rule answers is the turn's person's too, and names no creator", async () => {
    const s = server({ grant: null });
    const asked = await s.submit("room", person(MEMBER), s.create());
    expect(asked.state).toBe("pending");
    expect(s.rule({ botId: "shared", threadId: "room", requestId: asked.requestId, behavior: "allow" })).toMatchObject({ state: "applied" });
    const [made] = s.routines.listRoutines();
    expect(made!.runAs).toBe(MEMBER);
    expect(made).not.toHaveProperty("createdBy");
  });

  it("reads a watch's tool as that person, never as the owner for want of one", async () => {
    const watch = { kind: "watch", source: { type: "tool", tool: "nimbus__list", args: {} } };
    const s = server();
    await s.submit("room", person(MEMBER), s.create("Watch", { watch }));
    expect(s.probed).toEqual([MEMBER]);
    await expect(s.submit("room", { origin: "operator" }, s.create("Watch two", { watch }))).rejects.toThrow(ROUTINE_NOBODY);
    expect(s.probed).toEqual([MEMBER]);
  });

  it("a server of one person names nobody, as before", async () => {
    const s = server({ organization: false });
    for (const [threadId, speaker] of [["own", person()], ["room", { origin: "operator" }]] as Array<[string, TurnSpeaker]>) {
      const done = await s.submit(threadId, speaker, s.create(threadId));
      expect(done.state).toBe("applied");
      expect(s.runAs(done.result!.resultId)).toBeUndefined();
    }
  });
});

describe("someone else's routine", () => {
  const CHANGES: Array<[string, Record<string, unknown>]> = [
    ["update", { changes: { instructions: "Other words." } }], ["update", { changes: { name: "Renamed" } }], ["pause", {}], ["resume", {}], ["delete", {}], ["run_now", {}],
  ];

  it.each(CHANGES)("is refused to a member who only uses the bot: %s", async (action, more) => {
    const s = server();
    for (const owned of [OWNER, undefined]) {
      const id = s.routineOf(owned, `For ${owned}`);
      const before = s.routines.getRoutine(id);
      await expect(s.submit("theirs", person(MEMBER), { action, routineId: id, ...more })).rejects.toMatchObject({ status: 403, message: action === "run_now" ? ROUTINE_RUN_NOT_YOURS : ROUTINE_NOT_YOURS });
      expect(s.routines.getRoutine(id)).toEqual(before);
      expect(s.routines.listRuns()).toEqual([]);
    }
    expect(s.cards.size, "no card for a change they can't make").toBe(0);
  });

  it("can be changed by one allowed to run the bot's routines: rewritten, it runs as them; they start only their own", async () => {
    const s = server();
    const id = s.routineOf(OWNER);
    expect((await s.submit("room", person(RUNNER), { action: "update", routineId: id, changes: { name: "Renamed" } })).state).toBe("applied");
    expect(s.runAs(id), "its words are the owner's still").toBe(OWNER);
    await expect(s.submit("room", person(RUNNER), { action: "run_now", routineId: id })).rejects.toThrow(ROUTINE_RUN_NOT_YOURS);
    expect((await s.submit("room", person(RUNNER), { action: "update", routineId: id, changes: { instructions: "Other words." } })).state).toBe("applied");
    expect(s.runAs(id)).toBe(RUNNER);
    expect((await s.submit("room", person(RUNNER), { action: "run_now", routineId: id })).state).toBe("applied");
    expect(s.routines.listRuns()).toEqual([expect.objectContaining({ runAs: RUNNER })]);
  });

  it("is judged again for whoever answers its card, which stays open for someone who may", async () => {
    const s = server({ grant: null });
    const id = s.routineOf(OWNER);
    const asked = await s.submit("room", person(OWNER), { action: "update", routineId: id, changes: { instructions: "Other words." } });
    const answer = (actorPrincipalId: string) => s.service.resolve({ botId: "shared", threadId: "room", requestId: asked.requestId, behavior: "allow", actorPrincipalId });
    expect(answer(MEMBER)).toMatchObject({ state: "invalid", status: 403, error: ROUTINE_NOT_YOURS });
    expect(s.cards.get("room")![0].card.answered).toBeUndefined();
    expect(answer(OWNER)).toMatchObject({ state: "invalid", error: expect.stringContaining("whole request") });
  });

  it("stays the owner's to change, start and delete, and a member's own stays theirs", async () => {
    const s = server();
    for (const [who, threadId] of [[OWNER, "own"], [MEMBER, "theirs"]] as const) {
      const id = (await s.submit(threadId, person(who), s.create(who))).result!.resultId;
      for (const [action, more] of CHANGES.filter(([action]) => action !== "delete")) {
        expect((await s.submit(threadId, person(who), { action, routineId: id, ...more })).state, `${who} ${action}`).toBe("applied");
        expect(s.runAs(id)).toBe(who);
      }
      expect((await s.submit(threadId, person(who), { action: "delete", routineId: id })).state).toBe("applied");
    }
  });
});

describe("an Undo", () => {
  const undo = (s: ReturnType<typeof server>, requestId: string, actorPrincipalId: string | undefined) => s.service.undo({ botId: "shared", threadId: "room", requestId, actorPrincipalId });

  it("gives the routine back to the person it ran as, one with nobody recorded to the bot's owner", async () => {
    const s = server();
    for (const [ranAs, back] of [[MEMBER, MEMBER], [undefined, OWNER]] as const) {
      const id = s.routineOf(ranAs, `Of ${ranAs}`);
      const rewritten = await s.submit("room", person(RUNNER), { action: "update", routineId: id, changes: { instructions: "Other words." } });
      expect(s.runAs(id)).toBe(RUNNER);
      expect(undo(s, rewritten.requestId, OWNER)).toMatchObject({ state: "undone" });
      expect(s.runAs(id)).toBe(back);
      const gone = await s.submit("room", person(OWNER), { action: "delete", routineId: id });
      const restored = undo(s, gone.requestId, OWNER) as { restoredId?: string };
      expect(s.runAs(restored.restoredId)).toBe(back);
    }
  });

  it("of a card that kept no person is the one's who takes it back", async () => {
    const s = server();
    const gone = await s.submit("room", person(OWNER), { action: "delete", routineId: s.routineOf(MEMBER) });
    delete s.cards.get("room")![0].card.routineRequest.undo.before.runAs;
    const restored = undo(s, gone.requestId, RUNNER) as { restoredId?: string };
    expect(s.runAs(restored.restoredId)).toBe(RUNNER);
  });

  it("is refused to a member who may not touch the routine", async () => {
    const s = server();
    const id = s.routineOf(OWNER);
    const paused = await s.submit("room", person(OWNER), { action: "pause", routineId: id });
    expect(undo(s, paused.requestId, MEMBER)).toMatchObject({ state: "invalid", status: 403 });
    expect(s.routines.getRoutine(id)!.enabled).toBe(false);
  });
});
