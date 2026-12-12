import { speechAlignment } from "../../shared/speech-alignment.ts";
import type { Audio } from "./elevenlabs.ts";

type FishAlignedEvent = {
  audio_base64?: string;
  chunk_seq: number;
  chunk_audio_offset_sec: number;
  alignment?: { audio_duration?: number; segments?: Array<{ text?: string; start?: number }> };
};

function segmentStarts(text: string, events: FishAlignedEvent[]) {
  const timings: number[] = [];
  let cursor = 0;
  let previous = 0;
  let audioEnd = 0;
  const source = text.toLowerCase();
  for (const { alignment, chunk_audio_offset_sec: offset } of events) {
    if (!Array.isArray(alignment?.segments) || !Number.isFinite(offset)) continue;
    if (typeof alignment.audio_duration === "number" && Number.isFinite(alignment.audio_duration)) {
      audioEnd = Math.max(audioEnd, offset + alignment.audio_duration);
    }
    for (const { text: label, start } of alignment.segments) {
      if (typeof label !== "string" || !label.trim() || typeof start !== "number" || !Number.isFinite(start)) continue;
      const found = source.indexOf(label.toLowerCase().trim(), cursor);
      const time = Math.round((offset + start) * 1000) / 1000;
      if (found < 0 || time < previous) continue;
      // Fill punctuation and normalized words between the provider's anchors.
      while (timings.length < found) timings.push(previous + (time - previous) * (timings.length - cursor) / Math.max(1, found - cursor));
      timings.push(time);
      cursor = timings.length;
      previous = time;
    }
  }
  if (!timings.length) return undefined;
  const end = Math.max(previous, audioEnd);
  while (timings.length < text.length) {
    const portion = (timings.length - cursor) / (text.length - cursor);
    timings.push(previous + (end - previous) * portion);
  }
  return speechAlignment(timings.map((start) => Math.round(start * 1000) / 1000));
}

export async function alignedFishAudio(response: Response, text: string): Promise<Audio> {
  const chunks: Buffer[] = [];
  const snapshots = new Map<number, FishAlignedEvent>();
  for (const event of (await response.text()).split(/\r?\n\r?\n/)) {
    const data = event.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
    if (!data || data === "[DONE]") continue;
    let frame: FishAlignedEvent;
    try { frame = JSON.parse(data) as FishAlignedEvent; }
    catch { throw new Error("Fish Audio returned invalid timestamp data."); }
    if (typeof frame?.audio_base64 === "string") chunks.push(Buffer.from(frame.audio_base64, "base64"));
    if (frame?.alignment && Number.isInteger(frame.chunk_seq)) snapshots.set(frame.chunk_seq, frame);
  }
  const bytes = Buffer.concat(chunks);
  if (!bytes.byteLength) throw new Error("Fish Audio returned empty audio. Try again.");
  const timeline = [...snapshots.values()].sort((a, b) => a.chunk_seq - b.chunk_seq);
  return { bytes, mime: "audio/mpeg", alignment: segmentStarts(text, timeline) };
}
