import { liveCallNow, subscribeLiveCall, type LiveCallData } from "./live-call-store";

type CallLevels = { bot: number; mic: number };
type LevelListener = (levels: CallLevels) => void;
const SILENCE: CallLevels = { bot: 0, mic: 0 };
const LEVEL_MS = 50;
const data = new Uint8Array(1024);
const listeners = new Map<string, Set<LevelListener>>();
let timer: ReturnType<typeof setInterval> | undefined;
let stopWatching: (() => void) | undefined;
let activeBotId: string | undefined;
let last = SILENCE;

/** How loud an analyser is now, 0..1 (the same scale as the app's waveform). */
function analyserLevel(analyser: Pick<AnalyserNode, "getByteTimeDomainData"> | null | undefined, data: Uint8Array<ArrayBuffer>): number {
  if (!analyser) return 0;
  analyser.getByteTimeDomainData(data);
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs((data[i] ?? 128) - 128) / 128);
  return Math.min(1, peak * 2.5);
}

/** The levels sent to the window, a little rounded so a quiet line sends nothing new. */
export function callLevels(live: LiveCallData | null, data: Uint8Array<ArrayBuffer>): CallLevels {
  if (!live || live.state.phase === "held" || live.state.phase === "connecting" || live.state.phase === "ended") return SILENCE;
  const { bot, mic } = live.call.analysers;
  const round = (value: number) => Math.round(value * 50) / 50;
  return { bot: round(analyserLevel(bot, data)), mic: live.state.muted ? 0 : round(analyserLevel(mic, data)) };
}

function sampleLevels(botId: string) {
  const levels = callLevels(liveCallNow(), data);
  if (levels.bot === last.bot && levels.mic === last.mic) return;
  last = levels;
  for (const listener of listeners.get(botId) ?? []) listener(levels);
}

function updateSampler() {
  const live = liveCallNow();
  const nextBotId = live && listeners.has(live.botId) ? live.botId : undefined;
  if (nextBotId === activeBotId) return;
  if (timer !== undefined) clearInterval(timer);
  if (activeBotId !== undefined && (last.bot !== 0 || last.mic !== 0)) {
    for (const listener of listeners.get(activeBotId) ?? []) listener(SILENCE);
  }
  last = SILENCE;
  activeBotId = nextBotId;
  timer = nextBotId === undefined ? undefined : setInterval(() => sampleLevels(nextBotId), LEVEL_MS);
}

/** One sample of the call's existing analysers for all indicators on its bot. */
export function subscribeCallLevels(botId: string, listener: LevelListener): () => void {
  const group = listeners.get(botId) ?? new Set<LevelListener>();
  listeners.set(botId, group);
  group.add(listener);
  stopWatching ??= subscribeLiveCall(updateSampler);
  updateSampler();
  if (botId === activeBotId) listener(last);
  return () => {
    group.delete(listener);
    if (group.size === 0) listeners.delete(botId);
    updateSampler();
    if (listeners.size !== 0) return;
    stopWatching?.();
    stopWatching = undefined;
  };
}
