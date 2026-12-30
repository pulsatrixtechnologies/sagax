// Types only, so contracts and the drivers share the turn's audio without
// a runtime import between them.
/** An audio file already admitted to the private attachment store, offered
 * as the recording itself to a model whose row says it listens. */
export interface TurnAudioInput {
  path: string;
  mime: "audio/mpeg" | "audio/mp4" | "audio/aac" | "audio/wav" | "audio/ogg" | "audio/opus" | "audio/flac";
  bytes: number;
}