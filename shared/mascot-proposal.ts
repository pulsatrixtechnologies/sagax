import { z } from "zod";
import { MASCOT_COLOR_NAMES, MASCOT_COLOR_HEX } from "./mascot-colors.ts";
import { CHARACTER_PAINT, MASCOT_CHARACTERS, MASCOT_SHAPES, SHAPE_MATERIALS, SHAPE_SKINS, mascotLookSchema, completeMascotLook } from "./mascot-look.ts";
import { MASCOT_SKIN_IDS, mascotSkinSchema } from "./mascot-skins.ts";

const idea = mascotLookSchema.extend({
  color: z.enum(MASCOT_COLOR_NAMES),
  mascotSkin: mascotSkinSchema.optional(),
});
export type MascotIdea = z.infer<typeof idea>;
export interface MascotProposal {
  botId: string;
  ideas: MascotIdea[];
  cursor?: number;
  initial?: string[];
}

const defaults: MascotIdea[] = [
  { character: "shape", shape: "pill", material: "fluffy", color: "orange" },
  { character: "shape", shape: "bean", material: "metal", color: "brass" },
  { character: "shape", shape: "cloud", material: "glass", color: "pink" },
];

export function ideaKey(pick: MascotIdea) {
  // The first cards stored only shape/material/color. Keep their answers valid.
  const character = pick.character ?? "shape";
  const look = completeMascotLook(pickedLook(pick));
  const skin = character === "owl" ? pick.mascotSkin : look.skins[character];
  const body = character === "shape" ? [look.shape, look.material ?? "flat"] : [character];
  return [...body, skin !== "plain" && skin !== "none" && skin, pick.bodyColor ?? pick.color,
    look.style === "3d" && look.style, pick.mood, pick.eyeColor, pick.depth != null && `depth ${pick.depth}`,
    pick.followPointer === false && "fixed", pick.motion, pick.avatarDef && "custom"].filter(Boolean).join(" ");
}

function* neighbours(pick: MascotIdea): Generator<MascotIdea> {
  const { character } = pick;
  if (character === "shape") {
    for (const material of SHAPE_MATERIALS) yield { ...pick, material };
  } else if (character === "owl") {
    for (const mascotSkin of MASCOT_SKIN_IDS) yield { ...pick, mascotSkin };
  } else {
    for (const skin of CHARACTER_PAINT[character].skins) {
      yield { ...pick, skins: { ...pick.skins, [character]: skin } };
    }
  }
}

/** One pass through the bodies before cycling their finishes and colours. */
const characters = MASCOT_CHARACTERS.filter(c => c !== "shape");
const stride = MASCOT_SHAPES.length + characters.length;
const finishes = [...SHAPE_MATERIALS.map(material => ({ material, skins: { shape: "plain" as const } })),
  ...SHAPE_SKINS.slice(1).map(shape => ({ material: "flat" as const, skins: { shape } }))];
const combinations = finishes.length * MASCOT_COLOR_NAMES.length;
function catalogAt(index: number): MascotIdea | undefined {
  const row = Math.floor(index / stride);
  const slot = index % stride;
  const color = MASCOT_COLOR_NAMES[(slot + Math.floor(row / finishes.length)) % MASCOT_COLOR_NAMES.length]!;
  const shape = MASCOT_SHAPES[slot];
  if (shape) return { character: "shape", shape, ...finishes[(slot + row) % finishes.length]!, color };
  const character = characters[slot - MASCOT_SHAPES.length]!;
  if (character === "owl") {
    const mascotSkin = MASCOT_SKIN_IDS[row];
    return mascotSkin && { character, mascotSkin, color };
  }
  const skin = CHARACTER_PAINT[character].skins[row];
  return skin ? { character, skins: { [character]: skin }, color } : undefined;
}

export function moreIdeas(proposal: MascotProposal): MascotProposal {
  // Only the opening suggestions can overlap the traversal. Keep the card bounded.
  const initial = proposal.initial ?? proposal.ideas.map(ideaKey);
  const used = new Set([...initial, ...proposal.ideas.map(ideaKey)]);
  let cursor = proposal.cursor ?? 0;
  const ideas: MascotIdea[] = [];
  while (ideas.length < 3) {
    if (cursor >= stride * combinations) cursor = 0;
    const next = catalogAt(cursor++);
    if (!next || used.has(ideaKey(next))) continue;
    used.add(ideaKey(next));
    ideas.push(next);
  }
  return { ...proposal, initial, cursor, ideas };
}

export function mascotIdeas(value: unknown, color: MascotIdea["color"] = "orange"): MascotIdea[] {
  const batch = z.object({ ideas: z.array(z.unknown()) }).safeParse(value);
  const requested = batch.success ? batch.data.ideas : [value];
  const ideas = new Map<string, MascotIdea>();
  for (const [index, raw] of requested.entries()) {
    if (!raw || typeof raw !== "object" || !Object.keys(raw).length) continue;
    const base = "character" in raw ? { color } : defaults[index % defaults.length];
    const parsed = idea.safeParse({ ...base, ...raw });
    if (parsed.success) ideas.set(ideaKey(parsed.data), parsed.data);
    if (ideas.size === 3) break;
  }
  const first = ideas.values().next().value;
  for (const next of first ? neighbours(first) : defaults) {
    if (ideas.size === 3) break;
    if (!ideas.has(ideaKey(next))) ideas.set(ideaKey(next), next);
  }
  return [...ideas.values()];
}

export function choiceLabel(pick: MascotIdea) {
  return `Take this one: ${ideaKey(pick)}`;
}

export function mascotQuestion(mascotProposal: MascotProposal) {
  return {
    title: "Which mascot would you like?",
    subtitle: "",
    requestType: "question" as const,
    options: mascotProposal.ideas.map(choiceLabel),
    mascotProposal,
  };
}

export function pickedLook(pick: MascotIdea) {
  const { color, mascotSkin: _skin, ...look } = pick;
  return {
    ...look, character: pick.character ?? "shape",
    ...(pick.character && pick.character !== "shape" ? {} : {
      material: look.material ?? "flat" as const,
      skins: { ...look.skins, shape: look.skins?.shape ?? "plain" as const },
      bodyColor: look.bodyColor ?? MASCOT_COLOR_HEX[color],
    }),
  };
}
