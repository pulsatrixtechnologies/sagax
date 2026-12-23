import { describe, expect, it } from "vitest";
import { routineToggleForViewer, type RoutineToggleItem } from "../routines/routine-chat-events.ts";
import { createProjectMessages } from "./projectMessages.ts";
import { createScopeChannelApproval } from "./scopeChannelApproval.ts";

const viewer = { userId: "person-1", deviceId: null };

type Row = {
  id: string;
  role: "bot" | "user";
  kind: "text" | "routines" | "access";
  text: string;
  at: number;
  parentId?: string | null;
  privateRow?: boolean;
  routineToggle?: { action: "enabled" | "disabled"; turnKey: string; routines: RoutineToggleItem[] };
};

function row(id: string, parentId: string | null, over: Partial<Row> = {}): Row {
  return { id, role: "bot", kind: "text", text: id, at: id.length, parentId, ...over };
}

function hiddenRoutine(id: string, parentId: string | null): Row {
  return row(id, parentId, {
    kind: "routines",
    text: "Disabled 1 routine",
    routineToggle: { action: "disabled", turnKey: "turn-1", routines: [{ id: "r-other", name: "Invoice check" }] },
  });
}

function scopeWith(input: {
  stored: Row[];
  canSee?: (routine: RoutineToggleItem) => boolean;
  scopeApproval?: (threadId: string, message: Row) => Row;
  lookups?: { calls: number };
}) {
  const lookups = input.lookups ?? { calls: 0 };
  const canSee = input.canSee ?? (() => false);
  const host: Record<string, unknown> = {
    privateRowHidden: (message: Row) => message.privateRow === true,
    routineToggleForApprovalViewer: (message: Row) => routineToggleForViewer(message, canSee),
    scopeApprovalMessage: input.scopeApproval ?? ((_threadId: string, message: Row) => message),
    markDeadThreadChip: (message: Row) => message,
    threadStillExists: () => true,
    store: {
      messageById: (threadId: string, messageId: string) => {
        lookups.calls += 1;
        expect(threadId).toBe("thread-1");
        return input.stored.find((message) => message.id === messageId) ?? null;
      },
    },
  };
  host.projectMessages = createProjectMessages(() => host);
  return createScopeChannelApproval(() => host);
}

describe("a live frame keeps history when its parent row is withheld", () => {
  it("points the next row at the last visible ancestor and does not copy the withheld line", () => {
    const stored = [
      row("before", "root", { text: "Still here" }),
      hiddenRoutine("switch", "before"),
    ];
    const message = row("after", "switch", { text: "Next reply" });
    const lookups = { calls: 0 };
    const scope = scopeWith({ stored, lookups });
    const result = scope({ kind: "message", threadId: "thread-1", message }, viewer);

    expect(message.parentId).toBe("switch");
    expect(result.action).toBe("replace");
    const sent = result.payload.message as Row;
    expect(sent.parentId).toBe("before");
    expect(sent.text).toBe("Next reply");
    expect(JSON.stringify(result)).not.toContain("Invoice check");
    expect(JSON.stringify(result)).not.toContain("Disabled 1 routine");
    expect(lookups.calls).toBe(2);
  });

  it("drops the withheld row itself and does not read the transcript for it", () => {
    const withheld = hiddenRoutine("switch", "before");
    const lookups = { calls: 0 };
    const scope = scopeWith({ stored: [row("before", null), withheld], lookups });
    const result = scope({ kind: "message", threadId: "thread-1", message: withheld }, viewer);

    expect(result).toEqual({ action: "drop" });
    expect(JSON.stringify(result)).not.toContain("Invoice check");
    expect(lookups.calls).toBe(0);
    expect(withheld.parentId).toBe("before");
  });

  it("leaves a row whose parent is visible unchanged", () => {
    const message = row("after", "before", { text: "Next reply" });
    const lookups = { calls: 0 };
    const scope = scopeWith({ stored: [row("before", null, { text: "Still here" })], lookups });
    const result = scope({ kind: "message", threadId: "thread-1", message }, viewer);

    expect(result).toEqual({ action: "same" });
    expect(lookups.calls).toBe(1);
    expect(message.parentId).toBe("before");
  });

  it("keeps an approval rewrite and still skips the withheld parent", () => {
    const message = row("after", "switch", { text: "Next reply" });
    const scope = scopeWith({
      stored: [row("before", null, { text: "Still here" }), hiddenRoutine("switch", "before")],
      scopeApproval: (_threadId, current) => ({ ...current, text: `${current.text} noted` }),
    });
    const result = scope({ kind: "message.patch", threadId: "thread-1", message }, viewer);

    expect(result.action).toBe("replace");
    const sent = result.payload.message as Row;
    expect(sent.text).toBe("Next reply noted");
    expect(sent.parentId).toBe("before");
    expect(message.text).toBe("Next reply");
    expect(message.parentId).toBe("switch");
    expect(JSON.stringify(result)).not.toContain("Invoice check");
  });

  it("keeps a partly visible routine line, and does not skip it", () => {
    const stored = [
      row("secret", "root", { privateRow: true, text: "Private access note" }),
      row("switch", "secret", {
        kind: "routines",
        text: "Disabled 2 routines",
        routineToggle: {
          action: "disabled",
          turnKey: "turn-1",
          routines: [
            { id: "mine", name: "Morning summary" },
            { id: "theirs", name: "Invoice check" },
          ],
        },
      }),
    ];
    const scope = scopeWith({ stored, canSee: (routine) => routine.id === "mine" });
    const partial = scope({ kind: "message", threadId: "thread-1", message: stored[1] }, viewer);
    const child = row("after", "switch", { text: "Next reply" });
    const followed = scope({ kind: "message", threadId: "thread-1", message: child }, viewer);

    expect(partial.action).toBe("replace");
    const sent = partial.payload.message as Row;
    expect(sent.parentId).toBe("root");
    expect(JSON.stringify(sent)).toContain("Morning summary");
    expect(JSON.stringify(sent)).not.toContain("Invoice check");
    expect(JSON.stringify(sent)).not.toContain("Private access note");
    expect(stored[1].parentId).toBe("secret");
    expect(followed).toEqual({ action: "same" });
    expect(child.parentId).toBe("switch");
  });

  it("does not look up a parent when the row has none, and does not require a store", () => {
    const message = row("after", null, { text: "Next reply" });
    const lookups = { calls: 0 };
    const withStore = scopeWith({ stored: [], lookups });
    expect(withStore({ kind: "message", threadId: "thread-1", message }, viewer)).toEqual({ action: "same" });
    expect(lookups.calls).toBe(0);

    const bare = createScopeChannelApproval(() => ({
      privateRowHidden: () => false,
      routineToggleForApprovalViewer: (current: Row) => current,
      scopeApprovalMessage: (_threadId: string, current: Row) => current,
    }));
    expect(bare({ kind: "message", threadId: "thread-1", message: row("later", "missing") }, viewer)).toEqual({ action: "same" });
  });

  it("ends a parent cycle as no parent instead of keeping a withheld id", () => {
    const first = hiddenRoutine("first", "second");
    const second = hiddenRoutine("second", "first");
    const message = row("after", "first", { text: "Next reply" });
    const scope = scopeWith({ stored: [first, second] });
    const result = scope({ kind: "message", threadId: "thread-1", message }, viewer);

    expect(result.action).toBe("replace");
    expect((result.payload.message as Row).parentId).toBeNull();
    expect(JSON.stringify(result)).not.toContain("Invoice check");
    expect(message.parentId).toBe("first");
  });

  it("reads the parent chain through the store's method on its own receiver", () => {
    // The real Store.messageById is a method that reads `this.threads`; a
    // detached copy of it would run with `this` undefined and throw on
    // every message frame (#10275).
    const stored = [row("before", null, { text: "Still here" }), hiddenRoutine("switch", "before")];
    const message = row("after", "switch", { text: "Next reply" });
    const store = {
      threads: new Map<string, { messages: Row[] }>([["thread-1", { messages: stored }]]),
      messageById(threadId: string, messageId: string) {
        return this.threads.get(threadId)?.messages.find((row) => row.id === messageId) ?? null;
      },
    };
    const host: Record<string, unknown> = {
      privateRowHidden: (row: Row) => row.privateRow === true,
      routineToggleForApprovalViewer: (row: Row) => routineToggleForViewer(row, () => false),
      scopeApprovalMessage: (_threadId: string, row: Row) => row,
      store,
    };
    const scope = createScopeChannelApproval(() => host);
    const result = scope({ kind: "message", threadId: "thread-1", message }, viewer);

    expect(result.action).toBe("replace");
    expect((result.payload.message as Row).parentId).toBe("before");
  });

  it("relinks a group frame through the same page projection", () => {
    const messages = [
      row("before", "root", { text: "Still here" }),
      hiddenRoutine("switch", "before"),
      row("after", "switch", { text: "Next reply" }),
      row("side", "root", { text: "Other branch" }),
    ];
    const scope = scopeWith({ stored: [] });
    const result = scope({ kind: "group", group: { threadId: "thread-1", messages } }, viewer);

    expect(result.action).toBe("replace");
    const sent = result.payload.group.messages as Row[];
    expect(sent.map((message) => message.id)).toEqual(["before", "after", "side"]);
    expect(sent.find((message) => message.id === "after")?.parentId).toBe("before");
    expect(sent.find((message) => message.id === "side")?.parentId).toBe("root");
    expect(messages[2].parentId).toBe("switch");
    expect(JSON.stringify(sent)).not.toContain("Invoice check");
  });

  it("reads a class-method store through its receiver, never detached", () => {
    // The real Store#messageById reads this.threads: a detached lookup threw
    // mid-broadcast and cut every live frame off from the renderers (#10274).
    class Threads {
      readonly rows = new Map<string, Row>([["before", row("before", "root")]]);
      messageById(threadId: string, messageId: string): Row | null {
        if (threadId !== "thread-1") throw new Error("wrong thread");
        return this.rows.get(messageId) ?? null;
      }
    }
    const host: Record<string, unknown> = {
      privateRowHidden: (message: Row) => message.privateRow === true,
      routineToggleForApprovalViewer: (message: Row) => routineToggleForViewer(message, () => false),
      scopeApprovalMessage: (_threadId: string, message: Row) => message,
      store: new Threads(),
    };
    const scope = createScopeChannelApproval(() => host);
    const message = row("after", "before", { text: "Next reply" });
    expect(scope({ kind: "message", threadId: "thread-1", message }, viewer)).toEqual({ action: "same" });
  });
});
