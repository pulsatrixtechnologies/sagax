// The mascot picker's rules (#5369, layout [D-20261130-044]/[D-20261130-045]):
// the reference tabs (Bot / Characters / Generate / Upload, Reset at the
// right), the twelve quick colours in two rows of six, five tiles per row,
// and what each pick saves. A pick changes only what it names: every other
// key of the look stays as it was stored. Click applies at once; Reset puts
// back the look the panel opened on.
import { MAUS_COLORS, type MausColor } from "@/lib/mascot";
import type { BotAvatarCrop } from "../../../shared/bot-avatar";
import { MASCOT_COLOR_NAMES } from "../../../shared/mascot-colors";
import type { MascotSkinId } from "../../../shared/mascot-skins";
import { completeMascotLook, engineLookOf, PUMPKIN_COLOR, SHAPE_MATERIALS, SHAPE_SKINS_IN_BOT_COLOR, withEngineLook, type MascotCharacter, type MascotLook, type MascotShape, type ShapeMaterial } from "../../../shared/mascot-look";
import { parseEngineAvatar, type EngineAvatarReason } from "../../../shared/engine-avatar-def";
import type { CompleteLook } from "./mascots";

/** Every tab the picker may show. Generate is omitted when the surface has no generator. */
export const PICKER_TABS = ["bot", "characters", "generate", "upload"] as const;
export type PickerTab = (typeof PICKER_TABS)[number];

/** The tabs that list mascots (shapes or characters); Generate and Upload are forms. */
export const PICKER_GRID_TABS = ["bot", "characters"] as const satisfies readonly PickerTab[];

/** Visible tabs for this surface: Generate only when a generator is wired [D-20261130-044]. */
export function pickerTabs(options: { generate: boolean }): readonly PickerTab[] {
  return options.generate ? PICKER_TABS : (["bot", "characters", "upload"] as const);
}

/**
 * Whether the tab chrome (labels + Reset + gear) fits on one row at `panelWidth`.
 * Uses a 13px glyph estimate and the picker's own padding; the DOM test stubs
 * boxes from this so the check measures widths, not class names [D-20261130-044].
 */
export const PICKER_PANEL_WIDTH = 400;
export function tabsChromeFits(labels: readonly string[], reset: string, panelWidth = PICKER_PANEL_WIDTH): boolean {
  const glyph = 7.2; // 13px Inter medium, Latin labels
  const tabPad = 12; // px-1.5 each side
  const tabGap = 2; // gap-0.5 between pills
  const gear = 28;
  const chromePad = 16; // px-2 each side
  const resetPad = 12;
  const tabs = labels.reduce((sum, label, index) => sum + Math.ceil(label.length * glyph) + tabPad + (index > 0 ? tabGap : 0), 0);
  return tabs + gear + tabGap + Math.ceil(reset.length * glyph) + resetPad + chromePad <= panelWidth;
}

/** The tab a character sits under: Bot for the shapes the engine draws, Characters for the rest. */
export function tabOf(character: MascotCharacter): Extract<PickerTab, "bot" | "characters"> {
  return character === "shape" ? "bot" : "characters";
}

/**
 * The colour swatches [D-20261130-044]: two rows of six, matching the
 * reference (white, brown, red, orange, amber, yellow / green, teal, blue,
 * violet, pink, grey), plus the free colour ring Sagax keeps. A bot that
 * still wears another named colour keeps it and shows it on the free ring.
 */
export const QUICK_COLORS = [
  "white", "brown", "red", "orange", "amber", "yellow",
  "green", "teal", "blue", "violet", "pink", "grey",
] as const satisfies readonly MausColor[];

/** How many tiles sit on one row of the picker's grid [D-20261130-044]. */
export const PICKER_GRID_COLS = 5;

/** The look the Reset control restores: colour, skin, crop and mascotLook as the panel opened. */
export interface AppearanceSnapshot {
  color: MausColor;
  mascotSkin: MascotSkinId | null;
  /** Null: the bot had no stored look when the panel opened. */
  mascotLook: MascotLook | null;
  avatarCrop: BotAvatarCrop;
}

/** Capture what the bot wore when the picker opened [D-20261130-045]. */
export function appearanceSnapshot(bot: { color: MausColor; mascotSkin?: MascotSkinId | null; mascotLook?: MascotLook | null; avatarCrop?: BotAvatarCrop | null }): AppearanceSnapshot {
  return {
    color: bot.color,
    mascotSkin: bot.mascotSkin ?? null,
    mascotLook: bot.mascotLook ? (JSON.parse(JSON.stringify(bot.mascotLook)) as MascotLook) : null,
    avatarCrop: bot.avatarCrop ?? "mascot",
  };
}

/** Whether the bot's look differs from the snapshot Reset would restore. */
export function appearanceChanged(bot: { color: MausColor; mascotSkin?: MascotSkinId | null; mascotLook?: MascotLook | null; avatarCrop?: BotAvatarCrop | null }, opened: AppearanceSnapshot): boolean {
  if (bot.color !== opened.color) return true;
  if ((bot.mascotSkin ?? null) !== opened.mascotSkin) return true;
  if ((bot.avatarCrop ?? "mascot") !== opened.avatarCrop) return true;
  return JSON.stringify(bot.mascotLook ?? null) !== JSON.stringify(opened.mascotLook);
}

/**
 * Put the opened look back whole [D-20261130-045].
 * The server schema refuses `mascotLook: null` (`mascotLookSchema.optional()`),
 * so a bot that opened with no stored look gets `completeMascotLook(null)`.
 */
export function resetPatch(opened: AppearanceSnapshot): PickerPatch {
  return {
    color: opened.color,
    mascotSkin: (opened.mascotSkin ?? "none") as MascotSkinId,
    mascotLook: opened.mascotLook ?? completeMascotLook(null),
    avatarCrop: opened.avatarCrop,
  };
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const hexOfName = (name: string): string => ((MAUS_COLORS as Record<string, string>)[name] ?? MAUS_COLORS.green).toLowerCase();

type Coloured = { color: string; mascotLook?: unknown };

/** The colour a bot's mascot is drawn in: its free colour when it has one, else its named colour. */
export function bodyColorOf(bot: Coloured): string {
  return engineLookOf(bot.mascotLook).bodyColor ?? bot.color;
}

/** What the colour row shows: the colour drawn, the quick colour it is (if one), and whether it sits on the free colour ring. */
export function pickerColor(bot: Coloured): { hex: string; quick: MausColor | null; custom: boolean } {
  const free = engineLookOf(bot.mascotLook).bodyColor;
  const quick = !free && (QUICK_COLORS as readonly string[]).includes(bot.color) ? (bot.color as MausColor) : null;
  return { hex: free ?? hexOfName(bot.color), quick, custom: quick === null };
}

/** The bot colour name closest to a hex: what the rest of the app (the banner, the accents) wears beside a free colour. */
export function nearestColorName(hex: string): MausColor {
  const rgb = (value: string) => [1, 3, 5].map((at) => Number.parseInt(value.slice(at, at + 2), 16));
  const [r, g, b] = rgb(hex);
  let best: MausColor = "green";
  let least = Infinity;
  for (const name of MASCOT_COLOR_NAMES) {
    const [nr, ng, nb] = rgb(hexOfName(name));
    const distance = (r! - nr!) ** 2 + (g! - ng!) ** 2 + (b! - nb!) ** 2;
    if (distance < least) { least = distance; best = name; }
  }
  return best;
}

export interface PickerPatch {
  color?: MausColor;
  mascotSkin?: MascotSkinId;
  mascotLook?: MascotLook;
  avatarCrop?: BotAvatarCrop;
}

/**
 * A colour picked: a bot colour name (a quick colour), any hex (the free
 * colour), or a colour to put back whole (the back arrow). A name removes the
 * free colour; a look without one is not written at all.
 */
export function colorPatch(look: CompleteLook, choice: string | { color: string; bodyColor: string | null }): PickerPatch {
  const had = look.bodyColor !== undefined;
  const named = (name: string): PickerPatch => ({ color: name as MausColor, ...(had ? { mascotLook: withEngineLook(look, { bodyColor: null }) as MascotLook } : {}) });
  if (typeof choice !== "string") {
    return choice.bodyColor ? { color: choice.color as MausColor, mascotLook: withEngineLook(look, { bodyColor: choice.bodyColor }) as MascotLook } : named(choice.color);
  }
  if (!HEX.test(choice)) return named(choice);
  const hex = choice.toLowerCase();
  const exact = MASCOT_COLOR_NAMES.find((name) => hexOfName(name) === hex);
  if (exact) return named(exact);
  return { color: nearestColorName(hex), mascotLook: withEngineLook(look, { bodyColor: hex }) as MascotLook };
}

/** What sits under the grid for the character the bot wears: an option that does not apply is absent, never greyed. */
export function pickerControls(character: MascotCharacter, device: { materials: boolean }): { materials: readonly ShapeMaterial[]; skins: boolean; mood: boolean; gear: boolean; colors: boolean } {
  const engine = character === "shape";
  return {
    // the engine's finishes, for the mascots it draws, where this device paints them
    materials: engine && device.materials ? SHAPE_MATERIALS : [],
    skins: true,
    mood: engine,
    gear: engine,
    colors: character !== "trombi",
  };
}

/** A shape picked in the grid: the bot wears that shape (a person's own drawing gives way to it); a pumpkin takes orange where the skin wears the bot's colour. */
export function shapePatch(look: CompleteLook, shape: MascotShape, color: string): PickerPatch {
  const { avatarDef: _own, ...rest } = look;
  return {
    mascotLook: { ...rest, character: "shape", shape } as MascotLook,
    ...(shape === "pumpkin" && (shape !== look.shape || look.character !== "shape") && color !== PUMPKIN_COLOR && SHAPE_SKINS_IN_BOT_COLOR.has(look.skins.shape) ? { color: PUMPKIN_COLOR as MausColor } : {}),
  };
}

/** A character picked in the grid. */
export function characterPatch(look: CompleteLook, character: MascotCharacter): PickerPatch {
  return { mascotLook: { ...look, character } as MascotLook };
}

/** A material picked on the pill (Flat brings the skin back). */
export function materialPatch(look: CompleteLook, material: ShapeMaterial): PickerPatch {
  return { mascotLook: withEngineLook(look, { material }) as MascotLook };
}

/** A skin picked in the pill's list: the owl's lives on the bot, the others on the look; on a shape it takes the material's place. */
export function skinPatch(look: CompleteLook, character: MascotCharacter, skin: string): PickerPatch {
  if (character === "owl") return { mascotSkin: skin as MascotSkinId };
  const next = { ...look, skins: { ...look.skins, [character]: skin } };
  return { mascotLook: (character === "shape" ? withEngineLook(next, { material: "flat" }) : next) as MascotLook };
}

/**
 * A definition pasted, typed, dropped or answered by a model, as the bot's
 * own shape: stored on the look when the engine accepts it (the catalog shape
 * stays under it, for a platform that cannot draw the definition yet), else
 * the reasons it is refused.
 */
export function pastedShapeLook(look: CompleteLook, text: string): { ok: true; mascotLook: MascotLook } | { ok: false; reasons: EngineAvatarReason[] } {
  const parsed = parseEngineAvatar(definitionJson(text));
  if (!parsed.ok) return { ok: false, reasons: parsed.reasons };
  return { ok: true, mascotLook: { ...look, character: "shape", avatarDef: parsed.def } as MascotLook };
}

/**
 * The JSON of a definition out of what was pasted or what a model answered:
 * the inside of a code fence, or the object between the text around it (as
 * the upstream picker's import reads a reply). Anything else is left as it is.
 */
export function definitionJson(text: string): string {
  const trimmed = text.trim();
  const fence = /```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)```/.exec(trimmed);
  if (fence) return fence[1]!.trim();
  const first = trimmed.indexOf("{");
  const last = trimmed.lastIndexOf("}");
  return first > 0 && last > first ? trimmed.slice(first, last + 1) : trimmed;
}
