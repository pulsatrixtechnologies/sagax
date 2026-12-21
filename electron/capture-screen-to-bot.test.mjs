import { expect, it, vi } from "vitest";
import { pickWindowCapture } from "./capture-screen-to-bot.mjs";

function fixture({ cancel = false, closed = false } = {}) {
  const window = { id: "window:2:0", name: "Notes" };
  const own = { id: "window:1:0", name: "Chat" };
  const thumbnail = { isEmpty: () => false, toPNG: () => Buffer.from("image") };
  const getSources = vi.fn()
    .mockResolvedValueOnce([own, window, { id: "screen:1", name: "Display" }])
    .mockResolvedValueOnce([{ ...own, thumbnail }, ...closed ? [] : [{ ...window, thumbnail }]]);
  const buildFromTemplate = vi.fn(rows => ({
    popup({ callback }) {
      if (!cancel) rows[0].click();
      callback();
    },
  }));
  const pick = () => pickWindowCapture({
    platform: "darwin", systemPreferences: { getMediaAccessStatus: () => "granted" },
    desktopCapturer: { getSources }, BrowserWindow: { getAllWindows: () => [{ getMediaSourceId: () => own.id }] },
    Menu: { buildFromTemplate }, screen: { getAllDisplays: () => [], getPrimaryDisplay: () => null },
  });
  return { pick, getSources, buildFromTemplate };
}

it("offers other windows only and returns the picked PNG", async () => {
  const { pick, getSources, buildFromTemplate } = fixture();
  await expect(pick()).resolves.toEqual({ png: "aW1hZ2U=" });
  expect(buildFromTemplate).toHaveBeenCalledWith([{ label: "Notes", click: expect.any(Function) }]);
  expect(getSources.mock.calls.map(([options]) => options.types)).toEqual([["window"], ["window"]]);
});

it("dismisses without requesting thumbnails", async () => {
  const { pick, getSources } = fixture({ cancel: true });
  await expect(pick()).resolves.toBeNull();
  expect(getSources).toHaveBeenCalledExactlyOnceWith({ types: ["window"], thumbnailSize: { width: 0, height: 0 } });
});

it("never falls back to another window", async () => {
  await expect(fixture({ closed: true }).pick()).resolves.toMatchObject({ error: "unavailable" });
});
