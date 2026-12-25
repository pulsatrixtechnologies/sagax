// The call voices lab (PARITY_VOICE=1 in fixture-server.mjs), for the calls on
// the voice the person chose (ios/UITests/CallVoiceProviderUITests.swift).
// Off by default: nothing of the reference dataset changes without it.
//
// One loopback server stands in for three voices, so no provider is called:
// - "Studio" (server:sx-0000000001), a compatible speech server of the
//   person's own: it announces speech and transcription on /v1/models;
// - ElevenLabs, a hosted voice with a made-up key;
// - xAI: its transcription, its speech and its realtime voice.
// GET /log says which of them was asked, in order. POST /control
// { local: "up" | "down", xai: "ok" | "dry" } takes the speech server away,
// or leaves the xAI account without credits.
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { WebSocketServer } from "ws";

export const VOICE_LAB = process.env.PARITY_VOICE === "1";
export const VOICE_LAB_SERVER = "sx-0000000001";
const KEY = "parity-voice-key-000000001";
/** What every clip says here (ios/UITests/CallAudio/bot). */
const WORDS = "où en est le projet";
const RATE = 24_000;

let lab = null;

/** A soft tone, 100 ms of it. */
function tone(rate) {
  const chunk = Buffer.alloc((rate / 10) * 2);
  for (let i = 0; i < chunk.length / 2; i++) chunk.writeInt16LE(Math.round(4_000 * Math.sin((2 * Math.PI * 220 * i) / rate)), i * 2);
  return chunk;
}

/** A tone as long as the text would take to say, a little faster than it plays. */
async function speak(text, rate, write, stopped) {
  const chunk = tone(rate);
  for (let i = 0, n = Math.max(20, Math.round(text.length / 1.5)); i < n && !stopped(); i++) {
    write(chunk);
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
}

async function say(res, text, type) {
  res.writeHead(200, { "content-type": type });
  await speak(text, RATE, (chunk) => res.write(chunk), () => res.destroyed);
  res.end();
}

/** xAI's realtime voice as server/voice/realtime-call.ts talks to it: it ends
 * a turn on a silence, hands over the words, and says the text it is given. */
function realtimeVoice(socket, log) {
  const send = (event) => { if (socket.readyState === 1) socket.send(JSON.stringify(event)); };
  let voiced = 0;
  let quiet = 0;
  let speaking = false;
  let serial = 0;
  let talk = 0;
  const loud = (pcm) => {
    let sum = 0;
    for (let i = 0; i + 1 < pcm.length; i += 2) sum += (pcm.readInt16LE(i) / 32768) ** 2;
    return Math.sqrt(sum / Math.max(1, pcm.length / 2)) > 0.01;
  };
  socket.on("message", (raw) => {
    const event = JSON.parse(String(raw));
    if (event.type === "session.update") return send({ type: "session.updated", session: {} });
    if (event.type === "response.cancel") { talk += 1; return; }
    if (event.type === "conversation.item.create" && event.item?.type === "force_message") {
      const mine = ++talk;
      const id = `resp_${++serial}`;
      const text = String(event.item.content?.[0]?.text ?? "");
      log.push("xai realtime speaks");
      send({ type: "response.created", response: { id } });
      return void speak(text, RATE, (chunk) => send({ type: "response.output_audio.delta", response_id: id, delta: chunk.toString("base64") }), () => mine !== talk || socket.readyState !== 1).then(() => {
        send({ type: "response.output_audio_transcript.done", response_id: id, transcript: text });
        send({ type: "response.done", response: { id, status: mine === talk ? "completed" : "cancelled" } });
      });
    }
    if (event.type !== "input_audio_buffer.append") return;
    const pcm = Buffer.from(String(event.audio), "base64");
    const ms = (pcm.length / 2 / RATE) * 1_000;
    const heard = loud(pcm);
    if (!speaking) {
      voiced = heard ? voiced + ms : 0;
      if (voiced < 80) return;
      speaking = true;
      quiet = 0;
      talk += 1;
      return send({ type: "input_audio_buffer.speech_started" });
    }
    quiet = heard ? 0 : quiet + ms;
    if (quiet < 700) return;
    speaking = false;
    voiced = 0;
    log.push("xai realtime hears");
    send({ type: "input_audio_buffer.speech_stopped" });
    send({ type: "conversation.item.input_audio_transcription.completed", item_id: `item_${++serial}`, transcript: WORDS });
  });
}

export async function startVoiceLab() {
  const state = { local: "up", xai: "ok" };
  const log = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const path = (req.url ?? "").split("?")[0];
      const body = Buffer.concat(chunks);
      const json = (value, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };
      const parsed = () => { try { return JSON.parse(body.toString("utf8")); } catch { return {}; } };
      if (path === "/log") return json({ log });
      if (path === "/control") { Object.assign(state, parsed()); return json(state); }
      const [, voice, ...rest] = path.split("/");
      const action = rest.join("/");
      if (voice === "local") {
        if (state.local === "down") return req.socket.destroy();
        if (action === "v1/models") return json({ data: [{ id: "studio-speech", capabilities: ["audio.speech", "audio.transcriptions"], ready: true }] });
        if (action === "v1/voices" || action === "v1/audio/voices") return json({ voices: ["studio"], default: "studio" });
        if (action === "v1/audio/transcriptions") { log.push("local hears"); return json({ text: WORDS }); }
        if (action === "v1/audio/speech") { log.push("local speaks"); return void say(res, String(parsed().input ?? ""), "audio/pcm"); }
      }
      if (voice === "eleven") {
        if (action === "v1/voices") return json({ voices: [{ voice_id: "parityvoice", name: "Parity", category: "premade" }] });
        if (action.startsWith("v1/text-to-speech/")) { log.push("elevenlabs speaks"); return void say(res, String(parsed().text ?? ""), "application/octet-stream"); }
      }
      if (voice === "xai") {
        if (action === "v1/tts/voices") return json({ voices: [{ voice_id: "ara", name: "Ara" }] });
        if (state.xai === "dry") return json({ code: "The caller does not have permission", error: "Your team has used all available credits." }, 402);
        if (action === "v1/stt") { log.push("xai hears"); return json({ text: WORDS }); }
        if (action === "v1/tts") { log.push("xai speaks"); return void say(res, String(parsed().text ?? ""), "audio/pcm"); }
      }
      return json({ error: "not found" }, 404);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const sockets = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    if (state.xai === "dry") {
      const text = JSON.stringify({ code: "The caller does not have permission", error: "Your team has used all available credits." });
      return socket.end(`HTTP/1.1 402 Payment Required\r\ncontent-type: application/json\r\ncontent-length: ${Buffer.byteLength(text)}\r\n\r\n${text}`);
    }
    log.push("xai realtime");
    sockets.handleUpgrade(req, socket, head, (peer) => realtimeVoice(peer, log));
  });
  lab = { base, port: server.address().port };
  console.error(`[parity] voice lab ${base}`);
  return lab;
}

/** The person's own speech server, as Settings > Providers saves it. */
export function seedVoiceLab(dataDir) {
  writeFileSync(join(dataDir, "provider-servers.json"), JSON.stringify([{ instanceId: VOICE_LAB_SERVER, name: "Studio", url: `${lab.base}/local/v1`, protocol: "openai", models: [] }]));
}

export function voiceLabConfig() { return { tts: { key: KEY } }; }

export function voiceLabServerEnv() {
  return {
    SAGAX_XAI_VOICE_KEY: KEY,
    SAGAX_XAI_TTS_API: `${lab.base}/xai/v1`,
    SAGAX_XAI_REALTIME_URL: `ws://127.0.0.1:${lab.port}/realtime`,
    SAGAX_ELEVENLABS_API: `${lab.base}/eleven/v1`,
  };
}

/** What session.json tells the UI tests. */
export function voiceLabRecord() { return { voiceLab: lab.base }; }
