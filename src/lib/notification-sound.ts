// The sound a notification plays (Settings > Notifications > Notification
// sound, parity 2E). "system" leaves the platform's own alert sound to the
// notification; the others are short tones drawn here with Web Audio (no
// audio file), played by the page while the notification itself is sent
// silent. Same on-by-default switch as before: muting sounds mutes these.
import { useSyncExternalStore } from "react";
import { webAudioAllowed } from "./audio-gate";
import { localChoice } from "./local-choice";

export const NOTIFICATION_SOUND_CHOICES = ["system", "tick", "double-tick", "chime-a", "chime-b", "blip"] as const;
export type NotificationSound = (typeof NOTIFICATION_SOUND_CHOICES)[number];

export const notificationSoundChoice = localChoice<NotificationSound>("sagax.notificationSound.v1", NOTIFICATION_SOUND_CHOICES, "system");

// #7032: how loud a notification tone is, 0 to 100, kept on this computer and
// synced like the sound choice. Separate from the system volume: it scales the
// tones' own peak gain. A saved preference written before this setting
// existed (the plain sound id, without ":<volume>") keeps playing at the
// volume everyone heard until now, 100.
export const NOTIFICATION_VOLUME_MIN = 0;
export const NOTIFICATION_VOLUME_MAX = 100;
/** The volume a saved preference without one reads as: today's behaviour. */
export const NOTIFICATION_VOLUME_DEFAULT = 100;

export interface NotificationVolumePreference {
  key: string;
  get(): number;
  set(volume: number): void;
  subscribe(listener: () => void): () => void;
  use(): number;
}

function clampNotificationVolume(volume: number): number {
  if (!Number.isFinite(volume)) return NOTIFICATION_VOLUME_DEFAULT;
  return Math.min(NOTIFICATION_VOLUME_MAX, Math.max(NOTIFICATION_VOLUME_MIN, Math.round(volume)));
}

/** The sound id stored under "sagax.notificationSound.v1" with or without a
 * ":<volume>" suffix. The choice reader matches the whole stored value, so
 * when one is stored it reads "<id>:<volume>" as unknown and falls back; the
 * page therefore always goes through here before reading the choice. */
function storedNotificationSoundId(raw: string | null): NotificationSound {
  const id = raw && raw.includes(":") ? raw.slice(0, raw.lastIndexOf(":")) : raw;
  return (NOTIFICATION_SOUND_CHOICES as readonly string[]).includes(id ?? "") ? (id as NotificationSound) : "system";
}

/** Read "sagax.notificationSound.v1" the way Settings and the server wrote
 * it: the sound id alone, or "<id>:<volume>". Both keep working. */
function readNotificationVolume(raw: string | null): number {
  const at = raw?.lastIndexOf(":") ?? -1;
  const text = at < 0 ? "" : raw!.slice(at + 1);
  if (text === "") return NOTIFICATION_VOLUME_DEFAULT;
  const value = Number(text);
  return Number.isFinite(value) ? clampNotificationVolume(value) : NOTIFICATION_VOLUME_DEFAULT;
}

export function notificationVolumePreference(key = "sagax.notificationSound.v1"): NotificationVolumePreference {
  let session: number | undefined;
  const listeners = new Set<() => void>();
  const store = (): Storage | undefined => {
    try { return globalThis.localStorage; } catch { return undefined; }
  };
  const get = (): number => {
    if (session !== undefined) return session;
    try {
      return readNotificationVolume(store()?.getItem(key) ?? null);
    } catch {
      return NOTIFICATION_VOLUME_DEFAULT;
    }
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== key && event.key !== null) return;
    if (event.storageArea && event.storageArea !== store()) return;
    session = undefined;
    for (const listener of listeners) listener();
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    if (listeners.size === 1 && typeof window !== "undefined") window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && typeof window !== "undefined") window.removeEventListener("storage", onStorage);
    };
  };
  const set = (volume: number) => {
    session = clampNotificationVolume(volume);
    try {
      const local = store();
      // Keep whatever is already stored, including a sound id the old
      // `localChoice` reader cannot parse ("tick:40"): replacing it with the
      // fallback here would silently change the sound when only the volume
      // moved. No stored value means the fallback sound.
      const current = local?.getItem(key);
      const id = current !== null && current !== undefined && current.includes(":")
        ? current.slice(0, current.lastIndexOf(":"))
        : notificationSoundChoice.get();
      const value = `${id}:${session}`;
      local?.setItem(key, value);
      if (local?.getItem(key) === value) session = undefined;
    } catch {
      // the visible setting still changes for this session when storage is full
    }
    for (const listener of listeners) listener();
  };
  return { key, get, set, subscribe, use: () => useSyncExternalStore(subscribe, get, () => NOTIFICATION_VOLUME_DEFAULT) };
}

export const notificationVolume = notificationVolumePreference();

/** [frequency Hz, start s, length s, peak gain] per note. */
type Note = readonly [number, number, number, number];

export const NOTIFICATION_TONES: Record<Exclude<NotificationSound, "system">, readonly Note[]> = {
  tick: [[1900, 0, 0.04, 0.25]],
  "double-tick": [[1900, 0, 0.04, 0.25], [1900, 0.11, 0.04, 0.25]],
  "chime-a": [[880, 0, 0.45, 0.22], [1318.5, 0.14, 0.6, 0.18]],
  "chime-b": [[659.25, 0, 0.45, 0.22], [987.77, 0.14, 0.45, 0.18], [1318.5, 0.28, 0.7, 0.14]],
  blip: [[520, 0, 0.12, 0.22], [780, 0.06, 0.14, 0.2]],
};

let context: AudioContext | null = null;

/** The sound to play now: the stored id, whether or not it carries ":<volume>"
 * (notificationSoundChoice alone reads the suffixed value as unknown). */
export function currentNotificationSound(): NotificationSound {
  try {
    return storedNotificationSoundId(globalThis.localStorage?.getItem(notificationVolume.key) ?? null);
  } catch {
    return notificationSoundChoice.get();
  }
}

/** Play a tone once at the saved volume (#7032). Never throws; a refusal (no
 * audio device, a plain browser's autoplay policy) returns false. "system"
 * plays nothing here. */
export function playNotificationSound(choice: NotificationSound = currentNotificationSound(), volume: number = notificationVolume.get()): boolean {
  if (choice === "system") return false;
  try {
    const Ctor: typeof AudioContext | undefined = globalThis.AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return false;
    if (!context && !webAudioAllowed()) return false;
    context ??= new Ctor();
    const audio = context;
    if (audio.state === "suspended") void audio.resume().catch(() => {});
    const start = audio.currentTime + 0.01;
    const level = Math.max(0.0001, clampNotificationVolume(volume) / 100);
    for (const [frequency, at, length, peak] of NOTIFICATION_TONES[choice]) {
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, start + at);
      gain.gain.exponentialRampToValueAtTime(peak * level, start + at + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + at + length);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(start + at);
      oscillator.stop(start + at + length + 0.02);
    }
    return true;
  } catch {
    return false;
  }
}

/** True once the page may play a tone (a plain browser keeps its audio
 * suspended until the person has clicked). Before that, the notification
 * keeps the system sound rather than going silent. */
export function toneReady(): boolean {
  return context?.state === "running";
}

/** What a notification does about its sound: the platform sound (`system`),
 * or silence from the notification and a tone played here. */
export function notificationSoundPlan(soundsOn: boolean, choice: NotificationSound = currentNotificationSound()): { platformSound: boolean; tone: NotificationSound | null } {
  if (!soundsOn) return { platformSound: false, tone: null };
  return choice === "system" ? { platformSound: true, tone: null } : { platformSound: false, tone: choice };
}
