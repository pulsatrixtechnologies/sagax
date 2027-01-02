import { TOOLTIPS_KEY } from "../../shared/user-preferences";
import { localChoice } from "./local-choice";

export const tooltips = localChoice(TOOLTIPS_KEY, ["on", "off"] as const, "on");
