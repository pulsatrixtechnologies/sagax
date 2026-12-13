import { afterEach, describe, expect, it, vi } from "vitest";

import { threadTitlePrompt } from "./thread-title.ts";
import {
  armTitleAfterReply,
  consumeFirstReply,
  firstReplyExcerpt,
  noteFirstReplyForTitle,
  readSummaryModel,
  resetTitleAfterReply,
  setTitleAfterReplySettler,
  settleTitleAfterReply,
  shouldArmTitle,
  titleStillMachine,
  titleWriter,
  type ArmedTitle,
  type TitleSettleDeps,
} from "./title-after-reply.ts";

afterEach(() => {
  resetTitleAfterReply();
});

const job = {
  threadId: "thread-lumen",
  botId: "bot-lumen",
  snippet: "Plan the picnic",
  request: "Plan a picnic for the Lumen team <attached-file name=\"menu.pdf\"/>",
};

describe("titles after the first reply", () => {
  it("names the chat from the first reply with the small-task model when one is chosen", async () => {
    // Admission checks the feature switch before a writer is selected.
    expect(shouldArmTitle({ peer: false, snippet: job.snippet, request: job.request, enabled: false })).toBe(false);
    expect(shouldArmTitle({ peer: false, snippet: job.snippet, request: job.request, enabled: true })).toBe(true);
    armTitleAfterReply(job);
    expect(consumeFirstReply(job.threadId, "")).toBeNull();
    const armed = consumeFirstReply(job.threadId, "Bring the lemon cake.");
    expect(armed?.excerpt).toContain("Plan a picnic");
    expect(armed?.excerpt).toContain("lemon cake");
    expect(armed?.excerpt).not.toContain("attached-file");
    expect(consumeFirstReply(job.threadId, "A second line.")).toBeNull();
    expect(threadTitlePrompt(armed!.excerpt, "first-reply")).toContain("Name the conversation");

    const summary = readSummaryModel({ instanceId: "small-engine", model: "small-task" });
    expect(summary).toEqual({ instanceId: "small-engine", model: "small-task" });
    expect(readSummaryModel({ instanceId: "", model: "x" })).toBeNull();
    expect(readSummaryModel(undefined)).toBeNull();
    const choice = titleWriter({
      summary,
      summaryCanWrite: true,
      bot: { instanceId: "bot-engine", model: "bot-model" },
    });
    expect(choice).toEqual({ instanceId: "small-engine", model: "small-task", source: "summary" });

    const generate = vi.fn(async () => "Picnic plan");
    const write = vi.fn();
    await settleTitleAfterReply(armed!, {
      titlesEnabled: () => true,
      currentTitle: () => job.snippet,
      writer: () => choice,
      generate,
      write,
    });
    expect(generate).toHaveBeenCalledWith(choice, armed!.excerpt);
    expect(write).toHaveBeenCalledWith("Picnic plan");
  });

  it("uses the bot model when no small-task model is chosen, and never replaces a hand-written title", async () => {
    expect(titleWriter({
      summary: null,
      summaryCanWrite: false,
      bot: { instanceId: "bot-engine", model: "bot-model" },
    })).toEqual({ instanceId: "bot-engine", model: "bot-model", source: "bot" });
    expect(titleWriter({
      summary: { instanceId: "small-engine", model: "small-task" },
      summaryCanWrite: false,
      bot: { instanceId: "bot-engine", model: "bot-model" },
    }).source).toBe("bot");

    expect(shouldArmTitle({ peer: true, snippet: job.snippet, request: job.request, enabled: true })).toBe(false);
    expect(shouldArmTitle({ peer: false, snippet: job.snippet, request: "  ", enabled: true })).toBe(false);
    expect(titleStillMachine("My own title", job.snippet)).toBe(false);
    expect(titleStillMachine(job.snippet, job.snippet)).toBe(true);

    const generate = vi.fn(async () => "Should not land");
    const write = vi.fn();
    const deps = (current: () => string): TitleSettleDeps => ({
      titlesEnabled: () => true,
      currentTitle: current,
      writer: () => ({ instanceId: "bot-engine", model: "bot-model", source: "bot" }),
      generate,
      write,
    });
    const armed = { ...job, excerpt: firstReplyExcerpt(job.request, "Bring the cake.") } satisfies ArmedTitle;
    await settleTitleAfterReply(armed, deps(() => "My own title"));
    expect(generate).not.toHaveBeenCalled();

    let reads = 0;
    await settleTitleAfterReply(armed, deps(() => {
      reads += 1;
      return reads === 1 ? job.snippet : "Typed while waiting";
    }));
    expect(write).not.toHaveBeenCalled();
    expect(reads).toBe(2);
  });

  it("does nothing until a settler is registered, and ignores an empty reply", () => {
    armTitleAfterReply(job);
    noteFirstReplyForTitle(job.threadId, "");
    noteFirstReplyForTitle(job.threadId, "Still waiting.");
    const seen: string[] = [];
    setTitleAfterReplySettler((next) => seen.push(next.excerpt));
    noteFirstReplyForTitle(job.threadId, "Now the reply.");
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain("Now the reply.");
    noteFirstReplyForTitle(job.threadId, "Again.");
    expect(seen).toHaveLength(1);
  });
});
