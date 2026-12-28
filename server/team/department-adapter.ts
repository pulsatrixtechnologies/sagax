import { fitsPreference, parsePersonalSections, PERSONAL_SECTIONS_KEY, seedPersonalSections, serializePersonalSections } from "../../shared/personal-sections.ts";
import { MAX_PREFERENCE_VALUE, SIDEBAR_SECTION_ORDER_KEY } from "../../shared/user-preferences.ts";
import type { TeamComputers } from "../computer/team-computers.ts";
import type { UserPreferenceStore } from "../people/user-preferences.ts";
import type { BotRecord, Store } from "../store.ts";
import type { Departments } from "./department-plan.ts";

/** On an organization server departments are the person's sidebar folders.
 * Changing one must never rename a shared channel or change its grants. */
export function createDepartmentAdapter(deps: {
  store: Store;
  computers: TeamComputers;
  preferences?: Pick<UserPreferenceStore, "get" | "merge">;
  owner(bot: BotRecord): string;
  teams(owner: string): string[];
  settled: NonNullable<Departments["settled"]>;
}): Departments {
  const { store, computers, preferences } = deps;
  if (!preferences) return {
    read: () => store.soloDepartments(computers),
    write: (_, next, renames) => store.saveSoloDepartments(next, renames, computers),
    settled: deps.settled,
  };
  return {
    read(chief) {
      const owner = deps.owner(chief);
      const prefs = preferences.get(owner).preferences;
      const personal = parsePersonalSections(prefs[PERSONAL_SECTIONS_KEY]) ?? seedPersonalSections({
        bots: store.bots.filter(bot => deps.owner(bot) === owner),
        groups: store.groups.filter(group => group.memberIds.length && group.memberIds.every(id => {
          const bot = store.bot(id);
          return bot && deps.owner(bot) === owner;
        })),
        sections: deps.teams(owner), viewerId: owner,
      });
      const saved: unknown = JSON.parse(prefs[SIDEBAR_SECTION_ORDER_KEY] || "[]");
      const order: string[] = Array.isArray(saved) ? saved.filter(key => typeof key === "string") : [];
      const rank = (name: string) => {
        const index = order.indexOf("section:" + name);
        return index < 0 ? order.length : index;
      };
      return { rows: personal.sections.sort((a, b) => rank(a.name) - rank(b.name)), order };
    },
    write(chief, next) {
      const personal = { sections: next.rows };
      const order = JSON.stringify(next.order);
      if (!fitsPreference(personal) || order.length > MAX_PREFERENCE_VALUE) throw new Error("Department preferences are full");
      preferences.merge(deps.owner(chief), {
        [PERSONAL_SECTIONS_KEY]: serializePersonalSections(personal), [SIDEBAR_SECTION_ORDER_KEY]: order,
      }, []);
    },
  };
}
