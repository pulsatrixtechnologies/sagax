// The line a person's AI client is answered with when its change takes the
// saved secrets from a routine that had them (server/routines/routine-origin.ts).
import { describe, expect, it, vi } from "vitest";

import { routineWithoutSecretsLine } from "../routines/routine-origin.ts";
import { createPatchRoutineAs } from "./patchRoutineAs.ts";

const auth = { kind: "session", session: { principalId: "pr_ada" } } as never;

/** The leaf over a routine whose write by `through` takes the secrets, as the manager records it. */
function patch(through: string | undefined, options: { withheldBefore?: boolean; language?: string } = {}) {
  let withheld = options.withheldBefore === true;
  const update = vi.fn((_id: string, _body: unknown, _request: unknown, meta: { outside?: unknown }) => { withheld ||= Boolean(meta.outside); return { id: "r1" }; });
  const run = createPatchRoutineAs(() => ({
    routineActor: () => ({ actorPrincipalId: "pr_ada", ...(through ? { through } : {}) }), viewerFor: () => null, visibleTo: () => null, channelFilterViewerId: () => null,
    routineResultsRefusalFor: () => null, hiddenRoutineTarget: () => null, routineNeedsRun: () => false, routineBotId: () => "b1", routineRunAsChoice: () => ({}),
    effectiveRunAs: () => "pr_ada", cloudOwnerSession: () => false, actorKey: () => "a", cloudOwnerPerson: () => false, routineConversationOf: () => undefined,
    withRoutineWriter: (_writer: string, work: () => unknown) => work(), auditRoutineRunAs: () => {}, routineOnWire: (routine: unknown) => routine, languageOfPerson: () => options.language ?? "en",
    routines: { listRoutines: () => [], listedRoutine: () => ({ id: "r1", botId: "b1" }), update, originOf: () => ({ ...(withheld ? { withheld: { through: "client" } } : {}) }) },
  }));
  const answer = run(auth, {}, "r1", { name: "New" }) as { status: number; body: { notice?: string } };
  return { answer, meta: update.mock.calls[0]![3] };
}

describe("a routine a person's AI client changes", () => {
  it("answers the line once, in the person's language", () => {
    for (const [language, line] of [["en", routineWithoutSecretsLine("en", true)], ["fr-CA", routineWithoutSecretsLine("fr", true)]] as const) {
      const { answer, meta } = patch("client", { language });
      expect(meta).toMatchObject({ through: "client", outside: { through: "client" } });
      expect(answer).toEqual({ status: 200, body: { routine: { id: "r1" }, notice: line } });
    }
    expect(patch("client", { withheldBefore: true }).answer.body).not.toHaveProperty("notice");
  });

  it("the person's own change in the app, the console's or a copy's says nothing", () => {
    for (const through of [undefined, "console", "copy"]) {
      const { answer, meta } = patch(through);
      expect(meta).not.toHaveProperty("outside");
      expect(answer.body, String(through)).not.toHaveProperty("notice");
    }
  });
});
