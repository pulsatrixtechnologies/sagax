// @vitest-environment happy-dom
// The "@" list of the message bar in a room (Refs #5722): in a room whose
// owner lets it notify the people, typing "@a" offers the "@all" row that
// notifies every person, and "@every" finds the "@everyone" row. Both rows
// reach the "@" list as they are: the @all row keeps its own count line.
import { act, createElement, useRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { renderToStaticMarkup } from "react-dom/server";
import { ComposerMentionMenu } from "./ComposerMentionMenu";
import { setShowThreads } from "@/lib/thread-preferences";
import type { Action, Bot, ConfigStatus, Group } from "@/state/store";
import type { OrgDirectoryPerson } from "@/lib/perspicax-org";
import type { MentionChoice } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const directory: Record<string, OrgDirectoryPerson> = {
  pr_alice: { principalId: "pr_alice", name: "Alice Viewer", login: "alice", role: "member", disabled: false },
  pr_bob: { principalId: "pr_bob", name: "Bob Tremblay", login: "bob", role: "member", disabled: false },
};

vi.mock("@/lib/perspicax-org", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/perspicax-org")>(),
  useOrgPeople: () => new Map(Object.entries(directory)),
}));
vi.mock("@/lib/use-mention-apps", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/use-mention-apps")>(),
  useMentionApps: () => [],
}));

const files = [
  { id: "1", threadId: "bot-1:main", name: "Plan A.pdf", at: 10, available: true },
  { id: "2", threadId: "bot-1:main", name: "Plan B.pdf", at: 30, available: true },
  { id: "3", threadId: "bot-1:main", name: "Plan C.pdf", at: 20, available: true },
  { id: "4", threadId: "bot-1:main", name: "Plan.png", at: 40, available: true },
];
const mentionFiles = vi.hoisted(() => vi.fn());
vi.mock("@/lib/thread-file-links", async (original) => ({
  ...await original<typeof import("@/lib/thread-file-links")>(),
  useMentionFiles: mentionFiles,
}));

const { StoreProvider } = await import("@/state/store");
const { setLocale } = await import("@/lib/i18n");
const { useComposerCommands } = await import("./useComposerCommands");

const room = { id: "room-1", name: "Team", humanIds: ["pr_alice", "pr_bob"], messages: [] } as unknown as Group;
const bot = { id: "bot-1", name: "Helper", title: "Assistant", threadId: "bot-1:main" } as unknown as Bot;
const noop = () => {};
const editText = vi.fn();
let commandsForTest: ReturnType<typeof useComposerCommands>;
// The viewer is Alice, so the "@" list shows the room's people but her.
const config = { features: {}, browserEngine: { kind: "engine" }, viewer: { principalId: "pr_alice" } } as unknown as ConfigStatus;

/** The names the composer's "@" list offers for `text`, in a room with the
 * given `mentionAll` setting. */
function offeredNames(text: string, mentionAll: boolean, roomMembers: Bot[] = [bot], alone?: Bot): string[] {
  const names: string[] = [];
  function Shell() {
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const commands = useComposerCommands({
      text, caret: text.length, setCaret: noop, editText, setChannelMode: noop,
      ...(alone ? { bot: alone } : { bot: roomMembers[0] ?? bot, group: { ...room, mentionAll } as Group, members: roomMembers }), storeBots: roomMembers, config,
      instances: [], routines: [], ownerOrAdmin: true, remoteClient: false,
      threadId: bot.threadId, draftId: `bot:${bot.id}:${bot.threadId}`, api: (() => Promise.resolve({})) as never,
      dispatch: noop as (action: Action) => void,
      dismissedAt: null, setDismissedAt: noop, dismissedSlashAt: null, setDismissedSlashAt: noop,
      inputRef, mentionListRef: listRef, commandListRef: listRef,
    });
    commandsForTest = commands;
    names.push(...commands.candidates.map((choice: MentionChoice) => choice.name));
    return createElement("div", null);
  }
  act(() => { root.render(createElement(StoreProvider, null, createElement(Shell) as ReactNode)); });
  return names;
}

let host: HTMLDivElement;
let root: Root;

beforeAll(() => { setLocale("en"); });

beforeEach(() => {
  mentionFiles.mockReturnValue([]);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => { root.unmount(); });
  host.remove();
});

describe("the room composer's @ list (Refs #5722)", () => {
  const earlier = Array.from({ length: 11 }, (_, i) => ({ threadId: `old-${i}`, title: `Topic ${i}`, createdAt: i + 1 }));
  const many = { ...bot, tasks: [...earlier, { threadId: bot.threadId, title: "Today", createdAt: 12 }] };

  it("omits the document scope for a bot alone", () => {
    expect(offeredNames("@Nov", false, [{ ...bot, id: "nova", name: "Nova" }], many)).toContain("Nova");
    expect(commandsForTest.documentTopicLimit).toBeUndefined();
  });

  it("keeps a scoped search open with no selectable matches", () => {
    expect(offeredNames("@Ancien", false, [], many)).toEqual([]);
    expect(commandsForTest.mentionPickerOpen).toBe(true);
    offeredNames("@Ancien", false, [], bot);
    expect(commandsForTest.mentionPickerOpen).toBe(false);
  });

  function menu() {
    return renderToStaticMarkup(createElement(ComposerMentionMenu, {
      listRef: { current: null }, candidates: [{ id: "doc", documentId: "1", name: "Plan.pdf" }],
      documentTopicLimit: 10, highlight: 0, roomPeopleCount: 0, mentionEveryoneCount: 0,
      onPick: noop, onHighlight: noop,
    }));
  }

  it("keeps the scope outside the scrolling options", () => {
    host.innerHTML = menu();
    const list = host.querySelector('[role="listbox"]')!;
    expect(host.textContent).toContain("Documents from");
    expect(list.textContent).not.toContain("Documents from");
  });

  it("specifies recency in French", () => {
    setLocale("fr");
    try {
      expect(menu()).toContain("10 sujets précédents les plus récents");
    } finally {
      setLocale("en");
    }
  });

  it("reads only the newest ten earlier topics", () => {
    offeredNames("@plan", false, [], many);
    expect(mentionFiles).toHaveBeenLastCalledWith([bot.threadId, ...earlier.slice(1).reverse().map(task => task.threadId)]);
  });

  it("shows the document scope only when older topics were omitted", () => {
    offeredNames("@plan", false, [], many);
    expect(commandsForTest.documentTopicLimit).toBe(10);
    offeredNames("@plan", false, [], { ...many, tasks: many.tasks.slice(1) });
    expect(commandsForTest.documentTopicLimit).toBeUndefined();
  });

  it("never requests a room member's earlier documents in a room", () => {
    offeredNames("@plan", false, [many]);
    expect(mentionFiles).toHaveBeenLastCalledWith([bot.threadId]);
  });

  it("distinguishes equal document names by their source topic", () => {
    mentionFiles.mockReturnValue([files[0], { ...files[0], threadId: "old-10", at: 1 }]);
    offeredNames("@plan", false, [], many);
    expect(commandsForTest.candidates).toMatchObject([
      { name: "Plan A.pdf", documentTopic: "Today" },
      { name: "Plan A.pdf", documentTopic: "Topic 10" },
    ]);
  });

  it("lists matching thread documents newest first", () => {
    mentionFiles.mockReturnValue(files);
    expect([...new Set(offeredNames("@plan", true))]).toEqual(["Plan B.pdf", "Plan C.pdf", "Plan A.pdf"]);
    expect(mentionFiles).toHaveBeenCalledWith([bot.threadId]);
  });

  it("inserts a link to the selected document in this thread", () => {
    mentionFiles.mockReturnValue(files);
    offeredNames("Read @plan", true);
    act(() => commandsForTest.pickMention(commandsForTest.candidates[0]!));
    expect(editText).toHaveBeenLastCalledWith("Read [Plan B.pdf](/api/threads/bot-1%3Amain/files/2) ");
  });

  // #10223: a document shown higher in the same conversation, in an earlier topic
  it("offers the documents of the bot's earlier topics with one conversation, each linked in its own topic", () => {
    mentionFiles.mockImplementation((ids: string[]) => ids.includes("bot-1:first") ? [{ id: "9", threadId: "bot-1:first", name: "Plan Z.pdf", at: 5, available: true }] : []);
    const talked = { ...bot, tasks: [
      { threadId: "bot-1:first", title: "First", createdAt: 1, updatedAt: 2 },
      { threadId: "bot-1:run", title: "Run", createdAt: 2, updatedAt: 2, routineRunId: "r" },
      { threadId: bot.threadId, title: "Now", createdAt: 3, updatedAt: 4 },
    ] } as unknown as Bot;
    expect(offeredNames("Read @plan", false, [], talked)).toContain("Plan Z.pdf");
    expect(mentionFiles).toHaveBeenLastCalledWith([bot.threadId, "bot-1:first"]);
    act(() => commandsForTest.pickMention(commandsForTest.candidates[0]!));
    expect(editText).toHaveBeenLastCalledWith("Read [Plan Z.pdf](/api/threads/bot-1%3Afirst/files/9) ");
    // threads shown: each thread is its own conversation
    act(() => { setShowThreads(true); });
    expect(offeredNames("Read @plan", false, [], talked)).toEqual([]);
    act(() => { setShowThreads(false); });
  });

  it("offers the @all row in a room that lets it notify the people", () => {
    expect(offeredNames("@a", true)).toContain("all");
  });

  it("offers the @all row as the @all tag, to the room that allows it", () => {
    expect(offeredNames("@all", true).filter((name, index, all) => all.indexOf(name) === index)).toEqual(["all"]);
  });

  it("offers the @everyone row and the people of the room but the viewer", () => {
    const names = offeredNames("@", true);
    expect(names).toContain("everyone");
    expect(names).toContain("Bob Tremblay");
    expect(names).not.toContain("Alice Viewer");
  });

  // Refs #5722 (mockup A): the viewer's own team joins the list as one row
  // after the bots, and another person's team of the same name never shows.
  it("offers the viewer's team after the bots, and not another person's", () => {
    const shared = [
      { ...bot, id: "ana-1", name: "Vesta", section: "Ventes", ownerUserId: "pr_alice" },
      { ...bot, id: "ana-2", name: "Nova", section: "Ventes", ownerUserId: "pr_alice" },
      { ...bot, id: "ben-1", name: "Birch", section: "Ventes", ownerUserId: "pr_bob" },
      { ...bot, id: "solo", name: "Solo" },
    ] as Bot[];
    expect([...new Set(offeredNames("@", true, shared))]).toEqual(["everyone", "all", "Vesta", "Nova", "Birch", "Solo", "Ventes", "Bob Tremblay"]);
    expect([...new Set(offeredNames("@Ve", true, shared))]).toEqual(["everyone", "Vesta", "Ventes"]);
  });
});