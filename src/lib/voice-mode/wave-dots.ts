// One row of dots for the call bar. Levels come from the call's existing
// analysers (the same peak scale as the level sampler), never a new
// microphone path. Under reduced motion the dots show that level as it is;
// otherwise each dot keeps a short trail so a loud moment fades out.

export const WAVE_DOTS = 16;

/** Peak of one slice of a time-domain buffer, 0..1, times 2.5 like the call levels. */
export function bufferDotLevels(samples: ArrayLike<number> | null, bars = WAVE_DOTS): number[] {
  const out = Array.from({ length: bars }, () => 0);
  if (!samples || samples.length === 0) return out;
  const span = Math.max(1, Math.floor(samples.length / bars));
  for (let i = 0; i < bars; i++) {
    let peak = 0;
    const start = i * span;
    const end = i === bars - 1 ? samples.length : Math.min(samples.length, start + span);
    for (let j = start; j < end; j++) peak = Math.max(peak, Math.abs((samples[j] ?? 128) - 128) / 128);
    out[i] = Math.min(1, peak * 2.5);
  }
  return out;
}

type TimeAnalyser = { getByteTimeDomainData(data: Uint8Array<ArrayBuffer>): void };

/** The louder of the two analysers at each dot. Quiet phases and a muted mic stay at 0. */
export function sampleCallDots(
  analysers: { mic: TimeAnalyser | null; bot: TimeAnalyser | null },
  quiet: boolean,
  muted: boolean,
): number[] {
  if (quiet) return bufferDotLevels(null);
  const read = (analyser: TimeAnalyser | null): number[] => {
    if (!analyser) return bufferDotLevels(null);
    const data = new Uint8Array(1024);
    analyser.getByteTimeDomainData(data);
    return bufferDotLevels(data);
  };
  const bot = read(analysers.bot);
  const mic = muted ? bufferDotLevels(null) : read(analysers.mic);
  return bot.map((level, index) => Math.max(level, mic[index] ?? 0));
}

/** Keep a fading trail of the previous frame. Reduced motion drops the trail. */
export function fadeDots(current: readonly number[], previous: readonly number[] | null, reduced: boolean): number[] {
  if (reduced || !previous) return current.slice();
  return current.map((level, index) => Math.max(level, (previous[index] ?? 0) * 0.72));
}

/** Dim dots stay visible; a full level is solid, in the mascot's colour. */
export function waveDotOpacity(level: number): number {
  const clamped = Math.min(1, Math.max(0, level));
  return 0.18 + clamped * 0.82;
}
