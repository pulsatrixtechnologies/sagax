// @vitest-environment happy-dom
// "@" reads the files of every topic of the conversation on screen (#10223),
// and each file keeps the thread its link needs.
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const read = vi.hoisted(() => vi.fn());
vi.mock("@/state/store/api", async (original) => ({ ...await original<typeof import("@/state/store/api")>(), api: read }));

const { resetThreadFileLinks, useMentionFiles } = await import("./thread-file-links");

afterEach(() => resetThreadFileLinks());

it("merges the topics' files, read once each, without looping", async () => {
  read.mockImplementation(async (path: string) => ({ files: [{ id: path.includes("old") ? "a" : "b", name: "Plan.pdf", at: 1, available: true, source: "upload", path: "Plan.pdf", messageId: "m", size: 1 }] }));
  let seen: Array<{ id: string; threadId: string }> = [];
  let renders = 0;
  function Probe({ ids }: { ids: string[] }) {
    seen = useMentionFiles(ids);
    renders += 1;
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => { root.render(createElement(Probe, { ids: ["now", "old"] })); });
  expect(seen.map(({ id, threadId }) => [threadId, id])).toEqual([["now", "b"], ["old", "a"]]);
  expect(read.mock.calls.map(([path]) => path)).toEqual(["/api/threads/now/files", "/api/threads/old/files"]);
  expect(renders).toBeLessThan(8);
  // the "@" closes: nothing is read, nothing is offered
  await act(async () => { root.render(createElement(Probe, { ids: [] })); });
  expect(seen).toEqual([]);
  expect(read).toHaveBeenCalledTimes(2);
  act(() => root.unmount());
});
