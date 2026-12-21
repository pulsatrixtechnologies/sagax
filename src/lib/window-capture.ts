import { captureErrorKey, captureFile } from "./screen-capture-to-bot";
import { t } from "./i18n";

/** A browser can offer tabs and entire displays even when asked for a window.
 * Check the actual surface before reading any pixels. */
async function browserWindowPng(): Promise<string> {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { displaySurface: "window" }, audio: false,
  });
  const video = document.createElement("video");
  try {
    const track = stream.getVideoTracks()[0];
    if (track?.getSettings().displaySurface !== "window") throw new Error("Expected a window");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context || !canvas.width || !canvas.height) throw new Error("No frame");
    context.drawImage(video, 0, 0);
    return canvas.toDataURL("image/png").split(",")[1];
  } finally {
    stream.getTracks().forEach(track => track.stop());
    video.srcObject = null;
  }
}

export async function attachWindow(pickFiles: (files: File[]) => Promise<void>, fail: (message: string) => void) {
  try {
    const pick = window.ogb?.pickWindow;
    if (pick) {
      const capture = await pick();
      if (!capture) return;
      if ("error" in capture) return fail(t(captureErrorKey(capture)));
      await pickFiles([captureFile(capture.png)]);
    } else {
      const png = await browserWindowPng();
      if (png) await pickFiles([captureFile(png)]);
    }
  } catch (error) {
    if (error instanceof DOMException && ["NotAllowedError", "AbortError"].includes(error.name)) return;
    fail(t("screenCapture.unavailable"));
  }
}
