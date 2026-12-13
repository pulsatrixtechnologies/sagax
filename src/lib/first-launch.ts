import { beatsFor, type BeatId, type BeatOptions } from "./onboarding";
import { whatsNewDecision, type WhatsNewDecision, type WhatsNewInput } from "./release-notes";

/** A first launch skips the feature reel. The preview passes the reel itself. */
export function firstLaunchBeats(options: BeatOptions): BeatId[] {
  return beatsFor({ ...options, reel: false });
}

/** What's new stays quiet on a fresh install. The dialog is unchanged. */
export function firstLaunchWhatsNew(input: WhatsNewInput): WhatsNewDecision {
  return whatsNewDecision(input);
}

/** Invitations stay on the settings rail, and only for someone who can send them. */
export function invitationsOnFirstLaunch(viewer: { admin?: boolean; team?: boolean }): "settings" | "none" {
  return viewer.admin && viewer.team ? "settings" : "none";
}
