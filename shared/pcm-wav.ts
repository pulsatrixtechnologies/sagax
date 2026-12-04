/** Wrap mono PCM samples or their little-endian bytes in a playable WAV file. */
export function pcmWav(samples: Int16Array | Uint8Array, rate: number): Uint8Array<ArrayBuffer> {
  const dataBytes = samples.byteLength;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  const ascii = (at: number, text: string) => {
    for (let i = 0; i < text.length; i++) bytes[at + i] = text.charCodeAt(i);
  };
  ascii(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, "WAVE");
  ascii(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, "data");
  view.setUint32(40, dataBytes, true);
  if (samples instanceof Uint8Array) {
    bytes.set(samples, 44);
  } else {
    for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, samples[i]!, true);
  }
  return bytes;
}
