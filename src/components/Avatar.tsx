// Bot avatar: the Sagax owl (OwlAvatar.tsx), wrapped in the app's
// historical MausAvatar API so no call site changes. The bot's color is the
// owl's plumage; the app's MausState vocabulary and one-shot MausMotion beats
// are translated to the owl's six states by src/lib/owl/owl-state.ts. A bot
// may wear another character instead (bot.mascotLook: one of the shapes, or
// Trombi), drawn by BotAvatar for every bot avatar in the app.
import {
  forwardRef,
  memo,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { agentStateForBot, ASLEEP_STATES, waitsForPerson, type AgentState, type MascotLiveBot, type MausColor, type MausMotion, type MausState } from "@/lib/mascot";
import { t } from "@/lib/i18n";
import { OWL_BEAT_MS, owlBeatForMotion, owlStateForMaus } from "@/lib/owl/owl-state";
import { OwlAvatar, type OwlAvatarHandle } from "./OwlAvatar";
import { avatarCropRadius, botAvatarProfile, clampAvatarFocus, clampAvatarZoom, type BotAvatarCrop } from "../../shared/bot-avatar";
import type { MascotBodyId } from "../../shared/mascot-bodies";
import type { MascotSkinId } from "../../shared/mascot-skins";
import { botMascotLook, completeMascotLook, engineLookOf, type MascotCharacter, type MascotLook } from "../../shared/mascot-look";
import { MASCOT_PICTURE, mascotFit } from "../../shared/mascot-ink";
import { ShapeMascot, type ShapeMood } from "./ShapeMascot";
import type { TrombiPose } from "./retro-assistant/Trombi";
import { SkinnedTrombi } from "./skin-fx/SkinnedTrombi";
import { BunbuMascot, type BunbuMood } from "./BunbuMascot";
import { ShibaMascot } from "./ShibaMascot";
import { HdOrVector } from "./hd-mascots/HdMascot";
import { hdKeyForState } from "./hd-mascots/manifest";
import type { ShibaExpression } from "./shiba-art";
import { GrumpMascot } from "./GrumpMascot";
import { OgreMascot } from "./OgreMascot";
import { FrogMascot } from "./FrogMascot";
import { CrabMascot } from "./CrabMascot";
import type { FrogExpression } from "./frog-art";
import type { FxMoveRequest } from "./skin-fx/skin-fx";

/** Kept for API compatibility (the preview page reads them); the owl ignores both. */
export const EYE_SCALE = 1.12;
export const MOUTH_WEIGHT = 11;

/** A head turn of this many degrees looks all the way to one side. */
const TURN_FULL_DEG = 90;

export interface MausAvatarHandle {
  blink: () => void;
  /** The old engine spun the body; the owl hops. */
  spin: (durationMs?: number) => void;
  /** The owl has no expression sheet; kept so old callers still compile. */
  setExpression: (index: number) => void;
  setPointerGaze: (offset: { x: number; y: number } | null) => void;
}

export type MausAvatarProps = {
  color: MausColor;
  /** Named behaviour, mapped to one of the owl's six states. */
  state?: MausState;
  /** Ignored by the owl (it has no expression sheet). */
  expression?: number;
  size?: number;
  label?: string;
  motion?: MausMotion;
  motionKey?: number;
  /** Head turn in degrees: moves the owl's gaze sideways. */
  turn?: number;
  /** Pins the gaze (-1..1 per axis). */
  gaze?: { x?: number; y?: number };
  /** Ignored by the owl. */
  spring?: number;
  /** Ignored by the owl. */
  eyeScale?: number;
  /** Ignored by the owl (it has no mouth). */
  showMouth?: boolean;
  /** Ignored by the owl. */
  mouthStroke?: number;
  /** Ignored by the owl. */
  forward?: boolean;
  /** Ignored by the owl. */
  lookAround?: number;
  /** Let the eye follow the pointer across this avatar. */
  trackPointer?: boolean;
  /** Run the animation. Off draws the resting pose once. */
  animated?: boolean;
  /** Sidebar: shared pointer gaze while idle (no full body loop). */
  sidebarGaze?: boolean;
  /** Ignored: every bot is the owl now. The field stays on the wire. */
  bodyId?: MascotBodyId;
  /** Special-edition skin. Missing or unknown values wear none. */
  skin?: MascotSkinId | null;
  /** Play the skin's effects even while `animated` is off (skin pickers). */
  skinAnimated?: boolean;
  /** A one-shot move's skin effect (the Appearance gallery's Moves). */
  move?: FxMoveRequest | null;
};

function MausAvatarComponent(
  {
    color,
    state = "idle",
    size = 44,
    label,
    motion = "none",
    motionKey = 0,
    turn,
    gaze,
    trackPointer = true,
    animated = true,
    sidebarGaze = false,
    skin,
    skinAnimated,
    move,
  }: MausAvatarProps,
  ref: React.Ref<MausAvatarHandle>,
) {
  const owl = useRef<OwlAvatarHandle>(null);
  useImperativeHandle(ref, () => ({
    blink: () => owl.current?.blink(),
    spin: () => owl.current?.play("success"),
    setExpression: () => {},
    setPointerGaze: (offset) => owl.current?.setPointerGaze(offset),
  }));

  // success/alert are one-shots: the owl rests as idle and plays the beat
  // when the bot enters the state (not on first mount, so a list of happy
  // bots does not all jump at once).
  const mapped = owlStateForMaus(state);
  const restState = mapped.oneShot ? "idle" : mapped.state;
  const entered = useRef(mapped.state);
  useEffect(() => {
    if (mapped.state === entered.current) return;
    entered.current = mapped.state;
    if (animated && mapped.oneShot) owl.current?.play(mapped.state);
  }, [mapped.state, mapped.oneShot, animated]);

  // A one-shot motion borrows a state (or a blink) for a moment.
  useEffect(() => {
    if (!animated) return;
    const beat = owlBeatForMotion(motion);
    if (!beat) return;
    if (beat.blink) owl.current?.blink();
    if (beat.play) owl.current?.play(beat.play, OWL_BEAT_MS);
    if (beat.wings) owl.current?.flourish(beat.wings);
  }, [motion, motionKey, animated]);

  const pinned =
    gaze || turn
      ? {
          x: Math.max(-1, Math.min(1, (gaze?.x ?? 0) + (turn ?? 0) / TURN_FULL_DEG)),
          y: Math.max(-1, Math.min(1, gaze?.y ?? 0)),
        }
      : undefined;

  return (
    <OwlAvatar
      ref={owl}
      color={color}
      state={animated ? restState : mapped.state === "alert" ? "alert" : restState}
      size={size}
      label={label ?? null}
      animated={animated}
      sidebarGaze={sidebarGaze}
      trackPointer={trackPointer}
      gaze={pinned}
      skin={skin}
      skinAnimated={skinAnimated}
      move={move}
    />
  );
}

export const MausAvatar = memo(forwardRef(MausAvatarComponent));

export type BotAvatarProps = Omit<MausAvatarProps, "color"> & {
  /** Sidebar hover gaze and tap reactions while the row mascot is idle. */
  sidebarAlive?: boolean;
  /** Blink / hop for owls in the sidebar. */
  mascotRef?: React.Ref<MausAvatarHandle>;
  bot: {
    name?: string;
    color: MausColor;
    avatarUrl?: string | null;
    avatarCrop?: BotAvatarCrop;
    avatarZoom?: number;
    avatarFocusX?: number;
    avatarFocusY?: number;
    mascotBody?: MascotBodyId | null;
    mascotSkin?: MascotSkinId | null;
    /** The bot's character (owl, shape, Trombi); absent means the owl. */
    mascotLook?: MascotLook | null;
  } & Pick<MascotLiveBot, "busy" | "activity" | "unread" | "tasks">;
  /**
   * What the bot is doing, as one of the engine's six states (#5349). A
   * caller that reads the conversation passes agentStateForBot with its
   * messages; without it the avatar reads the bot's own live fields.
   */
  agentState?: AgentState;
  /** A one-shot move (the Appearance gallery's Moves): a shape's or Trombi's body motion and skin effect, the owl's skin effect. */
  characterMove?: FxMoveRequest | null;
  /** Mark this avatar as its person's Primary Bot: a small orange circle with
   * a white star at the bottom-right corner. Lists pass it (sidebar,
   * pickers, team map, chat header); a transcript does not. */
  primary?: boolean;
  /** The ring around the star, in the colour of what the avatar sits on. A
   * row whose fill changes sets `--avatar-wash`, laid over it (styles.css). */
  primaryRingClassName?: string;
  /** Draw the mascot as large as its box, as the reference design's sidebar does (avatarFillScale). */
  fillBox?: boolean;
  /** A shape lives at any size, as the large ones do (the sidebar's rows and tiles, #5404): idle life and the six states. */
  shapeAlive?: boolean;
};

/** The Primary Bot mark: orange circle, white star, bottom-right. */
export function PrimaryBotBadge({ size, ringClassName = "ring-panel", label }: { size: number; ringClassName?: string; label?: string }) {
  // The reference design's main-bot corner: 16px on a 60px portrait (scaled with it,
  // never under 10px), flush in the avatar box's bottom-right corner, an
  // 8px star (half the badge), cut out of the avatar by a ring of the
  // ground about 2.7px wide at 60px.
  const badge = Math.min(16, Math.max(10, Math.round((size * 16) / 60)));
  const star = Math.max(6, Math.round(badge / 2));
  const ring = size >= 48 ? "2.5px" : "1.5px";
  return (
    <span
      data-testid="primary-bot-badge"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      title={label}
      className={`pointer-events-none absolute flex items-center justify-center rounded-full bg-primary-badge text-primary-badge-ink avatar-cutout ${ringClassName}`}
      style={{ width: badge, height: badge, right: 0, bottom: 0, "--cutout-width": ring } as CSSProperties}
    >
      <svg viewBox="0 0 24 24" width={star} height={star} fill="currentColor" aria-hidden="true">
        <path d="M12 2.6l2.83 5.73 6.33.92-4.58 4.46 1.08 6.3L12 17.03l-5.66 2.98 1.08-6.3-4.58-4.46 6.33-.92z" />
      </svg>
    </span>
  );
}

/** A shape's mood for the app's mascot states. */
export function shapeMoodFor(state: MausState | undefined): ShapeMood {
  if (!state) return "idle";
  if (["thinking", "searching", "loading", "curious", "confused"].includes(state)) return "thinking";
  if (state === "alerting") return "blocked";
  if (["writing", "sending", "receiving", "dictating"].includes(state)) return "streaming";
  if (["working", "progress", "orbit", "radar", "uploading", "humming"].includes(state)) return "working";
  if (["happy", "celebrate", "proud", "laughing", "excited", "playful", "notifying"].includes(state)) return "happy";
  if (ASLEEP_STATES.has(state)) return "sleeping";
  return "idle";
}

/** Trombi's pose for the app's mascot states. */
export function trombiPoseFor(state: MausState | undefined): TrombiPose {
  // Trombi keeps his own poses: the shapes' newer moods fold back onto them
  if (state === "listening" || state === "notifying") return "speak";
  const mood = shapeMoodFor(state);
  if (mood === "thinking" || mood === "working" || mood === "streaming") return "think";
  if (mood === "happy") return "celebrate";
  if (mood === "sleeping") return "sleep";
  return "idle";
}

/** Bunbu's face for the app's mascot states (listening perks its ears, speaking moves its grin). */
export function bunbuMoodFor(state: MausState | undefined): BunbuMood {
  if (state === "listening" || state === "dictating") return "listening";
  if (state === "notifying") return "speaking";
  // Bunbu keeps its own five moods: the shapes' newer ones fold back onto them
  const mood = shapeMoodFor(state);
  return mood === "streaming" ? "working" : mood === "blocked" ? "idle" : mood;
}

/** Shiba's face for the app's mascot states: most states name one of its sixteen faces. */
export function shibaExpressionFor(state: MausState | undefined): ShibaExpression {
  switch (state) {
    case "sleeping":
    case "drowsy":
    case "powering-down":
      return "sleepy";
    case "thinking":
    case "searching":
    case "loading":
    case "curious":
      return "curious";
    case "listening":
    case "dictating":
    case "waking":
    case "working":
    case "progress":
    case "orbit":
    case "radar":
    case "writing":
    case "uploading":
    case "sending":
    case "receiving":
    case "humming":
      return "attentive";
    case "excited":
    case "celebrate":
    case "playful":
    case "bouncing":
      return "excited";
    case "surprised":
    case "alerting":
    case "notifying":
      return "surprised";
    case "happy":
    case "suspicious":
    case "angry":
    case "confused":
    case "bored":
    case "proud":
    case "shy":
    case "sad":
    case "laughing":
    case "scared":
      return state;
    default:
      return "neutral";
  }
}

/** Ogre's face for the app's mascot states: the same sixteen ids as Shiba's, so the same choice. */
export const ogreExpressionFor = shibaExpressionFor;

/** Frog's face for the app's mascot states: the same sixteen faces as Shiba's, one map for both. */
export function frogExpressionFor(state: MausState | undefined): FrogExpression {
  return shibaExpressionFor(state);
}

/**
 * The bot's character, when it is not the owl: one of the shapes, Trombi, Bunbu, Shiba, Grump, Ogre or Frog, in the bot's look. Every bot avatar in the app comes through
 * BotAvatar, so this is where a character change shows everywhere.
 */
function CharacterAvatar({
  look,
  color,
  size,
  state,
  agentState,
  animated = true,
  label,
  move,
  drawSize,
  alive,
}: {
  look: MascotLook;
  color: MausColor;
  size: number;
  /** The size the drawing is laid out and painted at, when the one size rule lays it out other than its box (`BotAvatar` fillBox, and every type the rule resizes, shared/mascot-ink.ts). A shape keeps `size` for what it is (the live threshold, a skin's detail) and is painted at `drawSize`; a character follows its own rules at that size, a bust under 48px included. Alive at any size (the sidebar, #5404). */
  drawSize?: number | undefined;
  alive?: boolean | undefined;
  state?: MausState;
  agentState?: AgentState;
  animated?: boolean;
  label?: string | null;
  move?: FxMoveRequest | null;
}) {
  const full = completeMascotLook(look);
  const drawn = drawSize ?? size;
  if (full.character === "shape") {
    return (
      <ShapeMascot
        shape={full.shape}
        skin={full.skins.shape}
        color={color}
        size={size}
        mood={shapeMoodFor(state)}
        agentState={agentState}
        engineLook={engineLookOf(full)}
        animated={animated}
        move={move}
        moveBody
        avatarDef={full.avatarDef}
        label={label ?? null}
        drawSize={drawSize}
        alive={alive}
      />
    );
  }
  if (full.character === "shiba") {
    // HD art while "HD mascots" is on (src/components/hd-mascots); the vector Shiba otherwise, and while the art loads
    return (
      <HdOrVector character="shiba" hdKey={hdKeyForState(state)} size={drawn} animated={animated} label={label ?? null}>
        <ShibaMascot skin={full.skins.shiba} color={color} size={drawn} mood={bunbuMoodFor(state)} expression={shibaExpressionFor(state)} animated={animated} move={move} moveBody label={label ?? null} />
      </HdOrVector>
    );
  }
  if (full.character === "grump") {
    // Grump's sixteen faces carry the Shapes ids, so the Shiba's state map serves both
    return <GrumpMascot skin={full.skins.grump} color={color} size={drawn} mood={bunbuMoodFor(state)} expression={shibaExpressionFor(state)} animated={animated} move={move} moveBody label={label ?? null} />;
  }
  if (full.character === "ogre") {
    return <OgreMascot skin={full.skins.ogre} color={color} size={drawn} mood={bunbuMoodFor(state)} expression={ogreExpressionFor(state)} animated={animated} move={move} moveBody label={label ?? null} />;
  }
  if (full.character === "frog") {
    return <FrogMascot skin={full.skins.frog} color={color} size={drawn} mood={bunbuMoodFor(state)} expression={frogExpressionFor(state)} animated={animated} move={move} moveBody label={label ?? null} />;
  }
  if (full.character === "crab") {
    return <CrabMascot skin={full.skins.crab} color={color} size={drawn} mood={bunbuMoodFor(state)} expression={frogExpressionFor(state)} animated={animated} move={move} moveBody label={label ?? null} />;
  }
  if (full.character === "bunbu") {
    return <BunbuMascot skin={full.skins.bunbu} color={color} size={drawn} mood={bunbuMoodFor(state)} animated={animated} move={move} moveBody label={label ?? null} />;
  }
  return <SkinnedTrombi skin={full.skins.trombi} pose={trombiPoseFor(state)} size={drawn} width={Math.round(drawn * 0.78)} animated={animated} move={move} moveBody label={label ?? null} />;
}

export type BotAvatarOutcome = "flatImage" | "gradientMascot";

/**
 * Pick which of the two ways to render a bot's avatar, given the parsed
 * profile plus whether the image has already failed to load. Kept as a pure
 * function — independent of React state and effects — so both arms can be
 * unit-tested directly: `imageFailed` is set by the `<img>`'s own `onError`,
 * which `renderToStaticMarkup` never fires, so the failure fallback is
 * unreachable from a synchronous render test.
 *
 * The iOS half of this decision is `resolveBotAvatarOutcome` in
 * `ios/Sources/CompanionCore/BotAvatarRendering.swift`, which mirrors this
 * union name for name so the two renderers can be read side by side.
 */
export function resolveBotAvatarOutcome(params: {
  avatarCrop: BotAvatarCrop;
  hasUrl: boolean;
  imageFailed: boolean;
}): BotAvatarOutcome {
  const { avatarCrop, hasUrl, imageFailed } = params;
  if (!hasUrl) return "gradientMascot";
  if (avatarCrop === "mascot") return "gradientMascot";
  if (imageFailed) return "gradientMascot";
  return "flatImage";
}

/**
 * The one renderer for a bot's chosen profile image. Malformed persisted
 * values and images that fail to load both fall back to the animated mascot,
 * so an old/corrupt profile can never leave a broken-image icon in the app.
 */
/**
 * The one size rule (M-20261129-041): a box asks for a mascot, and whatever the
 * bot wears, its silhouette comes out the same size, on the same point. The
 * shape's own body is the reference, and it is never moved: the app already
 * lays a shape out larger than its portrait so the body fills the box (a shape's
 * body is about 63% of its frame, the rest is room for its moves; in the sidebar
 * and the panel that fill is 1.6, `SHAPE_FILL_SCALE`).
 *
 * The mascot is laid out at the size it shows, never enlarged with a CSS
 * transform (#5404): a body in a material is a canvas the engine paints at
 * its laid-out size times the device pixel ratio, and a transform the engine
 * cannot see stretched that bitmap, blurry on every screen. Shrinking works the
 * same way: the art is laid out at the size it shows, and its own rules (a bust
 * under 48px, a skin's detail) follow that size.
 */
export const SHAPE_FILL_SCALE = 1.6;

/** What a bot's avatar draws: its own picture when it wears one, else its character. */
export function mascotTypeOf(bot: BotAvatarProps["bot"]): MascotCharacter | typeof MASCOT_PICTURE {
  const profile = botAvatarProfile(bot);
  if (resolveBotAvatarOutcome({ avatarCrop: profile.avatarCrop, hasUrl: Boolean(profile.avatarUrl), imageFailed: false }) === "flatImage") {
    return MASCOT_PICTURE;
  }
  return botMascotLook(bot.mascotLook).character;
}

/** The box a bot's mascot is laid out in, inside the `size` box it was asked
 * for: the size that gives it the shape's silhouette, centred on the shape's
 * point (`shared/mascot-ink.ts`). A shape answers with today's fill, untouched. */
export function mascotFitBox(bot: BotAvatarProps["bot"], size: number, fillBox = false): { size: number; left: number; top: number; scale: number } {
  const fit = mascotFit(mascotTypeOf(bot), size, fillBox ? SHAPE_FILL_SCALE : 1);
  return { size: fit.drawn, left: fit.left, top: fit.top, scale: fit.scale };
}

/** How much larger (over 1) or smaller (under 1) a bot's avatar is laid out
 * than its box, so every type shows the same silhouette in it. */
export function avatarFitScale(bot: BotAvatarProps["bot"], size: number, fillBox = false): number {
  return mascotFitBox(bot, size, fillBox).scale;
}

export function BotAvatar({ primary, primaryRingClassName, fillBox, ...props }: BotAvatarProps) {
  const size = props.size ?? 44;
  const fit = mascotFitBox(props.bot, size, fillBox);
  // nothing to move: the type already fills its box the way the rule asks
  if (!primary && fit.size === size && fit.left === 0 && fit.top === 0) return <BotAvatarImage {...props} />;
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }} data-primary-bot={primary ? "" : undefined}>
      {fit.size === size && fit.left === 0 && fit.top === 0 ? (
        <BotAvatarImage {...props} />
      ) : (
        <span
          data-mascot-fit=""
          data-mascot-fit-scale={String(fit.scale)}
          className="absolute inline-flex"
          style={{ left: fit.left, top: fit.top, width: fit.size, height: fit.size }}
        >
          <BotAvatarImage {...props} drawSize={fit.size} />
        </span>
      )}
      {primary && <PrimaryBotBadge size={size} ringClassName={primaryRingClassName} label={t("primaryBot.badge")} />}
    </span>
  );
}

function BotAvatarImage({
  bot,
  size = 44,
  label,
  characterMove,
  sidebarAlive,
  mascotRef,
  agentState,
  shapeAlive,
  drawSize,
  ...mascotProps
}: Omit<BotAvatarProps, "primary" | "primaryRingClassName" | "fillBox"> & { drawSize?: number }) {
  const profile = botAvatarProfile(bot);
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => setImageFailed(false), [profile.avatarUrl]);

  const outcome = resolveBotAvatarOutcome({
    avatarCrop: profile.avatarCrop,
    hasUrl: Boolean(profile.avatarUrl),
    imageFailed,
  });

  const look = botMascotLook(bot.mascotLook);
  // a free colour (the mascot picker's ring, #5369) is drawn in place of the bot's named colour
  const bodyColor = (look.bodyColor ?? bot.color) as MausColor;
  const sidebarGaze = Boolean(sidebarAlive && !mascotProps.animated);
  // the size the drawing is laid out at: its box, or the one size rule's size for it
  const drawn = drawSize ?? size;
  const doing = agentState ?? agentStateForBot(bot);
  // a bot that waits for the person is never drawn asleep, a chosen sleeping face included (#11390)
  const state = (doing === "waiting" || waitsForPerson(bot)) && mascotProps.state && ASLEEP_STATES.has(mascotProps.state) ? "idle" : mascotProps.state;
  if (outcome !== "flatImage" && look.character !== "owl") {
    return (
      <CharacterAvatar
        look={look}
        color={bodyColor}
        size={size}
        state={state}
        agentState={doing}
        animated={mascotProps.animated}
        label={label ?? bot.name}
        move={characterMove}
        drawSize={drawSize}
        alive={shapeAlive}
      />
    );
  }
  if (outcome !== "flatImage") {
    return (
      <MausAvatar
        ref={mascotRef}
        skin={bot.mascotSkin}
        move={characterMove}
        {...mascotProps}
        {...(state ? { state } : {})}
        sidebarGaze={sidebarGaze}
        showMouth={false}
        color={bodyColor}
        size={drawn}
        label={label ?? bot.name}
      />
    );
  }

  const radius = avatarCropRadius(profile.avatarCrop);
  const zoom = clampAvatarZoom(bot.avatarZoom ?? 1);
  const focusX = clampAvatarFocus(bot.avatarFocusX ?? 0.5);
  const focusY = clampAvatarFocus(bot.avatarFocusY ?? 0.5);
  const origin = `${focusX * 100}% ${focusY * 100}%`;
  return (
    <span
      className="relative block shrink-0 overflow-hidden bg-raised"
      style={{ width: drawn, height: drawn, borderRadius: radius }}
    >
      <img
        src={profile.avatarUrl}
        alt={label ?? (bot.name ? `${bot.name} avatar` : "Bot avatar")}
        width={drawn}
        height={drawn}
        draggable={false}
        onError={() => setImageFailed(true)}
        className="block size-full max-w-none object-cover"
        style={{
          width: drawn,
          height: drawn,
          objectPosition: origin,
          transform: zoom === 1 ? undefined : `scale(${zoom})`,
          transformOrigin: origin,
        }}
      />
    </span>
  );
}

export function InitialsAvatar({
  initials,
  size = 32,
  fontSize = size * 0.38,
}: {
  initials: string;
  size?: number;
  /** the letters' size; a share of the circle unless a surface sets its own */
  fontSize?: number;
}) {
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-full bg-raised text-ink-secondary font-medium"
      style={{ width: size, height: size, fontSize }}
    >
      {initials}
    </div>
  );
}
