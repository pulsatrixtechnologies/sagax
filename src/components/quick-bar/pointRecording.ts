import { openPreferredMicrophone } from "../../lib/audio-input";
import { requestScreenPreview, stopScreenPreview } from "../../lib/screen-preview";
import type { PickFrame } from "./protocol";

/** The point layer and its outline use display coordinates. Only the cropped
 * canvas and microphone enter the encoder. The caller owns the temporary Blob. */
export async function startPointRecording(
  frame: PickFrame,
  display: Pick<PickFrame, "width" | "height"> & { id: number },
  signal?: AbortSignal,
) {
  const { x, y, width, height } = frame;
  const { width: dw, height: dh } = display;
  if (!Number.isSafeInteger(display.id) || ![x, y, width, height, dw, dh].every(Number.isFinite) ||
      x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > dw || y + height > dh) {
    throw new RangeError("Invalid pointing region");
  }
  signal?.throwIfAborted();
  const preview = await requestScreenPreview({
    beginIntent: () => window.ogb?.beginScreenPreviewIntent(display.id) ?? false,
    getDisplayMedia: constraints => navigator.mediaDevices.getDisplayMedia(constraints),
  });
  if (!preview.ok) throw new Error(preview.messageKey);

  const video = document.createElement("video");
  const canvas = document.createElement("canvas");
  let mic: MediaStream | null = null;
  let crop: MediaStream | null = null;
  let recorder: MediaRecorder | undefined;
  let callback = 0;
  let discarded = false;
  const chunks: Blob[] = [];

  function release() {
    signal?.removeEventListener("abort", cancel);
    video.cancelVideoFrameCallback(callback);
    video.srcObject = null;
    stopScreenPreview(previewStream);
    stopScreenPreview(mic);
    stopScreenPreview(crop);
  }
  function cancel() {
    discarded = true;
    chunks.length = 0;
    if (recorder?.state === "recording") recorder.stop();
    release();
  }

  const previewStream = preview.stream;
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    signal?.throwIfAborted();
    const screen = previewStream.getVideoTracks()[0];
    screen.addEventListener("ended", cancel, { once: true });
    video.muted = true;
    video.srcObject = previewStream;
    await video.play();
    mic = await openPreferredMicrophone({});
    const voice = mic.getAudioTracks()[0];
    if (discarded || screen.readyState !== "live" || voice?.readyState !== "live") {
      throw new DOMException("Capture ended", "AbortError");
    }
    voice.addEventListener("ended", cancel, { once: true });

    const sx = video.videoWidth / dw;
    const sy = video.videoHeight / dh;
    const left = Math.ceil(x * sx);
    const top = Math.ceil(y * sy);
    const w = Math.floor((x + width) * sx) - left;
    const h = Math.floor((y + height) * sy) - top;
    if (w <= 0 || h <= 0) throw new RangeError("Empty pointing region");
    canvas.width = w;
    canvas.height = h;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    const draw = () => {
      context.drawImage(video, left, top, w, h, 0, 0, w, h);
      callback = video.requestVideoFrameCallback(draw);
    };
    draw();
    crop = canvas.captureStream();
    const stream = new MediaStream([...crop.getVideoTracks(), voice]);
    recorder = new MediaRecorder(stream, { mimeType: "video/webm;codecs=vp8,opus" });
    const encoder = recorder;
    const result = new Promise<Blob | null>(resolve => {
      encoder.ondataavailable = ({ data }) => {
        if (!discarded && data.size) chunks.push(data);
      };
      encoder.onerror = cancel;
      encoder.onstop = () => {
        release();
        resolve(discarded || !chunks.length ? null : new Blob(chunks, { type: encoder.mimeType }));
        chunks.length = 0;
      };
    });
    encoder.start();
    return {
      cancel,
      stop() {
        if (encoder.state === "recording") encoder.stop();
        release();
        return result;
      },
    };
  } catch (error) {
    release();
    throw error;
  }
}
