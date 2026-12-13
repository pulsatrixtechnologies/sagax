/** The "Bring your team in" card inside Share this bot. Closed for good,
 * once per person. One of USER_PREFERENCE_KEYS, so it follows the person
 * on an organization server (src/lib/user-preferences-sync.ts). */

export const SHARE_TEAM_INTRO_SEEN_KEY = "sagax.shareTeamIntroSeen.v1";

export function shareTeamIntroSeen(): boolean {
  try {
    return Boolean(window.localStorage.getItem(SHARE_TEAM_INTRO_SEEN_KEY));
  } catch {
    return false;
  }
}

export function markShareTeamIntroSeen(now: Date = new Date()): void {
  try {
    if (!window.localStorage.getItem(SHARE_TEAM_INTRO_SEEN_KEY)) {
      window.localStorage.setItem(SHARE_TEAM_INTRO_SEEN_KEY, now.toISOString());
    }
  } catch {
    /* storage refused: the card may show again next visit */
  }
}
