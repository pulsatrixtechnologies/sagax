import en from "../../src/locales/en.json" with { type: "json" };
import { fitsPreference, parsePersonalSections, PERSONAL_SECTIONS_KEY, seedPersonalSections, serializePersonalSections } from "../../shared/personal-sections.ts";
import { parseSectionParents, SECTION_PARENTS_KEY } from "../../shared/section-tree.ts";
import { SIDEBAR_COLLAPSED_SECTIONS_KEY, parseStringList, MAX_PREFERENCE_VALUE, SIDEBAR_SECTION_ORDER_KEY } from "../../shared/user-preferences.ts";
import { departmentLayoutEdited } from "../rooms/section-context.ts";
import type { SectionChannels } from "../rooms/section-channels.ts";
import type { TeamComputers } from "../computer/team-computers.ts";
import type { UserPreferenceStore } from "../people/user-preferences.ts";
import { sectionKey, type BotRecord, type Store } from "../store.ts";
import type { DepartmentState, ProposingTurn } from "./department-plan.ts";
import type { DepartmentPlan } from "../../shared/team-setup.ts";

export interface Departments {
  read(chief: BotRecord): DepartmentState;
  settled?(plan: DepartmentPlan): void;
  write(chief: BotRecord, next: DepartmentState, renames: DepartmentPlan["renameTeams"], proposing?: ProposingTurn): void;
}

/** #2045: display names this person already holds (bots, rooms, section channels).
 * Solo keeps the shared registry: one person owns every name. */
export function setupTeamNames(store: Store, sectionChannels: {
  list(): Iterable<{ ownerPrincipalId: string; name: string }>;
} | null | undefined, ownerKey: string) {
  const owner = ownerKey.trim().toLowerCase();
  const names = new Set<string>([""]);
  if (!sectionChannels) {
    for (const name of store.sections) if (name) names.add(name);
    for (const bot of store.bots) {
      const name = sectionKey(bot.section);
      if (name) names.add(name);
    }
    for (const group of store.groups) {
      const name = sectionKey(group.section);
      if (name) names.add(name);
    }
    return [...names];
  }
  for (const bot of store.bots) {
    if (store.botOwnerKey(bot) !== owner) continue;
    const name = sectionKey(bot.section);
    if (name) names.add(name);
  }
  for (const group of store.groups) {
    if (group.dm || group.peopleDm) continue;
    const name = sectionKey(group.section);
    if (!name) continue;
    const members = group.memberIds.map((id) => store.bot(id)).filter((bot): bot is BotRecord => Boolean(bot));
    if (members.length && members.every((bot) => store.botOwnerKey(bot) === owner)) names.add(name);
  }
  if (owner) {
    for (const record of sectionChannels.list()) {
      if (record.ownerPrincipalId.trim().toLowerCase() === owner) names.add(record.name);
    }
  }
  return [...names];
}

/** On an organization server departments are the person's sidebar folders.
 * Only a matching team owned by the author follows a rename, keeping its id. */
export function createDepartmentAdapter(deps: {
  store: Store;
  computers: TeamComputers;
  channels?: Pick<SectionChannels, "byNameForOwner" | "renameById">;
  preferences?: Pick<UserPreferenceStore, "get" | "merge">;
  owner(bot: BotRecord): string;
  teams(owner: string): string[];
  settled: NonNullable<Departments["settled"]>;
}): Departments {
  const { store, computers, preferences, channels } = deps;
  if (!preferences) return {
    read: () => ({ ...store.soloDepartments(computers), ...(departmentLayoutEdited() ? { edited: true as const } : {}) }),
    write: (_, next, renames, proposing) => store.saveSoloDepartments(next, renames, computers, proposing),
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
      // A deleted bot or room leaves its key behind; it does not fill a folder.
      for (const row of personal.sections) row.items = row.items.filter(key =>
        key.startsWith("bot:") ? store.bot(key.slice(4)) : store.group(key.slice(6)));
      const order = parseStringList(prefs[SIDEBAR_SECTION_ORDER_KEY] ?? null);
      const rank = (name: string) => {
        const index = order.indexOf("section:" + name);
        return index < 0 ? order.length : index;
      };
      const tree = parseSectionParents(prefs[SECTION_PARENTS_KEY]) ?? undefined;
      const collapsed = prefs[SIDEBAR_COLLAPSED_SECTIONS_KEY];
      return {
        // Pin the identity for confirmation and undo, even if a team is
        // replaced under the same name. Keep it out of sidebar preferences.
        rows: personal.sections.sort((a, b) => rank(a.name) - rank(b.name)).map(row => {
          const team = channels?.byNameForOwner(row.name, owner);
          return team ? { ...row, teamId: team.id } : row;
        }),
        tree, collapsed: collapsed ? parseStringList(collapsed) : undefined, order,
      };
    },
    write(chief, next, renames, proposing) {
      const owner = deps.owner(chief);
      const personal = { sections: next.rows.map(({ name, items }) => ({ name, items })) };
      const order = JSON.stringify(next.order);
      const layout = {
        ...(next.tree && { [SECTION_PARENTS_KEY]: JSON.stringify(next.tree) }),
        ...(next.collapsed && { [SIDEBAR_COLLAPSED_SECTIONS_KEY]: JSON.stringify(next.collapsed) }),
      };
      if (!fitsPreference(personal) || [order, ...Object.values(layout)].some(value => value.length > MAX_PREFERENCE_VALUE)) throw new Error(en["approval.departments.full"]);
      const teams = new Set(deps.teams(owner));
      const moved: Array<{ from: string; to: string; id?: string }> = [];
      try {
        for (const { from, to } of renames) {
          const id = channels?.byNameForOwner(from, owner)?.id;
          if (teams.has(to) || id !== next.rows.find(row => row.name === to)?.teamId) throw new Error(en["approval.departments.changed"]);
          if (!id && !teams.has(from)) continue;
          const error = store.renameSectionForOwner(from, to, owner, computers, id, proposing);
          if (error) throw new Error(error.startsWith("Stop this team") ? en["approval.departments.busy"] : error);
          moved.push({ from, to, id });
          if (id && !channels?.renameById(id, to)) throw new Error(en["approval.departments.changed"]);
        }
        preferences.merge(owner, {
          ...layout, [PERSONAL_SECTIONS_KEY]: serializePersonalSections(personal), [SIDEBAR_SECTION_ORDER_KEY]: order,
        }, []);
      } catch (error) {
        for (const { from, to, id } of moved.reverse()) {
          const failure = store.renameSectionForOwner(to, from, owner, computers, id, proposing);
          if (failure) throw new Error(failure);
          if (id) channels?.renameById(id, from);
        }
        throw error;
      }
    },
  };
}
