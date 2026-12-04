// A folder across the person's bots (#6181): which routines and bots an action reaches, and the names to choose from.
import { describe, expect, it } from "vitest";

import type { Routine } from "@/lib/routines";
import { folderReach, ownsRoutine, personFolders } from "./routine-folders-across-bots";

const routine = (id: string, botId: string, extra: Partial<Routine> = {}) => ({ id, botId, name: id, canEdit: true, ...extra }) as Routine;
const bots = [{ id: "ada" }, { id: "nimbus" }];
const routines = [
  routine("1", "ada", { folder: "Reports" }),
  routine("2", "nimbus", { folder: "reports" }),
  routine("3", "ada"),
  routine("4", "ada", { folder: "Clients", canEdit: false }),
  routine("5", "ghost", { folder: "Reports" }),
  routine("6", "nimbus", { folder: "Shared", owner: { id: "pr_other", name: "Lee" } }),
];
const own = (entry: Routine) => ownsRoutine(entry, bots, "pr_me");

describe("a folder across the person's bots", () => {
  it("a routine is the person's own when they may edit it, its bot is theirs and no one else owns it", () => {
    expect(routines.filter(own).map((entry) => entry.id)).toEqual(["1", "2", "3"]);
  });
  it("reaches every own routine of the folder, whatever its case, and every bot that has the folder (an empty one too)", () => {
    expect(folderReach("Reports", routines, bots, {}, own)).toEqual({ scope: [routines[0], routines[1]], botIds: ["ada", "nimbus"] });
    expect(folderReach("Archive", routines, bots, { nimbus: ["Archive"] }, own)).toEqual({ scope: [], botIds: ["nimbus"] });
  });
  it("lists each folder once: the bots' own lists first, then any a routine names; never another person's", () => {
    expect(personFolders(routines, bots, { ada: ["Clients", "Reports"], nimbus: ["Reports", "Archive"] }, own)).toEqual(["Clients", "Reports", "Archive"]);
    expect(personFolders(routines, bots, undefined, own)).toEqual(["Reports"]);
  });
});
