// #6173, family "a duration computed from three timestamps": how long a team
// of experts thought. heavyThoughtMs reads startedAt, thoughtEndedAt (when the
// rounds ended and the leader started), updatedAt (the last time the server
// patched the row) and now, and heavyIsRunning reads phase and whether the
// chat's turn still works. These properties check the rules the past fixes
// protect on generated timestamps (0 to 2e12, any order between them) and on
// every phase of the type: the duration is never negative, a finished run's
// duration does not move with now or with running, and heavyIsRunning is false
// whenever the turn is not busy and true only while a live phase runs.
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { heavyIsRunning, heavyThoughtMs, type HeavyPhase, type HeavyTeamLine } from "./heavy-team.ts";

// Every phase of the type, in the order the file declares it. The live ones
// (planning, agents, leader) are the ones heavyIsRunning answers true for
// while busy; done and stopped are the two that ended.
const PHASES: readonly HeavyPhase[] = ["planning", "agents", "leader", "done", "stopped"];
const LIVE_PHASES: readonly HeavyPhase[] = ["planning", "agents", "leader"];
const DEAD_PHASES: readonly HeavyPhase[] = ["done", "stopped"];

// A timestamp of a run, 0 to 2e12: any order between them, startedAt before
// updatedAt before thoughtEndedAt or not, is a real generated case (a clock
// that moves back, a row patched by a second writer).
const stamp = fc.integer({ min: 0, max: 2_000_000_000_000 });
const phase = fc.constantFrom(...PHASES);

/** A generated case's four timestamps, in no fixed order relative to each
 * other, and thoughtEndedAt set or not. */
const caseStamps = () => fc.record({
  now: stamp,
  updatedAt: stamp,
  startedAt: stamp,
  thoughtEndedAt: fc.option(stamp, { nil: undefined }),
});

/** A row that carries only the fields the two functions read, cast through
 * the full type the way a neighbouring test builds one partial object. */
function lineOf(over: { phase: HeavyPhase; startedAt: number; thoughtEndedAt?: number; updatedAt: number }): HeavyTeamLine {
  return { agents: [], rounds: [], maxRounds: 0, leader: { engineLabel: "", modelLabel: "", steps: [] }, ...over } as HeavyTeamLine;
}

const describeCase = (c: { now: number; updatedAt: number; startedAt: number; thoughtEndedAt?: number }, running: boolean) =>
  JSON.stringify({ ...c, running });

describe("heavyThoughtMs on generated timestamps", () => {
  it("is never negative, even when now or updatedAt falls before startedAt", () => {
    fc.assert(fc.property(caseStamps(), phase, fc.boolean(), (c, p, running) => {
      const line = lineOf({ phase: p, startedAt: c.startedAt, thoughtEndedAt: c.thoughtEndedAt, updatedAt: c.updatedAt });
      const value = heavyThoughtMs(line, c.now, running);
      expect(value, describeCase(c, running)).toBeGreaterThanOrEqual(0);
    }), { numRuns: 500 });
  });

  it("when thoughtEndedAt is set, the duration is max(0, thoughtEndedAt - startedAt), independent of now and running", () => {
    fc.assert(fc.property(caseStamps(), phase, (c, p) => {
      fc.pre(c.thoughtEndedAt !== undefined);
      const line = lineOf({ phase: p, startedAt: c.startedAt, thoughtEndedAt: c.thoughtEndedAt, updatedAt: c.updatedAt });
      const expected = Math.max(0, c.thoughtEndedAt - c.startedAt);
      expect(heavyThoughtMs(line, c.now, true), describeCase(c, true)).toBe(expected);
      expect(heavyThoughtMs(line, c.now, false), describeCase(c, false)).toBe(expected);
      // A different now and a different running flag must not move it.
      const nowAlt = c.now + 60_000;
      const alt = { ...c, now: nowAlt };
      expect(heavyThoughtMs(line, nowAlt, true), describeCase(alt, true)).toBe(expected);
      expect(heavyThoughtMs(line, nowAlt, false), describeCase(alt, false)).toBe(expected);
    }), { numRuns: 500 });
  });

  it("when thoughtEndedAt is unset and running is false, the duration is max(0, updatedAt - startedAt), independent of now", () => {
    fc.assert(fc.property(caseStamps(), phase, (c, p) => {
      fc.pre(c.thoughtEndedAt === undefined);
      const line = lineOf({ phase: p, startedAt: c.startedAt, updatedAt: c.updatedAt });
      const expected = Math.max(0, c.updatedAt - c.startedAt);
      // running is false: now is not read at all.
      expect(heavyThoughtMs(line, c.now, false), describeCase(c, false)).toBe(expected);
      const nowAlt = c.now + 60_000;
      const alt = { ...c, now: nowAlt };
      expect(heavyThoughtMs(line, nowAlt, false), describeCase(alt, false)).toBe(expected);
      const nowPast = Math.max(0, c.now - 60_000);
      const past = { ...c, now: nowPast };
      expect(heavyThoughtMs(line, nowPast, false), describeCase(past, false)).toBe(expected);
    }), { numRuns: 500 });
  });

  it("when thoughtEndedAt is unset and running is true, the duration is max(0, now - startedAt) and never falls as now grows", () => {
    fc.assert(fc.property(caseStamps(), phase, fc.nat({ max: 1_000_000 }), (c, p, growth) => {
      fc.pre(c.thoughtEndedAt === undefined);
      const line = lineOf({ phase: p, startedAt: c.startedAt, updatedAt: c.updatedAt });
      const now = c.now;
      const later = now + growth;
      expect(heavyThoughtMs(line, now, true), JSON.stringify({ now, startedAt: c.startedAt })).toBe(Math.max(0, now - c.startedAt));
      expect(heavyThoughtMs(line, later, true), JSON.stringify({ later, startedAt: c.startedAt })).toBe(Math.max(0, later - c.startedAt));
      // Monotonicity: a later now never gives a smaller duration.
      expect(heavyThoughtMs(line, later, true)).toBeGreaterThanOrEqual(heavyThoughtMs(line, now, true));
    }), { numRuns: 500 });
  });
});

describe("heavyIsRunning on generated phases", () => {
  it("is false whenever busy is false, whatever the phase", () => {
    fc.assert(fc.property(phase, caseStamps(), (p, c) => {
      const line = lineOf({ phase: p, startedAt: c.startedAt, thoughtEndedAt: c.thoughtEndedAt, updatedAt: c.updatedAt });
      expect(heavyIsRunning(line, false), JSON.stringify({ phase: p, now: c.now })).toBe(false);
    }), { numRuns: 500 });
  });

  it("with busy true, is true exactly for the phases planning, agents and leader", () => {
    fc.assert(fc.property(phase, caseStamps(), (p, c) => {
      const line = lineOf({ phase: p, startedAt: c.startedAt, thoughtEndedAt: c.thoughtEndedAt, updatedAt: c.updatedAt });
      const expected = LIVE_PHASES.includes(p);
      expect(heavyIsRunning(line, true), JSON.stringify({ phase: p, now: c.now })).toBe(expected);
      expect(DEAD_PHASES.includes(p), JSON.stringify({ phase: p })).toBe(!expected);
    }), { numRuns: 500 });
  });
});