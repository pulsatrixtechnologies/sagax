import { describe, expect, it } from "vitest";
import { routineToggleForViewer, type RoutineToggleItem } from "../routines/routine-chat-events.ts";
import { createProjectMessages } from "./projectMessages.ts";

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

function projectWith(canSee: (routine: RoutineToggleItem) => boolean, hiddenRow: (message: Row) => boolean) {
  return createProjectMessages(() => ({
    privateRowHidden: (message: Row) => hiddenRow(message),
    routineToggleForApprovalViewer: (message: Row) => routineToggleForViewer(message, canSee),
    scopeApprovalMessage: (_threadId: string, message: Row) => message,
    markDeadThreadChip: (message: Row) => message,
    threadStillExists: () => true,
  }));
}

/** What the open conversation does: project the page, then walk parentId from the leaf.
 * The client module is loaded by a non-literal import so the server typecheck
 * does not pull the interface project into this program. */
async function shownIds(messages: Row[], leafId: string): Promise<string[]> {
  const client = await import("../../src/state/store/model.ts" as string);
  const shown = client.visibleMessages({ messages, activeLeafId: leafId }) as Array<{ id: string }>;
  return shown.map((message) => message.id);
}

describe("projectMessages keeps history when a row is withheld", () => {
  it("keeps every earlier row when a routine line is not for this person", async () => {
    const hidden = row("switch", "before", {
      kind: "routines",
      text: "Disabled 1 routine",
      routineToggle: { action: "disabled", turnKey: "turn-1", routines: [{ id: "r-other", name: "Invoice check" }] },
    });
    const messages = [
      row("root", null, { role: "user", text: "Show the work" }),
      row("side", "root", { text: "Other branch" }),
      row("before", "root", { text: "Still here" }),
      hidden,
      row("after", "switch", { text: "Next reply" }),
    ];
    const project = projectWith(() => false, () => false);
    const projected = project("thread-1", messages, viewer) as Row[];

    expect(hidden.parentId).toBe("before");
    expect(messages.find((message) => message.id === "after")?.parentId).toBe("switch");
    expect(JSON.stringify(projected)).not.toContain("Invoice check");
    expect(JSON.stringify(projected)).not.toContain("Disabled 1 routine");
    expect(projected.find((message) => message.id === "before")).toBe(messages[2]);
    expect(projected.find((message) => message.id === "after")?.parentId).toBe("before");
    expect(projected.find((message) => message.id === "side")?.parentId).toBe("root");
    expect(await shownIds(projected, "after")).toEqual(["root", "before", "after"]);
  });

  it("keeps history when a routine is turned on and off in the same turn", async () => {
    const empty = row("switch", "before", {
      kind: "routines",
      text: "Disabled 0 routines",
      routineToggle: { action: "disabled", turnKey: "turn-1", routines: [] },
    });
    const messages = [
      row("root", null, { text: "Hello" }),
      row("before", "root"),
      empty,
      row("middle", "switch"),
      row("after", "middle"),
    ];
    const project = projectWith(() => true, () => false);
    const projected = project("thread-1", messages, viewer) as Row[];

    expect(projected.map((message) => message.id)).toEqual(["root", "before", "middle", "after"]);
    expect(projected.find((message) => message.id === "middle")?.parentId).toBe("before");
    expect(await shownIds(projected, "after")).toEqual(["root", "before", "middle", "after"]);
  });

  it("skips a run of withheld rows and still omits them", async () => {
    const messages = [
      row("root", null),
      row("first", "root", { privateRow: true, text: "Private access note" }),
      row("second", "first", { privateRow: true, text: "Second private note" }),
      row("after", "second", { text: "Visible reply" }),
    ];
    const project = projectWith(() => false, (message) => message.privateRow === true);
    const projected = project("thread-1", messages, viewer) as Row[];

    expect(JSON.stringify(projected)).not.toContain("Private access note");
    expect(JSON.stringify(projected)).not.toContain("Second private note");
    expect(projected.find((message) => message.id === "after")?.parentId).toBe("root");
    expect(await shownIds(projected, "after")).toEqual(["root", "after"]);
  });

  it("keeps a routine line the person may partly see, without the other names", async () => {
    const messages = [
      row("root", null, { text: "Hello" }),
      row("switch", "root", {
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
      row("after", "switch", { text: "Next reply" }),
    ];
    const project = projectWith((routine) => routine.id === "mine", () => false);
    const projected = project("thread-1", messages, viewer) as Row[];
    const line = projected.find((message) => message.id === "switch");

    expect(line?.routineToggle?.routines.map((routine) => routine.name)).toEqual(["Morning summary"]);
    expect(JSON.stringify(projected)).not.toContain("Invoice check");
    expect(line?.parentId).toBe("root");
    expect(await shownIds(projected, "after")).toEqual(["root", "switch", "after"]);
  });

  it("leaves a page boundary parent in place when the withheld row's parent is outside the page", async () => {
    const messages = [
      row("before", "outside"),
      row("switch", "before", { kind: "routines", text: "Disabled 1 routine", routineToggle: { action: "disabled", turnKey: "t", routines: [{ id: "r", name: "Invoice check" }] } }),
      row("after", "switch"),
    ];
    const project = projectWith(() => false, () => false);
    const projected = project("thread-1", messages, viewer) as Row[];

    expect(projected.map((message) => message.id)).toEqual(["before", "after"]);
    expect(projected.find((message) => message.id === "after")?.parentId).toBe("before");
    expect(projected.find((message) => message.id === "before")?.parentId).toBe("outside");
    expect(await shownIds(projected, "after")).toEqual(["before", "after"]);
  });

  it("returns the same array when nothing is withheld", () => {
    const messages = [row("root", null), row("after", "root")];
    const project = projectWith(() => true, () => false);
    expect(project("thread-1", messages, viewer)).toBe(messages);
  });
});
