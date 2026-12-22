// A routine's goal and instructions as its card shows them
// (server/routines/routine-requests.ts), and whether they are all there.
import { parseRoutineGoal, readRoutineGoalLines, routineGoalLinesSay, type RoutineGoal } from "../../shared/routine-goal.ts";
import type { RoutineRequestDefinition } from "../../shared/routine-request.ts";
import { hidesCharacters } from "./routine-card-text.ts";

/** The card's view of a goal: what the person wrote, not its runtime state. */
export function goalOf(goal: RoutineGoal): { text: string; deadline?: number } {
  return { text: goal.text, ...(goal.deadline ? { deadline: goal.deadline } : {}) };
}

/** #4098: a definition's goal and instructions as the routine will hold
 * them: the `goal` field when given, else the instructions' `/goal` line,
 * which then leaves the instructions so the card says the goal once. */
export function goalView(definition: Pick<RoutineRequestDefinition, "instructions" | "goal">): { instructions: string; goal?: { text: string; deadline?: number } } {
  const lines = readRoutineGoalLines(definition.instructions);
  if (definition.goal) return { instructions: lines.instructions, goal: definition.goal };
  const parsed = parseRoutineGoal(lines.goal);
  return { instructions: lines.instructions, ...(parsed.ok && parsed.goal ? { goal: goalOf(parsed.goal) } : {}) };
}

export function saysGoal(instructions: string): boolean {
  return readRoutineGoalLines(instructions).goal !== undefined;
}

const GOAL_LINE = /^[ \t]*\/goal[ \t]+\S/i;

/** Whether the instructions read on the card as the routine holds them: a
 * goal line the card leaves out, or a character nobody can see, is not
 * shown. A stored routine says its goal twice, in its goal line and in its
 * `goal`: the card shows both when they say the same. */
export function instructionsShown(definition: RoutineRequestDefinition | null): boolean {
  if (!definition) return true;
  if (hidesCharacters(definition.instructions)) return false;
  if (!saysGoal(definition.instructions)) return true;
  const goalLines = definition.instructions.split(/\r?\n/).filter((text) => GOAL_LINE.test(text)).length;
  if (goalLines !== 1) return false;
  return definition.goal ? routineGoalLinesSay(definition.instructions, definition.goal) : Boolean(goalView(definition).goal);
}
