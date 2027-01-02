// The messages between the main app page (every floating bot's brain) and a
// floating bot's window (a dumb renderer). Mirrors the validation in
// electron/floating-bot-window.mjs, which checks every payload in main.

import type { Liveliness, MascotTask } from "./behavior";
import type { FloatingContext } from "./gauge";
import type { MascotLook } from "../../../shared/mascot-look";
import type { FloatingTheme } from "./theme";
import type { CallPhase } from "@/lib/voice-mode/call-machine";
import type { CallSettings } from "@/lib/voice-mode/call-settings";
import type { VoiceModeSettings } from "../../../shared/voice-mode";

export type FloatingPose = "idle" | "think" | "speak" | "celebrate" | "alert" | "sleep";

/**
 * Something that just happened, for the mascot to react to: a nudge to the
 * person (a dog barks), an achievement (it turns in circles), its own snooze
 * (it lies down and sleeps before it hides).
 */
export type FloatingCueKind = "nudge" | "achievement" | "snooze" | "refusal";
export interface FloatingCue {
  kind: FloatingCueKind;
  /** When (ms); a new value is a new cue. */
  at: number;
}
export type { MascotTask };
export type FloatingBalloonKind = "chat" | "thinking" | "approval" | "error";

export interface FloatingMenuItem {
  id: string;
  label: string;
  checked?: boolean;
  /** A line between groups (its label is not shown). */
  type?: "separator";
  /** Greyed out: shown, not chosen. */
  enabled?: boolean;
  /** A submenu (one level): "Switch bot", "Moves", the desktop options. */
  items?: FloatingMenuItem[];
}

/** A menu item's id: "switch:" and a bot id fit. */
export const MENU_ID = /^[a-zA-Z0-9:_-]{1,80}$/;

export interface FloatingAvatar {
  /** A data: URL on the desktop (the window fetches nothing); the app's own URL in the browser overlay. */
  src: string;
  crop: "circle" | "rounded" | "square";
  zoom: number;
  focusX: number;
  focusY: number;
}

export interface FloatingBalloon {
  kind: FloatingBalloonKind;
  title?: string;
  /** What the person last asked, shown small above the answer. */
  asked?: string;
  /** Earlier exchanges of this conversation, oldest first: scroll up to read them. */
  history?: { asked: string; text: string }[];
  text: string;
  streaming: boolean;
  truncated: boolean;
  /** The "Open in the app" link. */
  open: string;
  /** The close button's accessible name. */
  close: string;
  /**
   * The composer row (the app's, at the balloon's scale): the field's label
   * and hint, Send, and, when given, the clip's label and the model chip's
   * text (both open the app's own composer on this thread).
   */
  input: { label: string; placeholder: string; send: string; attach?: string; model?: string; modelTitle?: string } | null;
}

/**
 * The live voice call with this bot, as the mascot shows it (the brain runs
 * the call, live-call-store.ts; the window only draws it and reports clicks).
 */
export interface FloatingCall {
  phase: CallPhase;
  muted: boolean;
  /** the bot's voice is audible now (a click on the mascot interrupts it) */
  botAudible: boolean;
  /** push to talk (a hold-to-talk button), else hands-free */
  push: boolean;
  /** when the call started (Date.now() in the app) */
  startedAt: number;
  /** the person's words so far, or the bot's sentence now audible */
  line: string;
  transcript: { id: string; who: "you" | "bot"; text: string; interrupted?: boolean }[];
  note: string | null;
  /** "Try again" means something for this note (the microphone); absent: shown */
  noteRetry?: boolean;
  notice: string | null;
  settings: VoiceModeSettings;
  callSettings: CallSettings;
  /** the voices to pick from, once asked for ("voices") */
  voices: { id: string; label: string }[] | null;
  voicesError: string | null;
  enrollment: { state: "none" | "enrolled" | "failed" } | { state: "recording"; share: number };
  previewing: { id: string; loading: boolean } | null;
  /** Live captions beside the mascot (the call settings' switch; on when absent). */
  captions?: boolean;
}

/** A row of the mascot's activity tray: an approval its bot waits on, or work it runs (tray.ts). */
export interface FloatingTrayItem {
  /** Opaque ("a0", "r1"): the brain keeps what it stands for. */
  id: string;
  kind: "approval" | "running";
  title: string;
  detail: string;
  /** Stop shows (an approval's Stop declines it). */
  canStop: boolean;
  /** The row opens its thread in the app. */
  canOpen: boolean;
  /** Confirmed only once its whole request was read: the row opens the chat instead of allowing. */
  review?: boolean;
  /** Its detail is all that Allow covers: drawn whole, on as many lines as it takes. */
  whole?: boolean;
}

/** The activity tray, while it is open. */
export interface FloatingTray {
  loading: boolean;
  items: FloatingTrayItem[];
}

/** What waits on the person in this bot's conversations, kept up to date while the tray is closed (waiting.ts). */
export interface FloatingWaiting {
  /** Every open approval, as the tray lists them. */
  count: number;
  /** The newest one, in words. */
  latest: string;
  /** When the newest one was raised (ms): a later one is an arrival. */
  at: number;
  /** The person took the count off the mascot (Customize): only the field's bell says it. */
  hidden?: boolean;
}

/** A tray row's buttons: Allow (an approval), Stop, or open its thread in the app. */
export type FloatingWorkAction = "allow" | "stop" | "open";
export const TRAY_ID = /^[ar][0-9]{1,2}$/;

/** What the mascot's call controls ask of the brain. */
export type FloatingCallAction =
  | "start" | "end" | "mute" | "unmute" | "hold" | "resume" | "interrupt" | "retry"
  | "talk" | "release" | "voices" | "enroll" | "forget" | "preview" | "settings" | "call-settings";
export const CALL_ACTIONS: ReadonlySet<FloatingCallAction> = new Set<FloatingCallAction>([
  "start", "end", "mute", "unmute", "hold", "resume", "interrupt", "retry", "talk", "release", "voices", "enroll", "forget", "preview", "settings", "call-settings",
]);

/** How loud each side of the call is now, 0..1 (its own light channel, many times a second). */
export interface FloatingCallLevels {
  bot: number;
  mic: number;
}

export interface FloatingSnapshot {
  v: 1;
  /** The bot's id: the balloon remembers its size and place per bot. */
  id?: string;
  name: string;
  /** The character's accessible name. */
  label: string;
  color: string;
  skin: string;
  avatar: FloatingAvatar | null;
  pose: FloatingPose;
  reduced: boolean;
  /** The Hibou 98 skin is worn: retro balloon and Trombi's sparkle. */
  retro: boolean;
  /** Bumped when a reply settles; the window plays its sparkle on a change. */
  sparkle: number;
  locale: string;
  menu: FloatingMenuItem[];
  balloon: FloatingBalloon | null;
  /** The bot's work, for the mascot: it flies off while "working" (when flyAway). */
  task: MascotTask;
  /** The Tamagotchi meter, 0..1, kept by the brain per bot. */
  mood: number;
  /** The "Fly away during tasks" setting. */
  flyAway: boolean;
  /** Short texts the mascot shows: the mood meter's label, the parked badge's, its hoot. */
  hints: { mood: string; working: string; hoot?: string; pin?: string; call?: string };
  /** The "Activity level" setting; normal when absent. */
  liveliness?: Liveliness;
  /** The followed thread's context use, for the energy bar; null before its first turn. */
  context?: FloatingContext | null;
  /** The character this bot wears on the desktop (mascots.tsx); the owl when absent. */
  mascot?: MascotLook;
  /** The app's theme (skin and brand accent), for the balloon; the window's default when absent. */
  theme?: FloatingTheme;
  /** The live voice call with this bot, when there is one. */
  call?: FloatingCall | null;
  /** The activity tray, while it is open (the mascot's count, the field's bell, the menu). */
  tray?: FloatingTray | null;
  /** A press on the mascot starts point and chat instead of opening its field. */
  point?: boolean;
  /** What waits on the person; null when nothing does. */
  waiting?: FloatingWaiting | null;
  /** The prompt field that comes out under the pointer; null when the person hid it (Customize). */
  field?: { label: string; placeholder: string; send: string } | null;
  /** The last thing that happened to the person (a nudge, an achievement), for the mascot to react to. */
  cue?: FloatingCue | null;
}


/**
 * "point" is a press on the mascot where the desktop app can point at the
 * screen (snapshot.point): it starts point and chat (#11705).
 * "click" opens or closes the balloon (a double click, or Enter); "play" is a
 * single click on the mascot and "pet" a stroke over it (both raise its mood).
 */
export type FloatingEvent =
  | { type: "click" | "context" | "dismiss" | "open" | "play" | "pet" | "point" }
  | { type: "menu"; id: string }
  | { type: "send"; text: string }
  | { type: "call"; action: FloatingCallAction; voice?: string; patch?: Record<string, string | number | boolean> }
  /** The mascot's count or the field's bell: open or close the activity tray. */
  | { type: "tray"; open: boolean }
  /** A tray row's button. */
  | { type: "work"; action: FloatingWorkAction; id: string };

export interface FloatingRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where a floating window stands, the work area of its display, and the pointer (screen coordinates). */
export interface FloatingGeometry {
  bounds: FloatingRect;
  workArea: FloatingRect;
  cursor: { x: number; y: number } | null;
  /** The character's own box on the screen, once the page has reported it (main keeps it on a display). */
  body?: FloatingRect;
  /** How far the window may reach (macOS, next to a neighbouring display); absent sides are free. */
  limits?: { left?: number; right?: number; top?: number; bottom?: number } | null;
}

/** window.floatingBotWindow, from electron/floating-bot-preload.cjs. */
export interface FloatingWindowBridge {
  /** Optional: an older main process lacks these and the mascot simply stays put. */
  geometry?(): Promise<FloatingGeometry | null>;
  /** Ask to be told where the pointer is as it moves, or stop (optional with onPointer: an older main process is asked with geometry()). */
  watchPointer?(on: boolean): void;
  onPointer?(callback: (geometry: FloatingGeometry | null) => void): () => void;
  moveTo?(x: number, y: number): Promise<FloatingRect | null>;
  /** While on, the mascot moves its own window and main does not save the spot. */
  autopilot?(on: boolean): void;
  moveBy(dx: number, dy: number): Promise<{ x: number; y: number } | null>;
  moved(): void;
  /** Size the window to what is drawn, keeping the character's corner in place (bottom-right unless said otherwise). */
  resize(width: number, height: number, anchor?: { x: "left" | "right"; y: "top" | "bottom" }): Promise<unknown>;
  /** Where the character is drawn in the window: main keeps that box on screen (optional: an older preload lacks it). */
  /** `keep`: what hangs on the character (the input pill), kept on screen with it (an older preload drops it). */
  setBody?(rect: FloatingRect, keep?: FloatingRect | null): void;
  /** A new layout of the window: this size, moved so the character stays put on the screen (optional: an older preload lacks it). */
  frame?(width: number, height: number, body: FloatingRect, from?: FloatingRect): Promise<FloatingRect | null>;
  setInteractive(on: boolean): void;
  setFocusable(on: boolean): void;
  send(event: FloatingEvent): void;
  ready(): void;
  onState(callback: (state: FloatingSnapshot) => void): () => void;
  /** The mascot's menu, natively, at this point of the page (optional: an older preload lacks it). */
  popupMenu?(x: number, y: number): void;
  /** The call's levels (optional: an older preload lacks it). */
  onLevel?(callback: (levels: FloatingCallLevels) => void): () => void;
  /** A move chosen in the native menu's "Moves" (optional: an older preload lacks it). */
  onMove?(callback: (clip: string) => void): () => void;
}

/** window.ogb.floatingBots, from electron/preload.cjs (the local main page only). */
export interface FloatingBotsBridge {
  open(botId: string, alwaysOnTop: boolean): Promise<boolean>;
  close(botId: string): Promise<boolean>;
  setAlwaysOnTop(botId: string, on: boolean): Promise<boolean>;
  list(): Promise<string[]>;
  update(botId: string, snapshot: FloatingSnapshot): void;
  /** The call's levels for that bot's window (optional: an older preload lacks it). */
  level?(botId: string, levels: FloatingCallLevels): void;
  onEvent(cb: (value: { botId: string; event: FloatingEvent }) => void): () => void;
  onClosed(cb: (value: { botId: string }) => void): () => void;
  /** A window is ready but has no state: send it again (optional: an older preload lacks it). */
  onWant?(cb: (value: { botId: string }) => void): () => void;
  /** "Switch bot": that window now stands for another bot, in place (optional: an older preload lacks it). */
  rekey?(fromId: string, toId: string): Promise<boolean>;
  /** This account's page is on screen again after a switch: the windows were closed meanwhile, open them again (optional: an older preload lacks it). */
  onShown?(cb: () => void): () => void;
  /** The mascot's call hotkey: on or off, its keys, and whether holds are read (optional: an older preload lacks it). */
  hotkey?(config: { enabled: boolean; accelerator: string; hold: boolean }): Promise<{ registered: string | null; conflict: boolean } | null>;
  /** The hotkey was pressed: a tap, a hold or the release of a hold (optional: an older preload lacks it). */
  onHotkey?(cb: (value: { kind: string }) => void): () => void;
}

const POSES = new Set<FloatingPose>(["idle", "think", "speak", "celebrate", "alert", "sleep"]);
const TASKS = new Set<MascotTask>(["idle", "working", "waiting", "error"]);

/** A snapshot from an older brain may lack the mascot's fields: fill them in. */
export function mascotFields(snapshot: Partial<FloatingSnapshot>): Pick<FloatingSnapshot, "task" | "mood" | "flyAway" | "hints" | "liveliness"> {
  const mood = typeof snapshot.mood === "number" && Number.isFinite(snapshot.mood) ? Math.min(1, Math.max(0, snapshot.mood)) : 0.6;
  return {
    task: TASKS.has(snapshot.task as MascotTask) ? (snapshot.task as MascotTask) : "idle",
    mood,
    flyAway: snapshot.flyAway !== false,
    hints: {
      mood: typeof snapshot.hints?.mood === "string" ? snapshot.hints.mood : "",
      working: typeof snapshot.hints?.working === "string" ? snapshot.hints.working : "",
      ...(typeof snapshot.hints?.hoot === "string" ? { hoot: snapshot.hints.hoot } : {}),
      ...(typeof snapshot.hints?.pin === "string" ? { pin: snapshot.hints.pin } : {}),
      ...(typeof snapshot.hints?.call === "string" ? { call: snapshot.hints.call } : {}),
    },
    liveliness: snapshot.liveliness === "calm" || snapshot.liveliness === "lively" ? snapshot.liveliness : "normal",
  };
}

/** The renderer's own check of an incoming snapshot (main already validated it). */
export function isFloatingSnapshot(value: unknown): value is FloatingSnapshot {
  if (!value || typeof value !== "object") return false;
  const snapshot = value as Partial<FloatingSnapshot>;
  return (
    snapshot.v === 1 &&
    typeof snapshot.name === "string" &&
    POSES.has(snapshot.pose as FloatingPose) &&
    Array.isArray(snapshot.menu) &&
    snapshot.menu.every((item) => item && MENU_ID.test(item.id) && typeof item.label === "string" && (item.items === undefined || Array.isArray(item.items)))
  );
}

/** The brain's check of what came back from a window (main already validated it). */
export function isFloatingEvent(value: unknown): value is FloatingEvent {
  if (!value || typeof value !== "object") return false;
  const event = value as { type?: unknown; id?: unknown; text?: unknown; action?: unknown };
  if (event.type === "call") return CALL_ACTIONS.has(event.action as FloatingCallAction);
  if (event.type === "menu") return typeof event.id === "string" && MENU_ID.test(event.id);
  if (event.type === "send") return typeof event.text === "string" && event.text.trim().length > 0;
  if (event.type === "tray") return typeof (event as { open?: unknown }).open === "boolean";
  if (event.type === "work") return (event.action === "allow" || event.action === "stop" || event.action === "open") && typeof event.id === "string" && TRAY_ID.test(event.id);
  return ["click", "context", "dismiss", "open", "play", "pet", "point"].includes(event.type as string);
}
