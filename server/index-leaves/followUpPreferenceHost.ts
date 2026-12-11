// @ts-nocheck
/** The person's follow-up-suggestions preference, built from the host (#7322).
 * Pure move from server/index.ts: the host keeps one call, not six lines. */
import { followUpPreferenceAccess } from "../messages/follow-up-suggestions.ts";
export type Host = Record<string, any>;

export function createFollowUpPreferenceHost(getHost: () => Host): any {
  return followUpPreferenceAccess({
    localPrincipal: () => getHost().localPrincipalId(),
    read: (person) => getHost().userPreferenceStore.get(person).preferences,
    save: (person, set) => getHost().savePersonPreferences(person, () => getHost().userPreferenceStore.merge(person, set, [])),
  });
}