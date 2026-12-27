import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { extractTurnAudio, TURN_AUDIO_MAX_COUNT } from "./turn-images.ts";

const IDS = [
  "123e4567-e89b-42d3-a456-426614174010",
  "123e4567-e89b-42d3-a456-426614174011",
  "123e4567-e89b-42d3-a456-426614174012",
  "123e4567-e89b-42d3-a456-426614174013",
  "123e4567-e89b-42d3-a456-426614174014",
] as const;

describe("turn audio admission", () => {
  const temporary: string[] = [];

  const store = (suffix = "") => {
    const root = mkdtempSync(join(tmpdir(), `omb-turn-audio${suffix}-`));
    temporary.push(root);
    return root;
  };

  const audio = (root: string, index: number, extension = ".wav", bytes = 4) => {
    const path = join(root, `${IDS[index]}${extension}`);
    writeFileSync(path, Buffer.alloc(bytes, index + 1));
    return path;
  };

  afterEach(() => {
    for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true });
  });

  it("turns standalone app-owned audio tags into structured audio and keeps the source immutable", () => {
    const root = store();
    const wav = audio(root, 0, ".wav", 7);
    const mp3 = audio(root, 1, ".mp3", 9);
    const source = [
      "what is said here",
      "",
      `<attached-file path="${wav}" name="note.wav" />`,
      "",
      `<attached-file path="${mp3}" name="clip.mp3" />`,
    ].join("\n");

    const audios = extractTurnAudio(source, { attachmentsDir: root });

    expect(source).toContain(wav);
    expect(audios).toEqual([
      { path: wav, mime: "audio/wav", bytes: 7 },
      { path: mp3, mime: "audio/mpeg", bytes: 9 },
    ]);
  });

  it("leaves a path outside the store, a foreign name and prose-adjacent tags as ordinary text", () => {
    const root = store();
    writeFileSync(join(root, "voice-note.wav"), Buffer.alloc(4, 1));
    const outside = join(store(), `${IDS[2]}.wav`);
    const source = [
      `hear <attached-file path="${outside}" name="${IDS[2]}.wav" /> this line`,
      "",
      `<attached-file path="${join(root, "voice-note.wav")}" name="voice-note.wav" />`,
      "",
    ].join("\n");

    expect(extractTurnAudio(source, { attachmentsDir: root })).toEqual([]);
  });

  it("carries at most a voice note's worth of recordings", () => {
    const root = store();
    const lines: string[] = [];
    for (let index = 0; index < TURN_AUDIO_MAX_COUNT + 1; index += 1) {
      const path = audio(root, index, ".opus", 5);
      lines.push(`<attached-file path="${path}" name="clip-${index}.opus" />`, "");
    }

    expect(extractTurnAudio(lines.join("\n"), { attachmentsDir: root })).toHaveLength(TURN_AUDIO_MAX_COUNT);
  });
});