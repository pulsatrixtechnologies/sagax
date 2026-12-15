// @vitest-environment happy-dom
// The "@" list of the message bar in a room (Refs #5722): typing "@a" offers
// the "@all" row, which notifies every person in a room whose owner lets it,
// and "@every" finds the "@everyone" row. Both rows stay offered whatever
// the room's setting, so the @all row the room shows keeps its own count.
import { act, createElement, useRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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

const { StoreProvider } = await import("@/state/store");
const { setLocale } = await import("@/lib/i18n");
const { useComposerCommands } = await import("./useComposerCommands");

const room = { id: "room-1", name: "Team", humanIds: ["pr_alice", "pr_bob"], messages: [] } as unknown as Group;
const bot = { id: "bot-1", name: "Helper", title: "Assistant", threadId: "bot-1:main" } as unknown as Bot;
const noop = () => {};
// The viewer is Alice, so the "@" list shows the room's people but her.
const config = { features: {}, browserEngine: { kind: "engine" }, viewer: { principalId: "pr_alice" } } as unknown as ConfigStatus;

/** The names the composer's "@" list offers for `text`, in a room with the
 * given `mentionAll` setting. */
function offeredNames(text: string, mentionAll: boolean): string[] {
  const names: string[] = [];
  function Shell() {
    const inputRef = useRef<HTMLTextAreaElement>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const commands = useComposerCommands({
      text, caret: text.length, setCaret: noop, editText: noop, setChannelMode: noop,
      bot, group: { ...room, mentionAll } as Group, members: [bot], storeBots: [bot], config,
      instances: [], routines: [], ownerOrAdmin: true, remoteClient: false,
      threadId: bot.threadId, draftId: `bot:${bot.id}:${bot.threadId}`, api: (() => Promise.resolve({})) as never,
      dispatch: noop as (action: Action) => void,
      dismissedAt: null, setDismissedAt: noop, dismissedSlashAt: null, setDismissedSlashAt: noop,
      inputRef, mentionListRef: listRef, commandListRef: listRef,
    });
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
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => { root.unmount(); });
  host.remove();
});

describe("the room composer's @ list (Refs #5722)", () => {
  it("offers the @all row in a room that lets it notify the people", () => {
    expect(offeredNames("@a", true)).toContain("all");
  });

  it("keeps offering the @all row whatever the room's mentionAll setting", () => {
    expect(offeredNames("@a", true)).toContain("all");
    expect(offeredNames("@a", false)).toContain("all");
  });

  it("offers the @everyone row and the people of the room but the viewer", () => {
    const names = offeredNames("@", true);
    expect(names).toContain("everyone");
    expect(names).toContain("Bob Tremblay");
    expect(names).not.toContain("Alice Viewer");
  });
});