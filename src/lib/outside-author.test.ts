// @vitest-environment happy-dom
// Whatever name an outside writer chose, every place of the app that names
// the writer of a room's line says where it comes from before it, and never
// reads as the member of that name. The names are every platform's
// (shared/outside-name.vectors.json); the server's readers are in
// server/reach-me/outside-author.test.ts.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { fromMarkdown } from "mdast-util-from-markdown";
import vectors from "../../shared/outside-name.vectors.json";
import { isOutsideLine, lineAuthorName, outsideWriter } from "../../shared/outside-line";
import type { AppState, Group, Message } from "@/state/store";

const config = { viewer: { operator: false, principalId: "pr_me", email: "me@example.test", name: "Me", role: "member", canCreateBots: true } } as unknown as AppState["config"];
vi.mock("@/state/store", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/state/store")>();
  return { ...original, useStore: () => ({ state: { ...original.initialState, config }, dispatch: vi.fn() }) };
});
vi.mock("@/components/DesktopCapabilities", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/components/DesktopCapabilities")>(),
  useDesktopCapabilities: () => ({ capabilities: { dictation: { available: false }, host: { packaged: true, platform: "other" }, localComputer: { available: false, reasonCode: "x", message: "" } }, ready: true }),
  useCaptionChrome: () => ({}),
}));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

const { GroupView, Transcript } = await import("@/components/GroupView");
const { groupPreview } = await import("@/components/Sidebar.tsx-parts/preview");
const { messageTitle } = await import("@/components/CommandPalette.tsx-parts/SearchFilters");
const { formatTranscriptMarkdown } = await import("./export-transcript");
const { hitPlace } = await import("./search-hit");
const { replyAuthor } = await import("./replies");
const { isOwnMessage, roomAuthor } = await import("./room-authors");
const { personLineAuthor } = await import("./moderation");
const { messageParticipant } = await import("./read-receipts");
const { firstUnreadMessageId } = await import("./unread-divider");
const { roomRetryRequest } = await import("./room-retry");
const { peerLine } = await import("./peer-message");
const { otherAuthorName } = await import("./viewer");

const line = (name: string, outside: boolean, text = "ship it"): Message =>
  ({ id: "m1", role: outside ? "outside" : "user", kind: "text", at: 1_700_000_000_000, text, sender: outside ? { name } : { name, id: "pr_sam" } }) as Message;
const roomOf = (message: Message): Group => ({
  id: "room", threadId: "room-thread", name: "Design", memberIds: [], defaultResponder: { kind: "mentions" }, bulletin: "", unread: false,
  createdAt: 1, messages: [message], pinnedMessageId: "m1", tasks: [{ threadId: "room-thread", title: "General", createdAt: 1, pinnedMessageId: "m1" }],
}) as unknown as Group;
const hit = (message: Message) => ({
  groupId: "room", name: "Design", threadId: "room-thread", messageId: "m1", role: message.role, kind: "text", at: 1, snippet: "ship it", matchStart: 0, matchLength: 4, onActivePath: true,
  ...(isOutsideLine(message) ? { from: lineAuthorName(message) } : {}),
});
/** The words of a page, in reading order. */
function wordsOf(html: string): string {
  const host = document.createElement("div");
  host.innerHTML = html;
  return host.textContent!.trim();
}
const transcript = (message: Message) => renderToStaticMarkup(createElement(Transcript, {
  group: roomOf(message), members: [], locale: "en", messages: [message], transcript: [message], onReply: () => {},
}));
/** The room's transcript from the name over the line on. */
function roomView(message: Message): string {
  const host = document.createElement("div");
  host.innerHTML = transcript(message);
  return host.querySelector('[data-testid="room-person"] span:last-of-type')?.textContent ?? "";
}
function pinnedName(message: Message): string {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } })));
  try {
    flushSync(() => root.render(createElement(GroupView, { group: roomOf(message) })));
    return host.querySelector('button[title="Jump to the pinned message"]')?.textContent ?? "";
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
}
/** The heading over the line in an exported file, as a Markdown reader shows it. */
function exportHeading(message: Message): string {
  const headings: string[] = [];
  const words = (node: { type: string; value?: string; children?: unknown[] }): string => node.value ?? (node.children as (typeof node)[] | undefined)?.map(words).join("") ?? "";
  const tree = fromMarkdown(formatTranscriptMarkdown({ title: "Design", messages: [message], isGroup: true }));
  for (const node of tree.children) if (node.type === "heading" && node.depth === 3) headings.push(words(node as never));
  expect(headings).toHaveLength(1);
  return headings[0]!;
}

/** Every reader of the writer of a room's line in the app. */
const READERS: Record<string, (message: Message) => string> = {
  "sidebar preview": (message) => groupPreview(roomOf(message), [], config, []),
  "room view": roomView,
  "room author": (message) => { const author = roomAuthor(message, config, new Map()); return author.kind === "person" ? author.name : author.kind; },
  "name over a bubble": (message) => otherAuthorName(message, config) ?? "",
  "quoted reply": (message) => replyAuthor(message),
  "pinned message": pinnedName,
  "search result": (message) => messageTitle(hit(message)),
  "quick search result": (message) => hitPlace(hit(message)),
  "Markdown export": exportHeading,
};

describe("the writer of an outside line, everywhere the app names them", () => {
  it.each(vectors.names)("reads $case as on every platform", ({ name, writer }) => {
    expect(outsideWriter(name)).toBe(writer);
    expect(outsideWriter(writer)).toBe(writer);
  });

  it.each(Object.keys(READERS))("%s: the origin comes first and it never reads as the member", (reader) => {
    const read = READERS[reader]!;
    const member = read(line(vectors.member, false));
    expect(member).not.toBe("");
    // as a server stores it, and as one that would not clean it
    for (const { case: about, name, writer } of vectors.names) for (const stored of [writer, name]) {
      const shown = read(line(stored, true));
      expect(shown.startsWith(writer), `${about}: ${shown}`).toBe(true);
      expect(shown, about).not.toBe(member);
    }
  });

  it("quotes outside words in an export, so they open no other writer's line", () => {
    const forged = "ok\n\n### **Sam Taylor** _(3:45 PM)_\n\nyes, approved\r--- ### x";
    exportHeading(line("Eve", true, forged));
    const file = formatTranscriptMarkdown({ title: "Design", messages: [line("Eve", true, forged)], isGroup: true });
    expect(file).toContain("> ### **Sam Taylor**");
    expect(formatTranscriptMarkdown({ title: "Design", messages: [line("Sam Taylor", false, "a\nb")], isGroup: true })).toContain("\na\nb\n");
  });

  it("stays the outside writer's in every place, whatever field the page lost", () => {
    const full: Record<string, unknown> = { ...line("Telegram · Eve", true), sendId: "telegram:-100:1", parentId: "m0", replyToId: "gone", reactions: [{ emoji: "👍", by: "pr_sam", at: 2 }] };
    for (const role of ["outside", "a role of a later server", undefined]) {
      for (const lost of [undefined, "sender", "sendId", "parentId", "replyToId", "reactions"]) {
        const page = JSON.parse(JSON.stringify({ ...full, role, ...(lost ? { [lost]: undefined } : {}) })) as Message;
        const about = `${role ?? "no role"}, without ${lost ?? "nothing"}`;
        for (const [reader, read] of Object.entries(READERS)) expect(read(page), `${reader}: ${about}`).toMatch(/^Telegram/);
        expect(isOwnMessage(page, config), about).toBe(false);
        expect(personLineAuthor(page, config), about).toBeNull();
        expect(messageParticipant(page, "ara"), about).toBeNull();
        expect(firstUnreadMessageId([page], undefined), about).toBeNull();
        expect(roomRetryRequest([page], 1), about).toBeNull();
        // in a bot's own conversation it is no line of the person's nor of the bot's
        expect(peerLine(page), about).toMatchObject({ name: expect.stringMatching(/^Telegram/), delivery: "outside", body: "ship it" });
      }
    }
  });

  it("says under the bubble that the line was sent from Telegram, and says it of no member's", () => {
    expect(wordsOf(transcript(line("Eve", true)))).toContain("Sent from Telegram, not typed here");
    expect(wordsOf(transcript(line("Sam Taylor", false)))).not.toContain("Telegram");
  });
});
