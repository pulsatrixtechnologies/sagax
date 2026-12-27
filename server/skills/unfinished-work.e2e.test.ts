import { join } from "node:path";
import { expect, it } from "vitest";
import { startOrgServer } from "../testing/org-server-harness.ts";
import { recordSkillStep, startSkillRun } from "./skill-resume.ts";

it("opens a checkpoint without consuming it, continues at three and restarts at one", async () => {
  const user = { sub: "01J9WPADA00000000000000000", email: "ada@example.test", name: "Ada", preferred_username: "ada", role: "admin" as const };
  const server = await startOrgServer({ user, personal: true, startMs: 90000 });
  try {
    const { body } = await server.api("POST", "/api/bots", undefined, { name: "Nimbus" });
    const { id, threadId } = body.bot;
    const dir = join(server.home, ".sagax", "skill-state", id, "runs");
    const base = "/api/bots/" + id;
    const list = async () => (await server.api("GET", base + "/task-list?work=1")).body.work;
    for (const action of ["resume", "restart"]) {
      const run = startSkillRun(dir, "sort", { at: Date.now(), threadId });
      if ("error" in run) throw new Error(run.error);
      for (const step of [1, 2, 3]) recordSkillStep(dir, run.id, { at: Date.now(), step, status: step === 3 ? "failed" : "done" });
      const cards = await list();
      expect(cards).toMatchObject([{ id: run.id, steps: [{ step: 1 }, { step: 2 }, { step: 3 }] }]);
      const send = () => server.api("POST", base + "/messages", undefined, {
        threadId, text: "Continue sorting", work: { id: run.id, action, failedAt: cards[0].failedAt }, busyMode: "after",
      });
      const result = await send();
      expect(result.status).toBe(202);
      expect(await list()).toEqual([]);
      expect((await send()).status).toBe(409);
      expect(recordSkillStep(dir, run.id, { at: Date.now(), step: action === "resume" ? 3 : 1, status: "done" })).toHaveProperty("failedAt", null);
    }
  } finally {
    await server.close();
  }
}, 120_000);
