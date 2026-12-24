// ── presence: online, away, offline (organization server) ────────────
// shared/presence.ts, server/people/presence.ts, server/routes/presence.ts. In
// memory only: never written to a chat, the journal or a backup. The tracker
// and the person's visibility reading live here; server/index.ts builds them
// with its singletons (server/host/README.md, rule 1).
import { PresenceTracker } from "../people/presence.ts";
import { presenceHidden, PRESENCE_VISIBLE_PREFERENCE } from "../../shared/presence.ts";
import type { PresenceView } from "../../shared/presence.ts";
import type { UserPreferenceStore } from "../people/user-preferences.ts";

export interface PresenceHostDeps {
  /** The person's own settings store (#3539: loaded at the server's start). */
  userPreferenceStore: UserPreferenceStore;
  /** Pushes a person's presence view to that person's clients. */
  broadcastPresence: (view: PresenceView) => void;
}

export interface PresenceHost {
  presence: PresenceTracker;
  presenceHiddenFor: (principalId: string) => boolean;
}

export function createPresenceHost(deps: PresenceHostDeps): PresenceHost {
  function presenceHiddenFor(principalId: string): boolean {
    try {
      return presenceHidden(deps.userPreferenceStore.get(principalId).preferences[PRESENCE_VISIBLE_PREFERENCE]);
    } catch {
      return false;
    }
  }
  const presence = new PresenceTracker({ onChange: deps.broadcastPresence });
  return { presence, presenceHiddenFor };
}
