import en from "../../src/locales/en.json" with { type: "json" };
import fr from "../../src/locales/fr.json" with { type: "json" };
import type { Store } from "../store.ts";
import type { SectionChannels } from "../rooms/section-channels.ts";
import type { RemoteHostTeams } from "../remote-support/remote-host-teams.ts";
import type { TeamComputers } from "../computer/team-computers.ts";
import type { renamePublishedTeam } from "../pages/published-teams.ts";
import type { ProposingTurn } from "./department-plan.ts";

export interface OwnerTeamStores {
  store: Store;
  computers: TeamComputers;
  channels?: Pick<SectionChannels, "byNameForOwner" | "renameById">;
  remoteHostTeams?: Pick<RemoteHostTeams, "renameSection">;
  renamePublishedTeam?: typeof renamePublishedTeam;
}

type Move = { from: string; to: string; id?: string };

/** The sidebar and department plans change the same records. Hold live events
 * until the whole batch (including preferences or recovery) has settled. */
export function renameOwnerTeams(deps: OwnerTeamStores, owner: string, moves: Move[],
  proposing?: ProposingTurn, save?: () => void, french = false): string | undefined {
  const undo: Array<{ move: Move; restore: () => void }> = [];
  const events = new Set<() => void>();
  const defer = (notify: () => void) => events.add(notify);
  const rename = (from: string, to: string, id?: string) =>
    deps.store.renameSectionForOwner(from, to, owner, deps.computers, id, proposing, defer);
  const channel = (id: string, name: string) => {
    if (!deps.channels?.renameById(id, name)) throw new Error("Team no longer exists");
  };
  let refusal: string | undefined;
  try {
    for (const move of moves) {
      const { from, to, id } = move;
      refusal = rename(from, to, id);
      if (refusal) throw new Error(refusal);
      undo.push({ move, restore() {
        const failure = rename(to, from, id);
        if (failure) throw new Error(failure);
      } });
      if (id) {
        channel(id, to);
        undo.push({ move, restore: () => channel(id, from) });
      }
      deps.remoteHostTeams?.renameSection(from, to, owner, id);
      undo.push({ move, restore: () => deps.remoteHostTeams?.renameSection(to, from, owner, id) });
      if (id) {
        deps.renamePublishedTeam?.(from, to, id);
        undo.push({ move, restore: () => deps.renamePublishedTeam?.(to, from, id) });
      }
    }
    save?.();
  } catch (error) {
    const failed = new Set<string>();
    for (const { move, restore } of undo.reverse()) {
      try { restore(); }
      catch { failed.add(JSON.stringify(move.to) + " → " + JSON.stringify(move.from)); }
    }
    if (failed.size) {
      const warning = (french ? fr : en)["approval.departments.restoreFailed"].replace("{names}", () => [...failed].join(", "));
      throw new Error(`${(error as Error).message}. ${warning}`, { cause: error });
    }
    if (refusal) return refusal;
    throw error;
  } finally {
    for (const notify of events) notify();
  }
}
