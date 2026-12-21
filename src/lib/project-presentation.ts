import type { InterfaceLayoutId } from "./interface-layout";
import { localChoice } from "./local-choice";

// Independent of the Projects switch. Appearance will expose the choice
// once both project pages are ready. Until then only the roster follows it.
const presentations = ["auto", "conversation", "card"] as const;
type ProjectPresentation = (typeof presentations)[number];
export const projectPresentation = localChoice<ProjectPresentation>("sagax.projectPresentation.v1", presentations, "auto");

/** null keeps the reference app's existing presentation. */
export function resolveProjectPresentation(layout: InterfaceLayoutId, choice: ProjectPresentation) {
  if (choice !== "auto") return choice;
  if (layout === "grok") return "conversation";
  if (layout === "sagax") return "card";
  return null;
}
