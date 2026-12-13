// One approval card for several skill installs that already need a card.
// An install that does not need a card stays cardless.
import { createHash } from "node:crypto";
import type { SkillBatchCardItem, SkillBatchOutcome, SkillRequestCardData } from "../../shared/skill-request.ts";

export interface SkillBatchPlanItem {
  name: string;
  needsApproval: boolean;
}

export function skillBatchPlan(items: readonly SkillBatchPlanItem[]): { direct: string[]; card: string[] } {
  return {
    direct: items.filter((item) => !item.needsApproval).map((item) => item.name),
    card: items.filter((item) => item.needsApproval).map((item) => item.name),
  };
}

/** One card only when at least two installs already need approval. */
export function skillBatchUsesOneCard(plan: { card: readonly string[] }): boolean {
  return plan.card.length >= 2;
}

export interface SkillBatchLine {
  name: string;
  outcome: SkillBatchOutcome;
  detail?: string;
}

export function skillBatchResults(lines: readonly SkillBatchLine[]): SkillBatchLine[] {
  return lines.map((line) => ({ name: line.name, outcome: line.outcome, ...(line.detail ? { detail: line.detail } : {}) }));
}

export function skillBatchDigest(items: readonly { name: string; sha256: string }[]): string {
  return createHash("sha256").update(items.map((item) => `${item.name}:${item.sha256}`).join("\n")).digest("hex");
}

/** Keep the review digest only when every displayed preview still matches. */
export function redactSkillBatch(
  original: SkillRequestCardData,
  redact: (text: string) => string,
): SkillRequestCardData {
  const sourceBatch = original.batch;
  if (!sourceBatch?.length) return original;
  const request = { ...original };
  request.gist = redact(request.gist);
  request.source = request.source === undefined ? undefined : redact(request.source);
  request.warnings = request.warnings.map((warning) => redact(warning));
  const nextBatch = sourceBatch.map((item) => {
    const originalPreview = item.preview;
    const preview = originalPreview === undefined ? undefined : redact(originalPreview);
    const previewSha256 = preview !== undefined && preview === originalPreview
      ? createHash("sha256").update(preview).digest("hex")
      : undefined;
    return {
      ...item,
      gist: redact(item.gist),
      source: item.source === undefined ? undefined : redact(item.source),
      preview,
      sha256: item.sha256 !== undefined && item.sha256 === previewSha256 ? item.sha256 : undefined,
      detail: item.detail === undefined ? undefined : redact(item.detail),
    };
  });
  request.batch = nextBatch;
  const hashed = nextBatch.flatMap((item) =>
    typeof item.sha256 === "string" ? [{ name: item.name, sha256: item.sha256 }] : []);
  const digest = hashed.length === nextBatch.length ? skillBatchDigest(hashed) : undefined;
  request.preview = nextBatch.map((item) => item.preview ?? "").join("\n\n");
  request.sha256 = request.sha256 !== undefined && request.sha256 === digest ? request.sha256 : undefined;
  return request;
}

/** Settle every item on one card. A bad review hash writes nothing.
 * A later failure is recorded and does not hide the installs that landed. */
export function settleSkillBatch(input: {
  behavior: "allow" | "deny";
  reviewedSha256?: string;
  items: readonly SkillBatchCardItem[];
  apply: (item: SkillBatchCardItem) => { ok: true } | { ok: false; error: string };
  reject: (item: SkillBatchCardItem) => void | { applied: true } | { rejected: true } | { error: string };
}): { ok: true; items: SkillBatchCardItem[] } | { ok: false; error: string; items: SkillBatchCardItem[] } {
  const items = input.items.map((item) => ({ ...item }));
  if (input.behavior !== "allow") {
    for (const item of items) {
      const cleanup = input.reject(item);
      // A completed write can outlive its staging record. Preserve durable
      // results even when a later revision has replaced the manifest entry.
      if ((cleanup && "applied" in cleanup) || item.outcome === "installed") {
        item.outcome = "installed";
      } else if (item.outcome !== "failed") {
        if (cleanup && "error" in cleanup && cleanup.error !== "no such staged skill") {
          item.outcome = "failed";
          item.detail = cleanup.error;
        } else {
          item.outcome = "refused";
        }
      }
    }
    return { ok: true, items };
  }
  const error = skillBatchReviewError(items, input.reviewedSha256);
  if (error) return { ok: false, error, items };
  for (const item of items) {
    const applied = input.apply(item);
    if (applied.ok) item.outcome = "installed";
    else {
      item.outcome = "failed";
      item.detail = applied.error;
    }
  }
  return { ok: true, items };
}

export function skillRuleCandidate(staged: { action: "create" | "update"; name: string; sha256: string }): {
  tool: string;
  scope: Record<string, string>;
  description: string;
} {
  return {
    tool: "sagax:skill",
    scope: { action: staged.action, skill: staged.name, content: staged.sha256 },
    description: `${staged.action === "create" ? "Enable" : "Update"} the skill "${staged.name}" with this exact content`,
  };
}

export function skillBatchRule(items: Array<{ name: string; sha256: string; action: "create" | "update" }>) {
  return {
    tool: "sagax:skill",
    scope: { batch: skillBatchDigest(items) },
    description: items.map(item => skillRuleCandidate(item).description).join(". "),
  };
}

// The same review binds both installation and the rules for future installs.
export function skillBatchReviewError(items: readonly SkillBatchCardItem[], reviewedSha256?: string) {
  const digest = skillBatchDigest(items.flatMap((item) => item.sha256 ? [{ name: item.name, sha256: item.sha256 }] : []));
  if (!reviewedSha256 || reviewedSha256 !== digest || items.some((item) => !item.sha256)) {
    return "reviewedSha256 must match the skills shown on the approval card";
  }
  for (const item of items) {
    const previewHash = typeof item.preview === "string"
      ? createHash("sha256").update(item.preview).digest("hex")
      : "";
    if (previewHash !== item.sha256) {
      return "a skill preview changed after review";
    }
  }
  return undefined;
}
