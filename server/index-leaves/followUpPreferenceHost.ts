import { followUpPreferenceAccess } from "../messages/follow-up-suggestions.ts";
import type { PersonPreferences, UserPreferenceStore } from "../people/user-preferences.ts";

// Server mode: a person's appearance, language, notifications and mascot
// settings follow them across devices (shared/user-preferences.ts).
// A person who turns read receipts on or off changes what both sides of
// their conversations with people see: those clients fetch positions again.
// Every save also reaches the person's other devices at once (a
// `preferences` frame, to that person's own streams only:
// preferencesFrameAllowed), so a section deleted on the phone leaves the
// desktop within seconds instead of at its next start.
export function createFollowUpPreferenceHost(
  store: UserPreferenceStore,
  save: (person: string, write: () => PersonPreferences) => PersonPreferences,
  localPrincipal: () => string,
) {
  // The send path and the settings route must notify the same devices.
  const syncedPreferenceStore: UserPreferenceStore = {
    load: () => store.load(),
    promptPins: (person, change) => store.promptPins(person, change),
    get: (person) => store.get(person),
    remove: (person) => store.remove(person),
    put: (person, input) => save(person, () => store.put(person, input)),
    merge: (person, set, remove) => save(person, () => store.merge(person, set, remove)),
  };
  const followUpPreference = followUpPreferenceAccess({
    localPrincipal,
    read: (person) => syncedPreferenceStore.get(person).preferences,
    save: (person, set) => syncedPreferenceStore.merge(person, set, []),
  });
  return { syncedPreferenceStore, followUpPreference };
}
