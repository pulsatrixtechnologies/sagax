import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { runSkillBatch } from "./skill-batch-stage.ts";
import { redactSkillBatch, settleSkillBatch, skillBatchDigest, skillBatchPlan, skillBatchResults, skillBatchUsesOneCard } from "./skill-batch.ts";

const skill = (name: string) => `---\nname: ${name}\ndescription: Notes for ${name}.\n---\n\n# ${name}\n`;

describe("one approval card for several installs that already need one", () => {
  it("opens one card for several waiting installs and none for an install that does not need approval", () => {
    const cards: string[][] = [];
    const applied: string[] = [];
    const out = runSkillBatch({
      items: [
        { action: "create", skill_md: skill("field-note"), source: "conversation", skill_name: "field-note" },
        { action: "create", skill_md: skill("shore-log"), source: "conversation", skill_name: "shore-log" },
        { action: "create", skill_md: skill("direct-note"), source: "conversation", skill_name: "direct-note" },
      ],
      stage: (item) => ({ id: `st-${item.targetName}`, name: item.targetName }),
      needsCard: (staged) => staged.name !== "direct-note",
      applyNow: (staged) => {
        applied.push(staged.name);
        return { ok: true as const };
      },
      reject: () => {},
      cardFor: (pending) => {
        cards.push(pending.map((item) => item.name));
        return pending.length >= 2 ? "batch" : "single";
      },
    });
    expect(cards).toEqual([["field-note", "shore-log"]]);
    expect(applied).toEqual(["direct-note"]);
    expect(out.body.card).toBe("batch");
    expect(skillBatchResults(out.body.results).map((line) => `${line.name}:${line.outcome}`)).toEqual([
      "direct-note:installed",
      "field-note:waiting",
      "shore-log:waiting",
    ]);
    const plan = skillBatchPlan([
      { name: "direct-note", needsApproval: false },
      { name: "field-note", needsApproval: true },
      { name: "shore-log", needsApproval: true },
    ]);
    expect(skillBatchUsesOneCard(plan)).toBe(true);
    expect(plan.direct).toEqual(["direct-note"]);
  });

  it("does not add a card when nothing needs approval, and keeps a single card when only one does", () => {
    const cards: number[] = [];
    const direct = runSkillBatch({
      items: [{ action: "create", skill_md: skill("field-note"), source: "conversation" }],
      stage: () => ({ id: "st-1", name: "field-note" }),
      needsCard: () => false,
      applyNow: () => ({ ok: true }),
      reject: () => {},
      cardFor: () => { cards.push(1); return "single"; },
    });
    expect(direct.body.card).toBe("none");
    expect(cards).toEqual([]);
    expect(direct.body.results[0]?.outcome).toBe("installed");
    const one = runSkillBatch({
      items: [{ action: "create", skill_md: skill("field-note"), source: "conversation" }],
      stage: () => ({ id: "st-1", name: "field-note" }),
      needsCard: () => true,
      applyNow: () => ({ ok: true }),
      reject: () => {},
      cardFor: () => { cards.push(1); return "single"; },
    });
    expect(one.body.card).toBe("single");
    expect(skillBatchUsesOneCard(skillBatchPlan([{ name: "field-note", needsApproval: true }]))).toBe(false);
  });

  it("shows each result: deny refuses every item, a bad hash writes nothing, a later failure stays visible", () => {
    const preview = skill("field-note");
    const other = skill("shore-log");
    const items = [
      { stagedId: "a", name: "field-note", action: "create" as const, gist: "notes", sha256: createHash("sha256").update(preview).digest("hex"), preview },
      { stagedId: "b", name: "shore-log", action: "create" as const, gist: "notes", sha256: createHash("sha256").update(other).digest("hex"), preview: other },
    ];
    const digest = skillBatchDigest(items.map((item) => ({ name: item.name, sha256: item.sha256 })));
    const rejected: string[] = [];
    const denied = settleSkillBatch({
      behavior: "deny",
      items,
      apply: () => { throw new Error("applied"); },
      reject: (item) => { rejected.push(item.stagedId); },
    });
    expect(denied.ok).toBe(true);
    if (denied.ok) expect(denied.items.map((item) => item.outcome)).toEqual(["refused", "refused"]);
    expect(rejected).toEqual(["a", "b"]);
    const applied: string[] = [];
    const mismatch = settleSkillBatch({
      behavior: "allow",
      reviewedSha256: "0".repeat(64),
      items,
      apply: (item) => { applied.push(item.name); return { ok: true }; },
      reject: () => {},
    });
    expect(mismatch.ok).toBe(false);
    expect(applied).toEqual([]);
    const partial = settleSkillBatch({
      behavior: "allow",
      reviewedSha256: digest,
      items,
      apply: (item) => item.name === "shore-log" ? { ok: false, error: "disk full" } : { ok: true },
      reject: () => {},
    });
    expect(partial.ok).toBe(true);
    if (partial.ok) {
      expect(partial.items.map((item) => item.outcome)).toEqual(["installed", "failed"]);
      expect(partial.items[1]?.detail).toBe("disk full");
    }
  });
});

it("keeps the stored batch intact when one displayed preview changes", () => {
  const batch = ["alpha", "beta"].map(name => ({
    name, action: "create" as const, stagedId: name, gist: name, preview: name,
    sha256: createHash("sha256").update(name).digest("hex"),
  }));
  const request = { ...batch[0]!, batch, version: 1 as const, createdAt: 0, warnings: [],
    botId: "bot", threadId: "thread", requestId: "r", sha256: skillBatchDigest(batch) };
  const shown = redactSkillBatch(request, text => text === "beta" ? "hidden" : text);
  expect(shown.sha256).toBeUndefined();
  expect(shown.batch?.[1]?.sha256).toBeUndefined();
  expect(shown.batch?.[0]?.sha256).toBe(batch[0]!.sha256);
  expect(request.batch[1]?.preview).toBe("beta");
  expect(redactSkillBatch(request, text => text).sha256).toBe(request.sha256);
});
