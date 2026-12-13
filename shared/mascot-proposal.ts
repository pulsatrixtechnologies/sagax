import { z } from "zod";
import { MASCOT_COLOR_NAMES } from "./mascot-colors.ts";
import { MASCOT_SHAPES, SHAPE_MATERIALS } from "./mascot-look.ts";

const idea = z.object({ shape: z.enum(MASCOT_SHAPES), material: z.enum(SHAPE_MATERIALS), color: z.enum(MASCOT_COLOR_NAMES) });
export type MascotIdea = z.infer<typeof idea>;
export interface MascotProposal {
  botId: string;
  ideas: MascotIdea[];
}

const suggestions: MascotIdea[] = [
  { shape: "pill", material: "fluffy", color: "orange" },
  { shape: "bean", material: "metal", color: "brass" },
  { shape: "cloud", material: "glass", color: "pink" },
  { shape: "star", material: "metal", color: "silver" },
  { shape: "drop", material: "glass", color: "blue" },
  { shape: "cat", material: "fluffy", color: "green" },
];

export function ideaKey({ shape, material, color }: MascotIdea) {
  return [shape, material, color].join(" ");
}

/** Older callers give one look. Complete partial suggestions and fill any missing places. */
export function mascotIdeas(value: unknown, previous: MascotIdea[] = []): MascotIdea[] {
  const batch = z.object({ ideas: z.array(z.unknown()) }).safeParse(value);
  const requested = batch.success ? batch.data.ideas : [value];
  const used = new Set(previous.map(ideaKey));
  const ideas: MascotIdea[] = [];
  for (const [index, raw] of [...requested.slice(0, 3), ...suggestions].entries()) {
    const parsed = idea.safeParse({ ...suggestions[index], ...(raw && typeof raw === "object" ? raw : {}) });
    if (!parsed.success || used.has(ideaKey(parsed.data))) continue;
    used.add(ideaKey(parsed.data));
    ideas.push(parsed.data);
    if (ideas.length === 3) break;
  }
  return ideas;
}
