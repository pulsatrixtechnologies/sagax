// One creation path, end to end on the server side (D-20261209-036,
// D-20261210-009, M-20261210-003). The scenario recorded with a capture: a
// person asks a bot for a page; the bot saved an "artifact" (a card that
// read "Artifact"), said it was "in your Files tab under Artifacts", and
// when told "I asked for a page" made an artifact again.
//
// What runs here is the real path of a tool call, with nothing in its place
// but the HTTP hop: the tool list a bot is shown, callTool, the card route's
// own function (createAgentCard), the artifact tools' own route, the page
// registry and the artifact store on disk.
import { mkdtempSync, rmSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createArtifactStore } from "../artifacts/artifacts.ts";
import { callTool, type ToolCallContext } from "../drivers/agents-call.ts";
import { availableTools, catalogProfileFromEnv } from "../drivers/agents-catalog.ts";
import type { HarnessClient } from "../drivers/agents-client.ts";
import { createArtifactInternalRoutes } from "../routes/artifacts.ts";
import type { InternalRouteContext } from "../routes/internal-route.ts";
import type { Message } from "../store.ts";
import { PAGE_TARGET_PROMPT } from "../system-prompt.ts";
import { createAgentCard, type AgentCardStore } from "../widgets/chat-widgets.ts";
import type { PageTargetAvailability } from "../../shared/page-targets.ts";
import { PublishedPages } from "./published-pages.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const BOT = { id: "bot-osprey", name: "Osprey", color: "blue" as const };
const THREAD = "thread-wren";
const PERSON = "wren@example.test";
const OTHER_PERSON = "robin@example.test";
const DASHBOARD = "<main><h1>Team dashboard</h1><p>Open requests: 12</p></main>";
/** Any casing, English or French: the word must not reach the person. */
const ARTIFACT_WORD = /art[ie]fact/i;

/** One conversation of one person with a bot, on a server that keeps both
 * stores. `apiResponse` is the internal HTTP hop, answered by the routes'
 * own code. */
function conversation(availability: PageTargetAvailability = { pages: true, claudeArtifacts: false }, defaultId: string | null = null) {
  const dir = mkdtempSync(join(tmpdir(), "sagax-one-page-"));
  dirs.push(dir);
  const pages = new PublishedPages(join(dir, "pages"), () => 1_800_000_000_000);
  const artifacts = createArtifactStore({ file: join(dir, "artifacts.json") });
  const rows: Message[] = [];
  let next = 1;
  const store: AgentCardStore = {
    groupByThread: () => undefined,
    messagesFor: () => rows,
    appendMessage: (_threadId, message) => {
      const full = { ...message, id: `m${next++}`, at: 1 } as Message;
      rows.push(full);
      return full;
    },
    patchMessage: (_threadId, messageId, patch) => {
      const index = rows.findIndex((row) => row.id === messageId);
      if (index < 0) return null;
      rows[index] = { ...rows[index]!, ...patch };
      return rows[index]!;
    },
  };
  const artifactRoute = createArtifactInternalRoutes({
    artifacts: () => artifacts,
    ownsThread: (botId, threadId) => botId === BOT.id && threadId === THREAD,
    speaker: () => PERSON,
    chat: store,
  });
  const posts: string[] = [];
  const apiResponse: HarnessClient["apiResponse"] = async (path, init) => {
    posts.push(path);
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    if (path === "/api/internal/options-card") {
      const result = createAgentCard({
        store, bot: BOT, threadId: THREAD, input: body,
        pageTargetContext: { defaultId, availability },
        proposePage: (proposal) => {
          const proposed = pages.propose({ ownerId: PERSON, botId: BOT.id, threadId: THREAD, ...proposal });
          return proposed.ok
            ? { ok: true, pageId: proposed.page.id, version: proposed.version.n }
            : { ok: false, status: 409, error: "refused" };
        },
      });
      return result.ok ? { ok: true, status: 201, body: result as unknown as Record<string, unknown> } : { ok: false, status: result.status, body: { error: result.error } };
    }
    if (path === "/api/internal/artifacts") {
      let sent: { status: number; body: Record<string, unknown> } = { status: 500, body: {} };
      await artifactRoute({
        res: {} as ServerResponse,
        path,
        method: "POST",
        json: ((_res: ServerResponse, status: number, payload: unknown) => { sent = { status, body: payload as Record<string, unknown> }; }) as InternalRouteContext["json"],
        capability: { botId: BOT.id, threadId: THREAD, generation: "g" },
        readBody: async () => body,
      });
      return { ok: sent.status < 300, status: sent.status, body: sent.body };
    }
    return { ok: false, status: 404, body: { error: `no route ${path}` } };
  };
  const context: ToolCallContext = { botId: BOT.id, threadId: THREAD, depth: 0, coordinating: false, externalRuntime: false, sharedComputers: false, client: { api: async () => ({}), apiResponse } };
  return { pages, artifacts, rows, posts, context };
}

/** Everything a person can read of a conversation row. */
const rowWords = (row: Message) => [row.text ?? "", row.pagePublish?.title ?? "", row.artifactCard?.title ?? ""].join(" ");

describe("a person asks a bot for a page (M-20261210-003)", () => {
  it("shows the bot one way to make it: the page tool, with no choice first", () => {
    const tools = availableTools(catalogProfileFromEnv({ SAGAX_BOT_ID: BOT.id })) as Array<{ name: string; description: string }>;
    const names = tools.map((tool) => tool.name);
    expect(names).toContain("propose_page");
    expect(names).not.toContain("choose_page_target");
    expect(tools.find((tool) => tool.name === "propose_page")!.description).toContain("the Sagax page for any app, page or artifact asked for");
    expect(PAGE_TARGET_PROMPT).toContain("make a Sagax page with propose_page at once, never asking which surface");
  });

  it("makes a Sagax page, private, on the page card, and no word says Artifact", async () => {
    const chat = conversation();
    const result = await callTool("propose_page", { title: "Team dashboard", kind: "html", content: DASHBOARD }, chat.context);
    expect(result.isError).toBeUndefined();

    // one page, in the page registry: the person's, private, nothing published, no link
    const [page, ...more] = chat.pages.list(undefined);
    expect(more).toEqual([]);
    expect(page).toMatchObject({ ownerId: PERSON, botId: BOT.id, threadId: THREAD, status: "draft", access: "private", currentVersion: null });
    expect(page!.linkId).toBeUndefined();
    expect(page!.slug).toBeUndefined();
    expect(page!.botShared).not.toBe(true);
    expect(chat.pages.summary(page!, "https://sagax.example.test", true)).not.toHaveProperty("path");
    expect(chat.artifacts.all()).toEqual([]);
    // on a shared bot, another person has no such page in their list
    expect(chat.pages.list(OTHER_PERSON)).toEqual([]);
    expect(chat.pages.list(PERSON).map((entry) => entry.id)).toEqual([page!.id]);

    // the row in the conversation is the page card, not the artifact card
    expect(chat.rows).toHaveLength(1);
    expect(chat.rows[0]!.pagePublish).toEqual({ pageId: page!.id, version: 1, title: "Team dashboard" });
    expect(chat.rows[0]!.artifactCard).toBeUndefined();
    expect(rowWords(chat.rows[0]!)).not.toMatch(ARTIFACT_WORD);
    expect(chat.rows[0]!.text).toBe("Page proposed: Team dashboard (version 1). Review it, then choose who can see it before publishing.");

    // what the bot is told, and so says
    expect(result.text).toContain(`Proposed page ${page!.id}, version 1.`);
    expect(result.text).toContain("It is NOT published");
    expect(result.text).not.toMatch(ARTIFACT_WORD);
  });

  it("gives the old call, save_artifact with the same content, the same kind of result", async () => {
    const viaPage = conversation();
    const page = await callTool("propose_page", { title: "Team dashboard", kind: "html", content: DASHBOARD }, viaPage.context);
    const viaOld = conversation();
    const old = await callTool("save_artifact", { title: "Team dashboard", html: DASHBOARD }, viaOld.context);

    expect(old.isError).toBeUndefined();
    expect(viaOld.posts).toEqual(["/api/internal/options-card"]);
    expect(viaOld.artifacts.all()).toEqual([]);
    const made = viaOld.pages.list(undefined);
    const reference = viaPage.pages.list(undefined);
    expect(made).toHaveLength(1);
    const kind = (entry: (typeof made)[number]) => ({
      owner: entry.ownerId, bot: entry.botId, thread: entry.threadId, status: entry.status, access: entry.access,
      current: entry.currentVersion, link: entry.linkId, slug: entry.slug, versions: entry.versions.map((version) => [version.n, version.kind, version.state]),
    });
    expect(kind(made[0]!)).toEqual(kind(reference[0]!));
    expect(kind(made[0]!)).toMatchObject({ status: "draft", access: "private", current: null, link: undefined });

    // the same row, the page card
    expect(viaOld.rows).toHaveLength(1);
    expect(viaOld.rows[0]!.pagePublish).toEqual({ pageId: made[0]!.id, version: 1, title: "Team dashboard" });
    expect(viaOld.rows[0]!.artifactCard).toBeUndefined();
    expect(viaOld.rows[0]!.text).toBe(viaPage.rows[0]!.text);
    expect(rowWords(viaOld.rows[0]!)).not.toMatch(ARTIFACT_WORD);

    // the same words to the bot, its own page id aside
    const withoutId = (text: string, id: string) => text.split(id).join("<id>").replace(/sha256 [0-9a-f]+/g, "sha256 <hash>");
    expect(withoutId(old.text, made[0]!.id)).toBe(withoutId(page.text, reference[0]!.id));
    expect(old.text).not.toMatch(ARTIFACT_WORD);
  });

  it("revises that page with the page tool and its id, as the result says", async () => {
    const chat = conversation();
    await callTool("save_artifact", { title: "Team dashboard", html: DASHBOARD }, chat.context);
    const id = chat.pages.list(undefined)[0]!.id;
    const again = await callTool("propose_page", { title: "Team dashboard", kind: "html", content: DASHBOARD.replace("12", "9"), page_id: id }, chat.context);
    expect(again.isError).toBeUndefined();
    const pages = chat.pages.list(undefined);
    expect(pages).toHaveLength(1);
    expect(pages[0]!.versions.map((version) => version.n)).toEqual([1, 2]);
    expect(pages[0]).toMatchObject({ status: "draft", access: "private", currentVersion: null });
  });
});

describe("what a page does not do yet stays with the artifact store, and reads as a page", () => {
  it("keeps a page that refreshes itself from a source working, private to the person", async () => {
    const chat = conversation();
    const result = await callTool("save_artifact", {
      title: "Open requests", html: "<p id=n></p><script>window.sagax.onData(function(d){n.textContent=d.open})</script>",
      source: { kind: "command", command: "cat requests.json" }, interval_seconds: 300,
    }, chat.context);
    expect(result.isError).toBeUndefined();
    expect(chat.posts).toEqual(["/api/internal/artifacts"]);
    expect(chat.pages.list(undefined)).toEqual([]);
    const [kept] = chat.artifacts.all();
    expect(kept).toMatchObject({ botId: BOT.id, threadId: THREAD, ownerPrincipalId: PERSON, intervalSeconds: 300, source: { kind: "command", command: "cat requests.json" } });

    // the conversation row and the bot's own words say "page", and where it really is
    expect(chat.rows).toHaveLength(1);
    expect(chat.rows[0]!.text).toBe("Page saved: Open requests");
    expect(rowWords(chat.rows[0]!)).not.toMatch(ARTIFACT_WORD);
    expect(result.text).toContain(`Saved as page ${kept!.id}, private to this person`);
    expect(result.text).toContain("with this bot's pages in the Library and My apps");
    expect(result.text).toContain("It is not published and has no link.");
    expect(result.text).not.toMatch(/Artifacts|Files tab|as artifact/);
  });
});

describe("a Claude artifact, only when the person asks for one by name", () => {
  it("answers a plain request with the Sagax page even when Claude is signed in and was once remembered", async () => {
    for (const defaultId of [null, "sagax_artifact", "claude_artifact"]) {
      const chat = conversation({ pages: true, claudeArtifacts: true }, defaultId);
      const result = await callTool("choose_page_target", { intent: "artifact" }, chat.context);
      expect(result.isError).toBeUndefined();
      expect(result.text).toContain("Target: sagax_page (Sagax page). Call propose_page now with the page content.");
      expect(chat.rows).toEqual([]);
    }
  });

  it("reaches the Claude artifact when it is named and the person's Claude account is there", async () => {
    const chat = conversation({ pages: true, claudeArtifacts: true });
    const result = await callTool("choose_page_target", { intent: "claude_artifact" }, chat.context);
    expect(result.isError).toBeUndefined();
    expect(result.text).toContain("Target: claude_artifact (Claude artifact). Call claude_artifact now");
    expect(chat.rows).toEqual([]);
  });

  it("says why when it is not, and makes nothing in its place", async () => {
    const chat = conversation({ pages: true, claudeArtifacts: false, claudeReason: "Claude is not signed in for this person." });
    const result = await callTool("choose_page_target", { intent: "claude_artifact" }, chat.context);
    expect(result.isError).toBe(true);
    expect(result.text).toContain("Claude artifact: Claude is not signed in for this person.");
    expect(result.text).toContain("Tell the person why.");
    expect(chat.rows).toEqual([]);
    expect(chat.pages.list(undefined)).toEqual([]);
    expect(chat.artifacts.all()).toEqual([]);
  });
});
