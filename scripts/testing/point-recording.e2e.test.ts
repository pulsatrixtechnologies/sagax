import { chromium } from "playwright";
import { expect, it } from "vitest";
import { build } from "vite";

// Exercise the browser encoder and decoder without ever requesting a real screen or microphone.
it("keeps one playable narrated crop, discards the cancelled take and releases every track", async () => {
  const bundle = await build({
    configFile: false, define: { "process.env.NODE_ENV": JSON.stringify("production") }, logLevel: "silent", publicDir: false,
    build: { write: false, lib: { entry: "src/components/quick-bar/pointRecording.ts", name: "point", formats: ["iife"] } },
  });
  const options = { headless: true, args: ["--autoplay-policy=no-user-gesture-required"] };
  const browser = await chromium.launch({ ...options, channel: "chrome" }).catch(error => {
    if (process.env.SAGAX_UI_E2E) throw error;
    return chromium.launch(options);
  });
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ content: bundle[0].output[0].code });
    const result = await page.evaluate(async () => {
      const { startPointRecording } = (window as unknown as {
        point: typeof import("../../src/components/quick-bar/pointRecording");
      }).point;
      const screen = document.createElement("canvas");
      screen.width = 320;
      screen.height = 200;
      const ctx = screen.getContext("2d")!;
      const tracks: MediaStreamTrack[] = [];
      const capture = HTMLCanvasElement.prototype.captureStream;
      HTMLCanvasElement.prototype.captureStream = function (rate) {
        const stream = capture.call(this, rate);
        tracks.push(...stream.getTracks());
        return stream;
      };
      const audio = new AudioContext();
      const signal = audio.createOscillator();
      signal.start();
      await audio.resume();
      const timer = setInterval(() => {
        ctx.fillStyle = "red";
        ctx.fillRect(0, 0, 320, 200);
        ctx.fillStyle = "lime";
        ctx.fillRect(80, 40, 120, 80);
      }, 30);
      Object.assign(window, { ogb: { beginScreenPreviewIntent: (id: number) => id === 42 } });
      Object.defineProperty(navigator, "mediaDevices", { value: {
        getDisplayMedia: async () => screen.captureStream(30),
        getUserMedia: async () => {
          const dest = audio.createMediaStreamDestination();
          signal.connect(dest);
          tracks.push(...dest.stream.getTracks());
          return dest.stream;
        },
      } });
      const clips: Blob[] = [];
      const ended: boolean[] = [];
      for (const cancel of [false, true]) {
        const take = await startPointRecording({ x: 40, y: 20, width: 60, height: 40 }, { id: 42, width: 160, height: 100 });
        await new Promise(resolve => setTimeout(resolve, 650));
        if (cancel) take.cancel();
        const clip = await take.stop();
        if (clip) clips.push(clip);
        ended.push(tracks.every(track => track.readyState === "ended"));
      }
      clearInterval(timer);
      signal.stop();
      const clip = clips[0];
      const decoded = await audio.decodeAudioData(await clip.arrayBuffer());
      await audio.close();
      const player = document.createElement("video");
      player.muted = true;
      player.src = URL.createObjectURL(clip);
      await player.play();
      ctx.drawImage(player, 0, 0);
      URL.revokeObjectURL(player.src);
      return {
        count: clips.length, ended, tracks: tracks.length,
        size: [player.videoWidth, player.videoHeight],
        green: ctx.getImageData(5, 5, 1, 1).data[1] > 200,
        voice: decoded.getChannelData(0).some(sample => Math.abs(sample) > 0.1),
      };
    });
    expect(result).toEqual({ count: 1, ended: [true, true], tracks: 6, size: [120, 80], green: true, voice: true });
  } finally {
    await browser.close();
  }
}, 90_000);
