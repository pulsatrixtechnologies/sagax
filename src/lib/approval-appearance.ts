import { localChoice } from "./local-choice";

/** The pending approval's line over the composer, shown or not (Customize, #9889). */
export const approvalLine = localChoice("sagax.approvalLine.v1", ["on", "off"] as const, "on");

export const bannerDeny = localChoice("sagax.bannerDeny.v1", ["on", "off"] as const, "on");

/** Only a desktop app that reports a banner's button can offer Deny; a browser never does (#11263). */
export function canDenyFromBanner(): boolean {
  return typeof window !== "undefined" && Boolean(window.ogb?.onNotificationAction);
}
