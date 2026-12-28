import { localChoice } from "./local-choice";

/** The pending approval's line over the composer, shown or not (Customize, #9889). */
export const approvalLine = localChoice("sagax.approvalLine.v1", ["on", "off"] as const, "on");

export const bannerDeny = localChoice("sagax.bannerDeny.v1", ["on", "off"] as const, "on");
