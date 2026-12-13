// @vitest-environment happy-dom
// #2946: a learned skill's card shows its name and gist; the
// SKILL.md, its source and its sha256 render only once "View SKILL.md" is
// opened, and a settled skill folds to one compact row.
import { createHash } from "node:crypto";
import { settleSkillBatch, skillBatchDigest } from "../../server/skills/skill-batch";
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { setLocale } from "@/lib/i18n";
import type { Message } from "@/state/store";
import type { SkillRequestCardData } from "../../shared/skill-request";
import { ApprovalCard } from "./ApprovalCard";
import { ProposalBody } from "./ProposalBody";

const skill: SkillRequestCardData = {
  version: 1,
  requestId: "skill-request",
  botId: "bot-1",
  threadId: "thread-1",
  stagedId: "staged-1",
  action: "create",
  name: "task-abort",
  gist: "Stops a running task cleanly when the person asks.",
  source: "learn:automatic review of this conversation",
  preview: "---\nname: task-abort\ndescription: Stops a task.\n---\n\n# Task abort\n",
  sha256: "6d3bee9d".repeat(8),
  warnings: [],
  createdAt: 1,
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setLocale("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
});

describe("ProposalBody", () => {
  it("keeps the SKILL.md out of the DOM until the disclosure is opened", () => {
    flushSync(() => root.render(createElement(ProposalBody, { text: skill.gist, skillRequest: skill, ariaLabel: "details" })));
    expect(host.querySelector("[data-proposal-summary]")?.textContent).toBe(skill.gist);
    expect(host.querySelector("[data-skill-md-body]")).toBeNull();
    expect(host.textContent).not.toContain("name: task-abort");
    expect(host.textContent).not.toContain("sha256 6d3bee9d");
    expect(host.textContent).not.toContain("learn:automatic review");

    const toggle = host.querySelector<HTMLButtonElement>("[data-skill-md-toggle]")!;
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    flushSync(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(host.querySelector("[data-skill-md-body]")).not.toBeNull();
    expect(host.textContent).toContain("name: task-abort");
    expect(host.textContent).toContain("sha256 6d3bee9d");
    expect(host.textContent).toContain("Source: learn:automatic review of this conversation");
  });

  it("pairs each disclosed file with its own action, source and hash", () => {
    const batch = [skill, { ...skill, stagedId: "second", name: "beta", action: "update" as const,
      source: "second-folder", preview: "second-file", sha256: "f".repeat(64) }];
    flushSync(() => root.render(createElement(ProposalBody, { skillRequest: { ...skill, batch }, ariaLabel: "details" })));
    flushSync(() => host.querySelector<HTMLButtonElement>("[data-skill-md-toggle]")!.click());
    const files = host.querySelectorAll("[data-skill-md-body]");
    expect(files).toHaveLength(2);
    expect(files[0]?.textContent).toContain("before enabling");
    for (const value of ["before replacing", "second-folder", "second-file", "ffffffff"]) {
      expect(files[1]?.textContent).toContain(value);
    }
  });

  it("folds a settled learned skill to one compact row", () => {
    const message: Message = {
      id: "skill-done",
      role: "bot",
      kind: "options",
      at: 1,
      card: {
        title: 'Enable skill "task-abort"?',
        subtitle: skill.gist,
        options: ["Enable", "Deny"],
        requestId: "skill-request",
        tool: "stage_skill",
        answered: "Enable",
        skillRequest: skill,
      },
    };
    flushSync(() => root.render(createElement(ApprovalCard, { threadId: "example-thread", message })));
    const row = host.querySelector("[data-proposal-receipt]");
    expect(row).not.toBeNull();
    expect(host.querySelector("[data-proposal-card]")).toBeNull();
    expect(host.textContent).toContain("task-abort");
    expect(host.textContent).not.toContain("name: task-abort");
    expect(host.querySelector("[data-skill-md-body]")).toBeNull();
  });
});

it.each(["allow", "deny"] as const)("shows settled results in the open batch receipt after %s", (behavior) => {
  const batch = [skill, { ...skill, stagedId: "second", name: "beta" }].map(item => ({
    ...item, preview: item.name, sha256: createHash("sha256").update(item.name).digest("hex"),
    outcome: "waiting" as const,
  }));
  const reviewedSha256 = skillBatchDigest(batch);
  const render = (items: SkillRequestCardData["batch"]) => {
    const message: Message = {
      id: "batch", role: "bot", kind: "options", at: 1,
      card: {
        requestId: skill.requestId, tool: "stage_skill", title: "Review", subtitle: "Batch", options: ["Allow", "Deny"],
        answered: behavior, skillRequest: { ...skill, sha256: reviewedSha256, batch: items },
      },
    };
    flushSync(() => root.render(createElement(ApprovalCard, { threadId: skill.threadId, message })));
  };
  render(batch);
  flushSync(() => host.querySelector<HTMLButtonElement>("[data-proposal-receipt] button")!.click());
  expect(host.textContent).not.toContain("Waiting");
  const settled = settleSkillBatch({
    behavior, reviewedSha256, items: batch,
    apply: item => item.name === "beta" ? { ok: false, error: "disk full" } : { ok: true },
    reject: () => {},
  });
  expect(settled.ok).toBe(true);
  render(settled.items);
  expect(host.textContent).not.toContain("Install these skills");
  expect(host.querySelector('[data-skill-batch-item="task-abort"]')?.textContent).toContain(behavior === "allow" ? "Installed" : "Refused");
  expect(host.querySelector('[data-skill-batch-item="beta"]')?.textContent).toContain(behavior === "allow" ? "Failed disk full" : "Refused");
});

it.each([1, 3])("renders an older settled receipt with %i rows without a permanent loading state", count => {
  const batch = ["alpha", "beta", "gamma"].slice(0, count).map((name, i) => ({
    ...skill, name, stagedId: name, outcome: (["waiting", "installed", "failed"] as const)[i],
  }));
  const message: Message = { id: "m", role: "bot", kind: "options", at: 1, card: {
    requestId: "r", tool: "stage_skill", title: "Review", subtitle: "Notes", options: [], answered: "allow", skillRequest: { ...skill, batch },
  } };
  flushSync(() => root.render(createElement(ApprovalCard, { threadId: skill.threadId, message })));
  expect(host.textContent).toContain(skill.name);
  flushSync(() => host.querySelector<HTMLButtonElement>("[data-proposal-receipt] button")!.click());
  expect(host.textContent).not.toMatch(/Waiting|Loading/);
  if (count === 1) expect(host.querySelector("[data-skill-batch]")).toBeNull();
  else {
    expect(host.querySelector('[data-skill-batch-item="beta"]')?.textContent).toContain("Installed");
    expect(host.querySelector('[data-skill-batch-item="gamma"]')?.textContent).toContain("Failed");
  }
});
