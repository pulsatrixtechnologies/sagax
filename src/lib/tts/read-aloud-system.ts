import { ReadAloudPlayback } from "./read-aloud-playback";
import { estimatedSpeechSeconds, indexAt, readWords, startingWord, wordStarts, type ReadPosition } from "./read-aloud-timing";

/** Web Speech has no media duration or seek API. Boundary events give the
 * actual word, and seeking restarts the same voice at that text offset. */
export class SystemReadAloud extends ReadAloudPlayback {
  readonly words;
  private readonly duration;
  private readonly starts;
  private readonly offsets;
  private utterance?: SpeechSynthesisUtterance;
  private word = 0;
  private offset = 0;
  private time = 0;
  private clock = 0;
  private boundary: number | undefined;

  constructor(private text: string, private voice: SpeechSynthesisVoice | undefined, private synth = window.speechSynthesis) {
    super();
    this.words = readWords(text);
    this.duration = estimatedSpeechSeconds(this.words);
    this.starts = wordStarts(this.words, this.duration);
    this.offsets = this.words.map(({ offset }) => offset);
  }

  start(from?: ReadPosition) {
    this.say(startingWord(this.words, from), from ? undefined : 0);
  }

  seekWord(index: number) { this.say(index); }

  seekTime(time: number) { this.say(Math.max(0, indexAt(this.starts, time))); }

  changeSpeed(speed: number) {
    const paused = this.getSnapshot().status === "paused";
    this.update({ speed });
    if (!paused && this.utterance) this.say(this.word);
  }

  toggle() {
    if (this.getSnapshot().status === "playing") {
      this.synth.pause();
      this.advance();
      cancelAnimationFrame(this.frame);
      this.update({ status: "paused" });
    } else if (this.getSnapshot().status === "paused") {
      if (this.utterance?.rate !== this.getSnapshot().speed) this.say(this.word);
      else {
        this.clock = performance.now();
        this.synth.resume();
        this.update({ status: "playing" });
        this.frame = requestAnimationFrame(this.tick);
      }
    }
  }

  private say(index: number, offset = this.offsets[index]) {
    if (offset === undefined) return this.finish();
    this.dispose();
    // The synthesis queue can remain paused after a cancelled utterance.
    this.synth.resume();
    this.offset = offset;
    this.word = index;
    this.time = this.starts[index] ?? 0;
    this.boundary = undefined;
    const utterance = new window.SpeechSynthesisUtterance(this.text.slice(offset));
    this.utterance = utterance;
    if (this.voice) utterance.voice = this.voice;
    utterance.rate = this.getSnapshot().speed;
    this.update({ status: "loading", word: this.word, time: this.time, duration: this.duration });
    utterance.onstart = () => {
      if (this.utterance !== utterance) return;
      this.clock = performance.now();
      this.update({ status: "playing" });
      this.frame = requestAnimationFrame(this.tick);
    };
    utterance.onboundary = (event) => {
      if (this.utterance !== utterance || event.name !== "word" || this.getSnapshot().status !== "playing") return;
      this.boundary = Math.max(index, indexAt(this.offsets, this.offset + event.charIndex));
      this.word = this.boundary;
      this.time = this.starts[this.word] ?? this.time;
      this.clock = performance.now();
      this.update({ word: this.word, time: this.time });
    };
    utterance.onend = () => { if (this.utterance === utterance) this.finish(); };
    utterance.onerror = () => { if (this.utterance === utterance) this.finish("This Mac could not play its selected voice."); };
    try {
      this.synth.speak(utterance);
    } catch {
      this.finish("This Mac could not start its selected voice.");
    }
  }

  private advance() {
    const now = performance.now();
    const limit = this.boundary === undefined ? this.duration : this.starts[this.boundary + 1] ?? this.duration;
    this.time = Math.min(limit, this.time + (now - this.clock) / 1000 * this.getSnapshot().speed);
    this.clock = now;
    this.word = this.boundary ?? Math.max(0, indexAt(this.starts, this.time));
    this.update({ time: this.time, word: this.word });
  }

  private tick = () => {
    this.advance();
    this.frame = requestAnimationFrame(this.tick);
  };

  protected dispose() {
    cancelAnimationFrame(this.frame);
    if (!this.utterance) return;
    this.utterance.onstart = this.utterance.onboundary = this.utterance.onend = this.utterance.onerror = null;
    this.utterance = undefined;
    this.synth.cancel();
  }
}
