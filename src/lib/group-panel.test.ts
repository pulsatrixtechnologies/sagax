import { describe, expect, it } from "vitest";

import type { Group } from "@/state/store";
import type { Routine } from "@/lib/routines";
import { GROUP_PANEL_HIDDEN_TABS, groupLeadBotId, groupRoutines, groupSuggestions, groupThreadIds, leadResponder, roomLeadBotId, roomLeadLeft, showsRoomPlan, visibleGroupPanelTabs } from "./group-panel";

const members = [{ id: "osprey" }, { id: "wren" }];
const room = (defaultResponder: Group["defaultResponder"]) => ({ defaultResponder }) as Pick<Group, "defaultResponder">;

describe("group panel tabs", () => {
  it("orders Details, Members, Library with no Advanced and no Computer tab", () => {
    // Instructions and Memory are hidden for now; Computer is a Details
    // section, as on a bot (GROUP_PANEL_HIDDEN_TABS).
    expect(visibleGroupPanelTabs({ advanced: true, hasComputer: true })).toEqual(["details", "members", "library"]);
    expect(GROUP_PANEL_HIDDEN_TABS).toEqual(new Set(["instructions", "memory", "computer"]));
  });

  it("drops Computer in Simple or when no bot of the viewer works anywhere", () => {
    expect(visibleGroupPanelTabs({ advanced: false, hasComputer: true })).not.toContain("computer");
    expect(visibleGroupPanelTabs({ advanced: true, hasComputer: false })).not.toContain("computer");
  });

  it("shows the room plan on Details, the tab opening a room already reaches", () => {
    expect(showsRoomPlan("details")).toBe(true);
    expect(showsRoomPlan("instructions")).toBe(false);
    expect(showsRoomPlan("memory")).toBe(false);
    expect(visibleGroupPanelTabs({ advanced: true, hasComputer: true })).toContain("details");
    expect(GROUP_PANEL_HIDDEN_TABS.has("instructions")).toBe(true);
  });
});

describe("group routines", () => {
  const group = { id: "ops", threadId: "t-open", tasks: [{ threadId: "t-old", title: "Older", createdAt: 1 }] } as Pick<Group, "id" | "threadId" | "tasks">;
  it("keeps the team goals and the routines that post in any of its conversations", () => {
    const routines = [
      { id: "goal", groupId: "ops" },
      { id: "posts", resultsThreadId: "t-old" },
      { id: "other", groupId: "elsewhere" },
      { id: "plain" },
    ] as Routine[];
    expect(groupRoutines(routines, group).map((routine) => routine.id)).toEqual(["goal", "posts"]);
    expect([...groupThreadIds(group)].sort()).toEqual(["t-old", "t-open"]);
  });
});

describe("group lead", () => {
  it("reads the lead, or an Auto room's fallback, and none for everyone or mentions", () => {
    expect(groupLeadBotId(room({ kind: "member", botId: "wren" }), members)).toBe("wren");
    expect(groupLeadBotId(room({ kind: "auto", fallbackBotId: "wren" }), members)).toBe("wren");
    expect(groupLeadBotId(room({ kind: "auto" }), members)).toBe("osprey");
    expect(groupLeadBotId(room({ kind: "everyone" }), members)).toBeUndefined();
  });

  it("keeps Auto when the lead changes, else answers through the new lead", () => {
    expect(leadResponder(room({ kind: "auto" }), members, "wren")).toEqual({ kind: "auto", fallbackBotId: "wren" });
    expect(leadResponder(room({ kind: "member", botId: "osprey" }), members, "wren")).toEqual({ kind: "member", botId: "wren" });
    expect(leadResponder(room({ kind: "mentions" }), members, "wren")).toEqual({ kind: "member", botId: "wren" });
  });

  it("reads the recorded lead when it is still a member, else the responder's lead", () => {
    const lead = (recorded?: string) => ({ leadBotId: recorded }) as Pick<Group, "leadBotId">;
    // A room the person set to "everyone" still names its lead: the record
    // wins over the responder, which no longer carries one.
    expect(roomLeadBotId({ ...lead("wren"), defaultResponder: { kind: "everyone" } }, members)).toBe("wren");
    // A lead who left the room is not shown as one any more.
    const gone = [{ id: "wren" }, { id: "sparrow" }];
    expect(roomLeadBotId({ ...lead("osprey"), defaultResponder: { kind: "everyone" } }, gone)).toBeUndefined();
    // A room with no record falls back to the responder's lead (older rooms).
    expect(roomLeadBotId({ ...lead(undefined), defaultResponder: { kind: "member", botId: "wren" } }, members)).toBe("wren");
    expect(roomLeadBotId({ ...lead(undefined), defaultResponder: { kind: "auto", fallbackBotId: "wren" } }, members)).toBe("wren");
    // A lead who left: the bot the routing now answers through is shown.
    expect(roomLeadBotId({ ...lead("osprey"), defaultResponder: { kind: "member", botId: "wren" } }, gone)).toBe("wren");
  });

  it("flags a room only when its recorded or routed lead left (#5898)", () => {
    const room = (leadBotId: string | undefined, memberIds: string[]) => ({ leadBotId, memberIds }) as Pick<Group, "leadBotId" | "memberIds">;
    expect(roomLeadLeft(room("osprey", ["wren"]))).toBe(true);
    expect(roomLeadLeft(room("osprey", ["osprey", "wren"]))).toBe(false);
    // A room from before the record (everyone or mentions) never had one to lose.
    expect(roomLeadLeft(room(undefined, ["osprey", "wren"]))).toBe(false);
    expect(roomLeadLeft(room(undefined, []))).toBe(false);
  });
});

describe("group suggestions", () => {
  const base = { bulletin: "", botCount: 1, routineCount: 0, canEdit: true, canAddBot: true, canAddRoutine: true };
  it("suggests a second bot and a team goal (instructions while their tab is hidden: none)", () => {
    expect(groupSuggestions(base).map((item) => item.action)).toEqual(["members", "routine"]);
  });

  it("suggests nothing the viewer cannot do or that is already done", () => {
    expect(groupSuggestions({ ...base, bulletin: "Be brief.", botCount: 2, routineCount: 1 })).toEqual([]);
    expect(groupSuggestions({ ...base, canEdit: false, canAddBot: false, canAddRoutine: false })).toEqual([]);
  });
});
