import { speechAlignment, type SpeechAlignment } from "../../../shared/speech-alignment";

export interface SpeechClip {
  blob: Blob;
  alignment?: SpeechAlignment;
  binding?: string;
}

export async function readSpeechClip(response: Response): Promise<SpeechClip> {
  let alignment: SpeechAlignment | undefined;
  const header = response.headers.get("x-speech-alignment");
  if (header) {
    try {
      alignment = speechAlignment(JSON.parse(header));
    } catch {
      // An older server or relay can serve the clip without usable timing.
    }
  }
  return { blob: await response.blob(), alignment, binding: response.headers.get("x-read-aloud-binding") ?? undefined };
}
