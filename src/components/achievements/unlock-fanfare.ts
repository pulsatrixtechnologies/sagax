// The earned-notification fanfare, the mock-up's own synthesis: a rising noise
// swell, three rising brass notes, then a full chord with a low drum, a
// cymbal-like noise and bells, and a long echo. About three seconds of notes
// plus the tail. No audio file. Scheduled on a context the caller owns, so a
// test can pass a fake and an offline render can pass an offline context.

export const FANFARE_CLOSE_MS = 4_200;

export interface UnlockFanfareGate {
  /** The person's sound switch. Absent or true: on. False: silent. */
  personSound?: boolean;
  /** This computer's notification sounds. False: muted. */
  computerSound: boolean;
  /** The page's audio gate (a gesture, or the desktop shell). */
  audioAllowed: boolean;
}

/** True when the fanfare may be scheduled. Each mute wins on its own. */
export function unlockFanfareAllowed(gate: UnlockFanfareGate): boolean {
  if (gate.personSound === false) return false;
  if (!gate.computerSound) return false;
  if (!gate.audioAllowed) return false;
  return true;
}

/** Schedule the fanfare on `context`, starting just after its current time. */
export function scheduleUnlockFanfare(context: BaseAudioContext, random: () => number = Math.random): void {
  const t0 = context.currentTime + 0.03;
  const comp = context.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 6;
  comp.connect(context.destination);
  const out = context.createGain();
  out.gain.value = 0.9;
  out.connect(comp);
  const delayA = context.createDelay(1);
  const delayB = context.createDelay(1);
  const feedback = context.createGain();
  const wet = context.createGain();
  delayA.delayTime.value = 0.19;
  delayB.delayTime.value = 0.31;
  feedback.gain.value = 0.38;
  wet.gain.value = 0.35;
  out.connect(delayA);
  delayA.connect(delayB);
  delayB.connect(feedback);
  feedback.connect(delayA);
  delayA.connect(wet);
  delayB.connect(wet);
  wet.connect(comp);

  const brass = (frequency: number, at: number, duration: number, level: number) => {
    const filter = context.createBiquadFilter();
    filter.type = "lowpass";
    filter.Q.value = 1.2;
    filter.frequency.setValueAtTime(500, t0 + at);
    filter.frequency.exponentialRampToValueAtTime(4200, t0 + at + 0.09);
    filter.frequency.exponentialRampToValueAtTime(1100, t0 + at + duration);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, t0 + at);
    gain.gain.linearRampToValueAtTime(level, t0 + at + 0.035);
    gain.gain.setValueAtTime(level * 0.85, t0 + at + duration * 0.55);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + duration);
    filter.connect(gain);
    gain.connect(out);
    for (const detune of [-9, 0, 8]) {
      const oscillator = context.createOscillator();
      oscillator.type = "sawtooth";
      oscillator.frequency.value = frequency;
      oscillator.detune.value = detune;
      oscillator.connect(filter);
      oscillator.start(t0 + at);
      oscillator.stop(t0 + at + duration + 0.05);
    }
  };

  const boom = (at: number, frequency: number, level: number) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(frequency * 2.2, t0 + at);
    oscillator.frequency.exponentialRampToValueAtTime(frequency, t0 + at + 0.12);
    gain.gain.setValueAtTime(level, t0 + at);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 1.1);
    oscillator.connect(gain);
    gain.connect(out);
    oscillator.start(t0 + at);
    oscillator.stop(t0 + at + 1.2);
  };

  const noise = (at: number, duration: number, level: number, highpass: number, rise: boolean) => {
    const source = context.createBufferSource();
    const length = Math.max(1, Math.floor(context.sampleRate * duration));
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let index = 0; index < samples.length; index += 1) samples[index] = random() * 2 - 1;
    source.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = highpass;
    const gain = context.createGain();
    if (rise) {
      gain.gain.setValueAtTime(0.0001, t0 + at);
      gain.gain.exponentialRampToValueAtTime(level, t0 + at + duration);
    } else {
      gain.gain.setValueAtTime(level, t0 + at);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + duration);
    }
    source.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    source.start(t0 + at);
  };

  const bell = (frequency: number, at: number, level: number) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(level, t0 + at);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 1.6);
    oscillator.connect(gain);
    gain.connect(out);
    oscillator.start(t0 + at);
    oscillator.stop(t0 + at + 1.7);
  };

  noise(0, 0.42, 0.22, 1800, true);
  brass(196, 0, 0.2, 0.1);
  brass(261.63, 0.14, 0.2, 0.11);
  brass(329.63, 0.28, 0.2, 0.12);
  const hit = 0.44;
  boom(hit, 55, 0.9);
  boom(hit, 82.4, 0.5);
  noise(hit, 1.6, 0.2, 5000, false);
  for (const frequency of [130.81, 196, 261.63, 329.63, 392, 523.25]) brass(frequency, hit, 2.1, 0.085);
  brass(659.25, hit + 0.22, 1.7, 0.07);
  brass(783.99, hit + 0.44, 1.6, 0.07);
  [1046.5, 1568, 2093, 2637].forEach((frequency, index) => bell(frequency, hit + 0.05 + index * 0.07, 0.07));
}

function openDefaultContext(): AudioContext | null {
  const AudioContextClass = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) return null;
  try {
    return new AudioContextClass();
  } catch {
    return null;
  }
}

/** Schedule the fanfare when every gate is open. Returns whether it did.
 *  A caller-supplied context stays open. The default one closes after the tail. */
export function playUnlockFanfare(input: UnlockFanfareGate & {
  context?: BaseAudioContext;
  openContext?: () => BaseAudioContext | null;
  random?: () => number;
}): boolean {
  if (!unlockFanfareAllowed(input)) return false;
  const owned = input.context === undefined && input.openContext === undefined;
  const context = input.context ?? input.openContext?.() ?? (owned ? openDefaultContext() : null);
  if (!context) return false;
  try {
    scheduleUnlockFanfare(context, input.random);
  } catch {
    return false;
  }
  if (owned && typeof (context as AudioContext).close === "function") {
    const live = context as AudioContext;
    setTimeout(() => void live.close().catch(() => undefined), FANFARE_CLOSE_MS);
  }
  return true;
}
