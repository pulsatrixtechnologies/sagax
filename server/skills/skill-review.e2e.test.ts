// Learn skills automatically, through the real server: tool steps from two
// short turns add up past the threshold, the bot's own engine reviews the
// conversation in the background, and a new skill it proposes comes as an
// Enable / Deny card the person keeps in one click (#2610); that card is the
// only thing the review adds to the chat.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { launchVerificationServer, runControlOmb } from "../../scripts/control-omb.ts";
import type { WireBot, WireMessage } from "../../shared/wire.ts";
import { SKILL_REVIEW_MARKER } from "./skill-review.ts";

const SKILL_MD = "---\nname: weekly-report\ndescription: Writes the weekly status report.\n---\n\n# Weekly report\n\nWrites the weekly status report from the project notes.\n\n## When to Use\n- \"write the weekly report\"\n\n## Procedure\n1. Read notes/status.md.\n2. Keep it to five bullets.\n\n## Pitfalls\n- Ask which week when the notes span two.\n\n## Verification\n- The report has at most five bullets.\n";

it("reviews a conversation in the background once its tool steps reach the threshold", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "omb-skill-review-"));
  const routes = join(scratch, "routes.json");
  writeFileSync(routes, JSON.stringify({
    [SKILL_REVIEW_MARKER]: JSON.stringify({ changes: [{ action: "create", skill_md: SKILL_MD, gist: "Five-bullet weekly report." }], note: "one lesson" }),
  }));
  const fixture = await launchVerificationServer({
    ...process.env,
    FAKE_CLAUDE_TEXT_ROUTES: routes,
    FAKE_CLAUDE_TEXT_DUMP: join(scratch, "one-shot.json"),
    FAKE_CLAUDE_TOOL_CALLS: JSON.stringify([
      { name: "Read", input: { file_path: "notes/status.md" }, ok: true, output: "notes" },
      { name: "Grep", input: { pattern: "done" }, ok: true, output: "3 matches" },
    ]),
  });
  const { url } = fixture.info;
  const api = async <T = any>(path: string, method = "GET", body?: unknown, status = 200): Promise<T> => {
    const response = await fetch(url + path, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    expect(response.status, `${method} ${path}`).toBe(status);
    return response.json() as Promise<T>;
  };
  const turn = async (bot: WireBot, text: string) => {
    await runControlOmb(["send", "--bot", bot.id, "--task", bot.threadId, "--text", text, "--url", url]);
    expect(await runControlOmb(["wait", "--bot", bot.id, "--task", bot.threadId, "--timeout", "30", "--url", url])).toMatchObject({ status: "settled" });
  };
  const messages = async (bot: WireBot) =>
    ((await api<{ bots: Array<WireBot & { messages: WireMessage[] }> }>("/api/bots")).bots.find((candidate) => candidate.id === bot.id)?.messages ?? []);
  // A new skill is a proposal, not applied: Enable keeps it in one click.
  const keepProposal = async (bot: WireBot) => {
    const card = await expect.poll(async () => (await messages(bot)).find((message) => message.card?.skillRequest)?.card, { timeout: 20_000 })
      .toMatchObject({ options: ["Enable", "Deny"] }).then(async () => (await messages(bot)).find((message) => message.card?.skillRequest)!.card!);
    expect(card.answered).toBeUndefined();
    await api(`/api/bots/${bot.id}/skills/weekly-report`, "GET", undefined, 404);
    await api(`/api/threads/${bot.threadId}/respond`, "POST", { requestId: card.requestId, behavior: "allow", reviewedSha256: card.skillRequest!.sha256 });
    expect((await api<{ text: string }>(`/api/bots/${bot.id}/skills/weekly-report`)).text).toContain("Keep it to five bullets.");
  };
  try {
    const config = await api("/api/config", "PATCH", { features: { skillReview: true, skillReviewSteps: 3 } });
    expect(config.features).toMatchObject({ skillAuthoring: true, skillReview: true, skillReviewSteps: 3 });
    const { bot } = await api<{ bot: WireBot }>("/api/bots", "POST", { name: "Reporter" }, 201);
    // Full access (the level a local server starts a fresh bot at) applies a
    // learned skill at once, with its receipt. This case is the card the
    // person keeps, so it pins a level that asks first.
    await api(`/api/bots/${bot.id}`, "PATCH", { approvalMode: "auto" });
    await api(`/api/bots/${bot.id}/tasks/${bot.threadId}`, "PATCH", { approvalMode: "auto" });

    // Two tool steps: below the threshold, nothing is reviewed yet.
    await turn(bot, "Write the weekly report from the notes.");
    const counters = JSON.parse(readFileSync(join(fixture.info.dataDir, "skill-review.json"), "utf8")).counters;
    expect(counters).toEqual([expect.objectContaining({ botId: bot.id, threadId: bot.threadId, steps: 2 })]);
    expect((await messages(bot)).some((message) => message.card?.skillRequest)).toBe(false);

    // Two more: the review runs on the bot's engine and proposes the skill.
    await turn(bot, "Shorter please, five bullets at most.");
    await keepProposal(bot);

    const review = JSON.parse(readFileSync(join(scratch, "one-shot.json"), "utf8")) as { prompt: string };
    expect(review.prompt).toContain("Shorter please, five bullets at most.");
    expect(review.prompt).toContain("[tool] Read");
    // The review wrote no chat line of its own: only the receipt.
    const texts = (await messages(bot)).filter((message) => message.kind === "text").map((message) => message.text ?? "");
    expect(texts.some((text) => text.includes(SKILL_REVIEW_MARKER) || text.includes("one lesson"))).toBe(false);
    await expect.poll(() => JSON.parse(readFileSync(join(fixture.info.dataDir, "skill-review.json"), "utf8")).counters[0].steps).toBe(0);
  } finally {
    await fixture.close();
    rmSync(scratch, { recursive: true, force: true });
  }
}, 90_000);

// On Codex, OMB's default engine, the review is Codex's own background call
// (generateMemoryText: a tool-free `codex exec`), not a missing engine.
it("reviews a Codex bot's conversation through Codex's own background call", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "omb-skill-review-codex-"));
  const routes = join(scratch, "routes.json");
  const textLog = join(scratch, "codex-exec.jsonl");
  writeFileSync(routes, JSON.stringify({
    [SKILL_REVIEW_MARKER]: JSON.stringify({ changes: [{ action: "create", skill_md: SKILL_MD, gist: "Five-bullet weekly report." }], note: "one lesson" }),
  }));
  const fixture = await launchVerificationServer({ ...process.env, FAKE_CODEX_TEXT_ROUTES: routes, FAKE_CODEX_TEXT_LOG: textLog },
    undefined, undefined, undefined, undefined, undefined, ["codex"]);
  const { url } = fixture.info;
  const api = async <T = any>(path: string, method = "GET", body?: unknown, status = 200): Promise<T> => {
    const response = await fetch(url + path, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    expect(response.status, `${method} ${path}`).toBe(status);
    return response.json() as Promise<T>;
  };
  const turn = async (bot: WireBot, text: string) => {
    await runControlOmb(["send", "--bot", bot.id, "--task", bot.threadId, "--text", text, "--url", url]);
    expect(await runControlOmb(["wait", "--bot", bot.id, "--task", bot.threadId, "--timeout", "30", "--url", url])).toMatchObject({ status: "settled" });
  };
  const messages = async (bot: WireBot) =>
    ((await api<{ bots: Array<WireBot & { messages: WireMessage[] }> }>("/api/bots")).bots.find((candidate) => candidate.id === bot.id)?.messages ?? []);
  // A new skill is a proposal, not applied: Enable keeps it in one click.
  const keepProposal = async (bot: WireBot) => {
    const card = await expect.poll(async () => (await messages(bot)).find((message) => message.card?.skillRequest)?.card, { timeout: 20_000 })
      .toMatchObject({ options: ["Enable", "Deny"] }).then(async () => (await messages(bot)).find((message) => message.card?.skillRequest)!.card!);
    expect(card.answered).toBeUndefined();
    await api(`/api/bots/${bot.id}/skills/weekly-report`, "GET", undefined, 404);
    await api(`/api/threads/${bot.threadId}/respond`, "POST", { requestId: card.requestId, behavior: "allow", reviewedSha256: card.skillRequest!.sha256 });
    expect((await api<{ text: string }>(`/api/bots/${bot.id}/skills/weekly-report`)).text).toContain("Keep it to five bullets.");
  };
  try {
    await api("/api/config", "PATCH", { features: { skillReview: true, skillReviewSteps: 3 } });
    const { instances } = await api<{ instances: Array<{ instanceId: string; models: { default: string } }> }>("/api/instances");
    const model = instances.find((instance) => instance.instanceId === "codex")!.models.default;
    const { bot } = await api<{ bot: WireBot }>("/api/bots", "POST", { name: "Reporter", modelSelection: { instanceId: "codex", model } }, 201);
    // Same as above: at Full access the learned skill applies without a card.
    await api(`/api/bots/${bot.id}`, "PATCH", { approvalMode: "auto" });
    await api(`/api/bots/${bot.id}/tasks/${bot.threadId}`, "PATCH", { approvalMode: "auto" });

    // Each fake Codex turn runs a command and a web search: two tool steps.
    await turn(bot, "Write the weekly report from the notes.");
    await turn(bot, "Shorter please, five bullets at most.");
    await keepProposal(bot);
    // SAFETY: the fake CLI appends exactly this shape, one object per line
    const review = readFileSync(textLog, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as { argv: string[]; prompt: string })
      .find((call) => call.prompt.includes(SKILL_REVIEW_MARKER));
    expect(review?.prompt).toContain("Shorter please, five bullets at most.");
    expect(review?.argv).toEqual(expect.arrayContaining(["exec", "--ignore-user-config"]));
    await expect.poll(() => JSON.parse(readFileSync(join(fixture.info.dataDir, "skill-review.json"), "utf8")).counters[0]?.steps ?? 0).toBe(0);
  } finally {
    await fixture.close();
    rmSync(scratch, { recursive: true, force: true });
  }
}, 90_000);

it("reviews a room only when everyone who sees the bot can see the room", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "omb-skill-review-room-"));
  const routes = join(scratch, "routes.json");
  const textLog = join(scratch, "text-prompts.jsonl");
  writeFileSync(textLog, "");
  writeFileSync(routes, JSON.stringify({ [SKILL_REVIEW_MARKER]: JSON.stringify({ changes: [], note: "Nothing to save." }) }));
  const fixture = await launchVerificationServer({
    ...process.env,
    FAKE_CLAUDE_TEXT_ROUTES: routes,
    FAKE_CLAUDE_TEXT_LOG: textLog,
    FAKE_CLAUDE_TOOL_CALLS: JSON.stringify(["a", "b", "c"].map((path) => ({ name: "Read", input: { file_path: `notes/${path}.md` }, ok: true, output: "notes" }))),
  });
  const { url } = fixture.info;
  const api = async <T = any>(path: string, method = "GET", body?: unknown): Promise<T> => {
    const response = await fetch(url + path, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const result = await response.json() as T;
    expect(response.ok, `${method} ${path}: ${JSON.stringify(result)}`).toBe(true);
    return result;
  };
  const reviewed = () => readFileSync(textLog, "utf8").split("\n").filter(Boolean)
    // SAFETY: the fake CLI appends exactly this shape, one object per line
    .map((line) => (JSON.parse(line) as { prompt?: string }).prompt ?? "")
    .filter((prompt) => prompt.includes(SKILL_REVIEW_MARKER));
  const counter = (threadId: string) => {
    try {
      return (JSON.parse(readFileSync(join(fixture.info.dataDir, "skill-review.json"), "utf8")).counters as Array<{ threadId: string; steps: number }>)
        .find((entry) => entry.threadId === threadId)?.steps;
    } catch {
      return undefined;
    }
  };
  try {
    await api("/api/config", "PATCH", { features: { skillReview: true, skillReviewSteps: 3 } });
    const { bot: lead } = await api<{ bot: WireBot }>("/api/bots", "POST", { name: "Lead", visibility: { people: ["ada@example.com"] } });
    const { bot: peer } = await api<{ bot: WireBot }>("/api/bots", "POST", { name: "Peer", visibility: { people: ["ada@example.com"] } });
    const room = async (name: string) => (await api<{ group: { id: string; threadId: string } }>("/api/groups", "POST", {
      name, memberIds: [lead.id, peer.id],
      setup: { bulletin: "", defaultResponder: { kind: "member", botId: lead.id } },
    })).group;
    const say = async (group: { id: string; threadId: string }, text: string) => {
      await api(`/api/groups/${group.id}/messages`, "POST", { text });
      await runControlOmb(["wait", "--bot", lead.id, "--timeout", "30", "--url", url]);
      await expect.poll(() => counter(group.threadId), { timeout: 20_000 }).toBe(0);
    };
    // A room keeps the narrowest audience it ever had, when its bots are shared more widely later.
    const small = await room("Small room");
    for (const bot of [lead, peer]) await api(`/api/bots/${bot.id}`, "PATCH", { visibility: "everyone" });
    await say(small, "Lead, the small room's note.");
    await say(await room("Open room"), "Lead, the open room's note.");
    expect(reviewed()).toHaveLength(1);
    expect(reviewed()[0]).toContain("the open room's note");
  } finally {
    await fixture.close();
    rmSync(scratch, { recursive: true, force: true });
  }
}, 120_000);
