import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { pcmWav } from "./pcm-wav.ts";
import { compressTurn, expandTurn } from "./voice-adpcm.ts";

it("keeps the length and waveform of a recorded turn across changes in amplitude", () => {
  const samples = Int16Array.from({ length: 16001 }, (_, i) =>
    (i < 8000 ? 3000 : 27000) * Math.sin(i * 2 * Math.PI * 440 / 16000));
  const wav = pcmWav(samples, 16000);
  const packed = compressTurn(wav.buffer)!;
  const decoded = expandTurn(packed, wav.length);
  if (!decoded || decoded === "too-long") throw new Error("expected a WAV");
  expect(decoded.slice(0, 44)).toEqual(wav.slice(0, 44));
  const restored = new Int16Array(decoded.buffer, 44);
  let noise = 0;
  let power = 0;
  for (const [i, sample] of samples.entries()) {
    noise += (sample - restored[i]!) ** 2;
    power += sample ** 2;
  }
  expect(noise / power).toBeLessThan(0.01);
});

it("leaves other sample rates and non-PCM files alone", () => {
  const samples = new Int16Array(100);
  expect(compressTurn(pcmWav(samples, 48000).buffer)).toBeNull();
  const wav = pcmWav(samples, 16000);
  wav[20] = 3;
  expect(compressTurn(wav.buffer)).toBeNull();
});

it("matches the Apple encoder and its reconstructed samples on an odd turn", () => {
  const path = new URL("../ios/Tests/CompanionCoreTests/Fixtures/voice-adpcm.json", import.meta.url);
  const fixture = JSON.parse(readFileSync(path, "utf8"));
  const pcm = Uint8Array.from(Buffer.from(fixture.pcm, "base64"));
  const wav = pcmWav(new Int16Array(pcm.buffer), 16000);
  const packed = compressTurn(wav.buffer)!;
  expect(Buffer.from(packed).toString("base64")).toBe(fixture.packed);
  const decoded = expandTurn(packed, wav.length);
  if (!decoded || decoded === "too-long") throw new Error("expected a WAV");
  expect(Buffer.from(decoded.subarray(44)).toString("base64")).toBe(fixture.restored);
});
