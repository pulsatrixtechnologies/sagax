import { localChoice } from "./local-choice";

/** The "jump to latest" button, shown or not, in every layout (Customize, #9901, #11815). */
export const jumpLatest = localChoice("sagax.jumpLatest.v1", ["on", "off"] as const, "on");
