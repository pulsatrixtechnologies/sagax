import { FOLLOW_UP_SUGGESTIONS_KEY } from "../../shared/user-preferences";
import { localChoice } from "./local-choice";

export const followUpSuggestions = localChoice(FOLLOW_UP_SUGGESTIONS_KEY, ["on", "off"] as const, "on");
