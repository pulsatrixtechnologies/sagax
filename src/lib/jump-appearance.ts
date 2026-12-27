import { localChoice } from "./local-choice";

/** The round "jump to latest" button, shown or not (Customize, #9901). */
export const jumpLatest = localChoice("sagax.jumpLatest.v1", ["on", "off"] as const, "on");
