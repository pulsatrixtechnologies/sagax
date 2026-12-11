import { goalTextFromComposer } from "./composer-goal.js";

/** Send needs words or an attachment. Parse a goal only where a bare
 * /goal needs a description, since it can also be literal input. */
export function composerHasEffectiveContent(text: string, attachmentCount: number, needsGoalDescription: boolean): boolean {
  if (attachmentCount > 0) return true;
  const goal = needsGoalDescription ? goalTextFromComposer(text) : null;
  return (goal ?? text).trim().length > 0;
}
