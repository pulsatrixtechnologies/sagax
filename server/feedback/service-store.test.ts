// What /feedback shows is what leaves (#9577), read from the server's own
// store: it masks a bot's words before keeping them, which a fake store
// does not do.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { failedTurnTool } from "../../shared/failed-turn.ts";
import { DATA_DIR } from "../config.ts";
import { Store } from "../store.ts";
import { noteFilledSecret, resetFilledSecrets } from "../vault/filled-secret-guard.ts";
import { createFeedbackService, type FeedbackStore, type StoredMessage } from "./service.ts";
import { feedbackText } from "./words.ts";

const dirs: string[] = [];
beforeEach(() => { rmSync(DATA_DIR, { recursive: true, force: true }); });
afterEach(() => {
  resetFilledSecrets();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup(options: { token?: string } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "fb-store-"));
  dirs.push(dataDir);
  const store = new Store(() => ({ instanceId: "claude", model: "fake-model" }));
  const bot = store.createBot({ name: "Atlas" });
  const target: { repo: string; token?: string } = { repo: "acme/app", ...(options.token ? { token: options.token } : {}) };
  /** The titles of the issues already open there. */
  const open: string[] = [];
  const posts: Array<{ url: string; body: { title?: string; body: string } }> = [];
  const fetch = (async (url: string, init: RequestInit) => {
    if (init.method === "POST") posts.push({ url, body: JSON.parse(String(init.body)) });
    if (init.method === "POST") return new Response(JSON.stringify({ number: 4, html_url: "https://github.com/acme/app/issues/4" }), { status: 201 });
    if (url.includes("/issues?")) return new Response(JSON.stringify(open.map((title) => ({ number: 9, title, html_url: "https://github.com/acme/app/issues/9" }))), { status: 200 });
    return new Response("{}", { status: 200 });
  }) as unknown as typeof globalThis.fetch;
  const service = createFeedbackService({
    dataDir,
    store: store as unknown as FeedbackStore,
    config: () => ({ ...target, source: target.token ? "file" : null }),
    names: () => ({}),
    serverLines: () => ["2026-11-10T14:02:11.000Z warn [engines] retry"],
    spans: () => [],
    serverVersion: () => "0.8.80",
    language: () => "en",
    fetch,
  });
  const say = (text: string) => service.handleMessage({ botId: bot.id, threadId: bot.threadId, text, principalId: "p1" });
  const rows = () => store.activePath(bot.threadId) as unknown as StoredMessage[];
  /** The issue and the comment as the last preview shows them. */
  const shown = () => {
    const text = rows().filter((row) => row.role === "bot" && row.text?.includes("## Context")).at(-1)!.text!;
    const intro = `${feedbackText("en", "feedback.server.previewIntro")}\n\n`;
    const similar = `\n\n${feedbackText("en", "feedback.server.similarIntro")}\n\n`;
    const report = text.slice(text.indexOf(intro) + intro.length);
    const [issue, comment] = report.split(similar);
    return { issue, comment };
  };
  return { store, bot, target, open, posts, service, say, rows, shown };
}

type Rig = ReturnType<typeof setup>;
const failWith = ({ store, bot }: Rig, words: string) => {
  store.appendMessage(bot.threadId, { role: "user", kind: "text", text: words });
  store.appendMessage(bot.threadId, { role: "bot", kind: "activity", text: "", tool: failedTurnTool(`It stopped: ${words}`) } as never);
};
const issueOf = ({ posts }: Rig) => {
  const { title, body } = posts.find((post) => post.url.endsWith("/issues"))!.body;
  return `**${title}**\n\n${body}`;
};

const WORDS = [
  "the routine list never loads at all",
  "it never logs in with password: hunter2",
  "Authorization:\nBearer\nabcdef1234567890 it fails when I paste my header",
  "my_\nsecret = zzzzzzzzzzzz never loads",
  "see --token\n abc and x-key=\nshort never loads",
  "-----BEGIN PRIVATE KEY-----\nabcdefghijklmnop\n-----END PRIVATE KEY----- never loads",
  "clé: <attached-file name=\"a\"/> password:<attached-image name=\"x\"/> swordfish99 never loads",
  "it reads https://someone:p4ss@example.test/list and {repo} $& `code` never loads",
];

describe("the text a report shows is the text that leaves, title and body (#9577)", () => {
  it.each(WORDS)("as an issue: %j", async (words) => {
    const rig = setup({ token: "server-token" });
    failWith(rig, words);
    rig.say(`/feedback ${words}`);
    const { issue } = rig.shown();
    rig.say("Send");
    await rig.service.flush();
    expect(issueOf(rig)).toBe(issue);
  });

  it.each(WORDS)("as a comment on a similar issue, first line included: %j", async (words) => {
    const rig = setup({ token: "server-token" });
    failWith(rig, words);
    rig.say(`/feedback ${words}`);
    const { issue, comment } = rig.shown();
    rig.open.push(issue!.split("\n")[0]!.replaceAll("**", ""));
    rig.say("Send");
    await rig.service.flush();
    expect(rig.posts.map((post) => post.url)).toEqual(["https://api.github.com/repos/acme/app/issues/9/comments"]);
    expect(rig.posts[0]!.body.body).toBe(comment);
    expect(comment).toMatch(/^\+1 from another in-app report: \[Feedback\] Bug: /);
  });

  it.each(WORDS)("in the filled link of a server without a token: %j", async (words) => {
    const rig = setup();
    failWith(rig, words);
    rig.say(`/feedback ${words}`);
    const { issue } = rig.shown();
    rig.say("Send");
    await rig.service.flush();
    const filled = new URL(/\((https:\/\/github\.com\/[^)]+)\)/.exec(rig.rows().at(-1)!.text!)![1]!).searchParams;
    expect(`**${filled.get("title")}**\n\n${filled.get("body")}`).toBe(issue);
  });

  it("when a waiting report comes back and the chat now hides more of it", async () => {
    const rig = setup();
    rig.say("/feedback login with correcthorse fails at the door");
    expect(rig.shown().issue).toContain("correcthorse");
    rig.say("Send");
    await rig.service.flush();
    noteFilledSecret("correcthorse");
    Object.assign(rig.target, { repo: "acme/other", token: "server-token" });
    await rig.service.tick();
    const { issue } = rig.shown();
    expect(issue).not.toContain("correcthorse");
    rig.say("Send");
    await rig.service.flush();
    expect(issueOf(rig)).toBe(issue);
  });

  it("when a waiting report leaves on its own, word for word as it was shown", async () => {
    const rig = setup();
    rig.say("/feedback login with correcthorse fails at the door");
    const { issue } = rig.shown();
    rig.say("Send");
    await rig.service.flush();
    noteFilledSecret("correcthorse");
    rig.target.token = "server-token";
    await rig.service.tick();
    expect(rig.shown().issue).toBe(issue);
    expect(issueOf(rig)).toBe(issue);
  });
});
