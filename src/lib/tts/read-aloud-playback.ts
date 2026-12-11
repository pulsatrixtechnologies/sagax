import { readableError } from "../plain-error";
import { estimatedSpeechSeconds, indexAt, readWords, startingWord, wordStarts, type ReadPosition, type ReadWord } from "./read-aloud-timing";
import type { SpeechClip } from "./speech-clip";

export const READ_ALOUD_SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

export interface ReadingSnapshot {
  status: "loading" | "playing" | "paused";
  time: number;
  duration: number;
  word: number;
  speed: number;
}

export abstract class ReadAloudPlayback {
  abstract readonly words: ReadWord[];
  private readonly listeners = new Set<() => void>();
  private snapshot: ReadingSnapshot = { status: "loading", time: 0, duration: 0, word: -1, speed: 1 };
  protected frame = 0;
  private resolve!: (error?: string) => void;
  readonly finished = new Promise<string | undefined>((resolve) => { this.resolve = resolve; });

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  getSnapshot = () => this.snapshot;

  protected update(next: Partial<ReadingSnapshot>) {
    this.snapshot = { ...this.snapshot, ...next };
    for (const listener of this.listeners) listener();
  }

  protected finish(error?: string) {
    this.dispose();
    this.resolve(error);
  }

  stop() { this.finish(); }

  protected abstract dispose(): void;
  abstract start(from?: ReadPosition): void;
  abstract seekWord(index: number): void;
  abstract seekTime(time: number): void;
  abstract toggle(): void;
  abstract changeSpeed(speed: number): void;
}

type Clip = {
  text: string;
  words: ReadWord[];
  firstWord: number;
  duration: number;
  starts: number[];
  rendered?: Promise<SpeechClip | Error>;
};

function makeClips(utterances: string[], words: ReadWord[]): Clip[] {
  return utterances.map((text) => {
    const clipWords = readWords(text);
    const firstWord = words.length;
    for (const word of clipWords) words.push(word);
    const duration = estimatedSpeechSeconds(clipWords);
    return { text, words: clipWords, firstWord, duration, starts: wordStarts(clipWords, duration) };
  });
}

export class ClipReadAloud extends ReadAloudPlayback {
  readonly words: ReadWord[] = [];
  private readonly clips: Clip[];
  private audio?: HTMLAudioElement;
  private url?: string;
  private generation = 0;
  private current = -1;
  private disposed = false;
  private playAttempt = 0;
  private binding?: Promise<string | undefined>;

  constructor(utterances: string[], private render: (text: string, binding?: string) => Promise<SpeechClip>, private prefetch: number) {
    super();
    this.clips = makeClips(utterances, this.words);
  }

  start(from?: ReadPosition) {
    if (from) this.seekWord(startingWord(this.words, from));
    else if (this.clips.length) void this.load(0, { proportion: 0 });
    else this.finish();
  }

  seekWord(index: number) {
    if (this.disposed) return;
    const clip = this.clips.findLastIndex(({ firstWord, words }) => words.length && firstWord <= index);
    if (clip < 0) return this.finish();
    const word = Math.min(index - this.clips[clip]!.firstWord, this.clips[clip]!.words.length - 1);
    if (this.current === clip && this.audio && this.getSnapshot().status !== "loading") {
      this.seekCurrent(this.clips[clip]!.starts[word]!);
    } else void this.load(clip, { word });
  }

  seekTime(time: number) {
    if (this.disposed) return;
    let remaining = Math.max(0, time);
    const clip = this.clips.findIndex(({ duration }, index) => {
      if (remaining < duration || index === this.clips.length - 1) return true;
      remaining -= duration;
      return false;
    });
    if (clip < 0) return;
    if (this.current === clip && this.audio && this.getSnapshot().status !== "loading") this.seekCurrent(remaining);
    else void this.load(clip, { proportion: remaining / (this.clips[clip]!.duration || 1) });
  }

  private seekCurrent(time: number) {
    if (!this.audio) return;
    this.audio.currentTime = Math.min(time, this.clips[this.current]!.duration);
    this.paint();
    if (this.audio.paused) this.toggle();
  }

  toggle() {
    const audio = this.audio;
    if (!audio || this.getSnapshot().status === "loading") return;
    if (audio.paused) this.play(audio);
    else {
      this.playAttempt++;
      audio.pause();
      cancelAnimationFrame(this.frame);
      this.paint();
      this.update({ status: "paused" });
    }
  }

  changeSpeed(speed: number) {
    if (this.audio) this.audio.playbackRate = speed;
    this.update({ speed });
  }

  private getClip(index: number) {
    const clip = this.clips[index]!;
    if (clip.rendered) return clip.rendered;
    const bind = this.binding;
    const rendered = bind ? bind.then((binding) => this.render(clip.text, binding)) : this.render(clip.text);
    // Await the first clip before prefetch so later requests know its payer.
    this.binding ??= rendered.then(({ binding }) => binding);
    void this.binding.catch(() => {});
    return clip.rendered = rendered.catch((error: unknown) => new Error(readableError(error)));
  }

  private async load(index: number, at: { word: number } | { proportion: number }) {
    const generation = ++this.generation;
    this.releaseAudio();
    this.current = index;
    this.paint(0, "loading");
    const end = Math.min(index + this.prefetch, this.clips.length);
    for (let next = index; next < end; next++) void this.getClip(next);
    const rendered = await this.getClip(index);
    if (generation !== this.generation) return;
    if (rendered instanceof Error) return this.finish(rendered.message);
    this.openAudio(index, rendered, at);
  }

  private openAudio(index: number, rendered: SpeechClip, at: { word: number } | { proportion: number }) {
    const clip = this.clips[index]!;
    const url = URL.createObjectURL(rendered.blob);
    const audio = new Audio(url);
    this.url = url;
    this.audio = audio;
    audio.playbackRate = this.getSnapshot().speed;
    audio.onloadedmetadata = () => {
      if (this.audio !== audio) return;
      if (Number.isFinite(audio.duration)) clip.duration = audio.duration;
      clip.starts = wordStarts(clip.words, clip.duration, rendered.alignment);
      const start = "word" in at ? (clip.starts[at.word] ?? 0) : at.proportion * clip.duration;
      if (start > 0) audio.currentTime = Math.min(start, clip.duration);
      this.paint();
      this.play(audio);
    };
    audio.onended = () => {
      if (this.audio !== audio) return;
      if (index + 1 === this.clips.length) this.finish();
      else void this.load(index + 1, { proportion: 0 });
    };
    audio.onerror = () => this.finish("The generated voice clip couldn't be played.");
  }

  private play(audio: HTMLAudioElement) {
    const attempt = ++this.playAttempt;
    void audio.play().then(() => {
      if (this.audio !== audio || attempt !== this.playAttempt || audio.paused) return;
      this.paint(undefined, "playing");
      this.frame = requestAnimationFrame(this.tick);
    }, () => {
      if (this.audio === audio && attempt === this.playAttempt) this.finish("The generated voice clip couldn't be played.");
    });
  }

  private tick = () => {
    if (!this.audio || this.audio.paused) return;
    this.paint();
    this.frame = requestAnimationFrame(this.tick);
  };

  private paint(position = this.audio?.currentTime ?? 0, status = this.getSnapshot().status) {
    const clip = this.clips[this.current]!;
    const word = indexAt(clip.starts, position);
    const offset = this.clips.slice(0, this.current).reduce((sum, part) => sum + part.duration, 0);
    const duration = this.clips.reduce((sum, part) => sum + part.duration, 0);
    this.update({ status, time: offset + position, duration, word: word < 0 ? -1 : clip.firstWord + word });
  }

  private releaseAudio() {
    cancelAnimationFrame(this.frame);
    const audio = this.audio;
    this.audio = undefined;
    if (audio) {
      audio.onloadedmetadata = audio.onerror = audio.onended = null;
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = undefined;
  }

  protected dispose() {
    this.disposed = true;
    this.generation++;
    this.releaseAudio();
  }
}
