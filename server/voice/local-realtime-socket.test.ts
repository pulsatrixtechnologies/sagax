import { describe, expect, it } from "vitest";

import { createLocalRealtimeSocket, type LocalVoiceEngine } from "./local-realtime-socket.ts";
import { bytesOfPcm16, pcm16Of } from "./phone-audio.ts";
import { REALTIME_SAMPLE_RATE } from "./realtime-call.ts";

function tone(ms: number, level = 9_000): Int16Array {
  return Int16Array.from({ length: (REALTIME_SAMPLE_RATE * ms) / 1000 }, (_, i) => Math.round(Math.sin((2 * Math.PI * 300 * i) / REALTIME_SAMPLE_RATE) * level));
}

function pcmStream(samples: Int16Array, parts = 3): ReadableStream<Uint8Array> {
  const bytes = bytesOfPcm16(samples);
  // cut on odd bytes: a chunk may end between the two bytes of a sample
  const size = Math.floor(bytes.length / parts) | 1;
  return new ReadableStream({
    start(controller) {
      for (let at = 0; at < bytes.length; at += size) controller.enqueue(bytes.subarray(at, at + size));
      controller.close();
    },
  });
}

async function opened(engine: LocalVoiceEngine, onFailure?: (role: string) => void) {
  const socket = createLocalRealtimeSocket(engine, onFailure ? { onFailure } : {});
  const events: Array<Record<string, any>> = [];
  const closes: unknown[] = [];
  socket.onmessage = (event) => { events.push(JSON.parse(String(event.data)) as Record<string, any>); };
  socket.onclose = (event) => { closes.push((event as { code?: number }).code); };
  await new Promise<void>((resolve) => { socket.onopen = () => resolve(); });
  const append = (samples: Int16Array) => socket.send(JSON.stringify({ type: "input_audio_buffer.append", audio: Buffer.from(bytesOfPcm16(samples)).toString("base64") }));
  const say = (text: string) => socket.send(JSON.stringify({ type: "conversation.item.create", item: { type: "force_message", role: "assistant", content: [{ type: "output_text", text }] } }));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  return { socket, events, closes, append, say, settle, types: () => events.map((event) => event.type as string) };
}

describe("a realtime voice made of a recording to hear and a text to say", () => {
  it("answers the session, hears one turn after its silence, and keeps a noise out", async () => {
    const heard: Array<{ seconds: number; rate: number }> = [];
    const s = await opened({
      transcribe: async (wav) => {
        heard.push({ seconds: (wav.byteLength - 44) / 2 / REALTIME_SAMPLE_RATE, rate: new DataView(wav.buffer).getUint32(24, true) });
        return " what time is it ";
      },
      speak: async () => { throw new Error("not asked"); },
    });
    s.socket.send(JSON.stringify({ type: "session.update", session: { voice: "warm" } }));
    expect(s.events).toEqual([{ type: "session.updated", session: { voice: "warm" } }]);
    // a click (40 ms) is not speech
    s.append(tone(40));
    s.append(new Int16Array(REALTIME_SAMPLE_RATE));
    expect(s.types()).toEqual(["session.updated"]);
    // a second of voice, in the frames a line sends, then silence
    for (let at = 0; at < 1_000; at += 20) s.append(tone(20));
    expect(s.types().at(-1)).toBe("input_audio_buffer.speech_started");
    s.append(new Int16Array(REALTIME_SAMPLE_RATE));
    await s.settle();
    expect(s.types().slice(1)).toEqual(["input_audio_buffer.speech_started", "input_audio_buffer.speech_stopped", "conversation.item.input_audio_transcription.completed"]);
    expect(s.events.at(-1)).toMatchObject({ transcript: "what time is it" });
    expect(heard).toHaveLength(1);
    expect(heard[0]!.rate).toBe(REALTIME_SAMPLE_RATE);
    // the voice, its lead and the silence that ended the turn
    expect(heard[0]!.seconds).toBeGreaterThan(1);
    expect(heard[0]!.seconds).toBeLessThan(2.2);
  });

  it("says a text as audio at the bridge's rate, whatever rate the provider speaks at", async () => {
    const s = await opened({ transcribe: async () => "", speak: async () => ({ body: pcmStream(tone(300).filter((_, i) => i % 3 === 0)), sampleRate: 8_000 }) });
    s.say("It is noon.");
    await s.settle();
    const id = s.events[0]!.response.id as string;
    expect(s.types()[0]).toBe("response.created");
    expect(s.types().slice(-2)).toEqual(["response.output_audio_transcript.done", "response.done"]);
    expect(s.events.at(-2)).toEqual({ type: "response.output_audio_transcript.done", response_id: id, transcript: "It is noon." });
    expect(s.events.at(-1)).toEqual({ type: "response.done", response: { id, status: "completed" } });
    const samples = s.events.filter((event) => event.type === "response.output_audio.delta")
      .reduce((total, event) => total + pcm16Of(Buffer.from(event.delta as string, "base64")).length, 0);
    // 0.3 s said at 8 kHz comes out as 0.3 s at 24 kHz
    expect(Math.abs(samples - REALTIME_SAMPLE_RATE * 0.3)).toBeLessThanOrEqual(6);
  });

  it("stops what it says when the person talks over it", async () => {
    let cancelled = false;
    const s = await opened({
      transcribe: async () => "",
      speak: async (_text, signal) => ({
        sampleRate: REALTIME_SAMPLE_RATE,
        body: new ReadableStream<Uint8Array>({
          start(controller) { controller.enqueue(bytesOfPcm16(tone(100))); },
          cancel() { cancelled = true; },
          pull() { return new Promise((resolve) => signal.addEventListener("abort", () => resolve())); },
        }),
      }),
    });
    s.say("A long answer.");
    await s.settle();
    const id = s.events[0]!.response.id as string;
    for (let at = 0; at < 200; at += 20) s.append(tone(20));
    await s.settle();
    expect(s.events).toContainEqual({ type: "response.done", response: { id, status: "cancelled" } });
    expect(s.types()).toContain("input_audio_buffer.speech_started");
    expect(s.types()).not.toContain("response.output_audio_transcript.done");
    expect(cancelled).toBe(true);
  });

  it("closes as a failed voice service when the provider cannot speak or hear", async () => {
    const roles: string[] = [];
    const mute = await opened({ transcribe: async () => "", speak: async () => { throw new Error("unreachable"); } }, (role) => roles.push(role));
    mute.say("Hello.");
    await mute.settle();
    expect(mute.closes).toEqual([1011]);
    const deaf = await opened({ transcribe: async () => { throw new Error("unreachable"); }, speak: async () => { throw new Error("not asked"); } }, (role) => roles.push(role));
    for (let at = 0; at < 600; at += 20) deaf.append(tone(20));
    deaf.append(new Int16Array(REALTIME_SAMPLE_RATE));
    await deaf.settle();
    expect(deaf.closes).toEqual([1011]);
    expect(roles).toEqual(["speech", "hearing"]);
  });
});
