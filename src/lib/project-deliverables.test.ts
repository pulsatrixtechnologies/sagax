import { expect, it, vi } from "vitest";

import type { ThreadFile } from "./chat-files";
import { openProjectConversation } from "./project-view";
import { projectDeliverables } from "./project-deliverables";
import { formerArtifactPage } from "../../shared/page-catalog";
import type { ArtifactSummary } from "../../shared/artifacts";

const bot = (id: string, projectId = "shared") => ({
  id, ownerUserId: "viewer",
  projects: ["shared", "next"].map((name) => ({ id: name, name, project: { updatedAt: 1 } })),
  tasks: [{ threadId: "thread", title: "Notes", createdAt: 1, projectId }],
});

const file = (botId: string): ThreadFile => ({
  botId, threadId: "thread", id: "file", name: botId + ".txt", path: "notes.txt",
  messageId: "message", source: "written", at: 1, available: true, size: 1,
});

it("moves one file with its thread even when another bot shares the folder and thread ids", () => {
  const first = file("a");
  const second = file("b");
  const files = [first, second, first];
  const read = (destination: string) => {
    const bots = [bot("a", destination), bot("b")];
    return projectDeliverables(bots, "viewer", files, []);
  };
  const entry = (botId: string, projectId: string, source: ThreadFile) => ({
    botId, projectId, threadId: "thread", item: expect.objectContaining({ file: source }),
  });
  expect(read("shared")).toEqual([entry("a", "shared", first), entry("b", "shared", second)]);
  expect(read("next")).toEqual([entry("a", "next", first), entry("b", "shared", second)]);
});

it("reopens the right conversation when two project threads produce identical file names and ids", () => {
  const owner = bot("a");
  owner.tasks.push({ ...owner.tasks[0]!, threadId: "second" });
  const files = [file("a"), { ...file("a"), threadId: "second" }];
  const rows = projectDeliverables([owner], "viewer", files, []);
  expect(rows.map(row => row.threadId)).toEqual(["thread", "second"]);

  const source = rows[1]!;
  const dispatch = vi.fn();
  openProjectConversation(dispatch, source.botId, source.threadId);
  expect(dispatch).toHaveBeenCalledWith({ type: "select", id: "a" });
  expect(dispatch).toHaveBeenCalledWith({ type: "switchTask", botId: "a", threadId: "second" });
});

it("drops cached files after access changes and never guesses a missing source", () => {
  const files = [file("a"), { ...file("a"), id: "unknown", threadId: undefined }, { ...file("a"), botId: undefined }];
  const current = bot("a");
  const read = () => projectDeliverables([current], "viewer", files, []);
  expect(read()).toHaveLength(1);
  expect(read()[0]?.item).toMatchObject({ kind: "file", file: files[0] });
  current.ownerUserId = "other";
  expect(read()).toEqual([]);
  current.ownerUserId = "viewer";
  current.tasks = [];
  expect(read()).toEqual([]);
});

it("keeps a catalogued artifact once and excludes favorites without a project thread", () => {
  const artifact: ArtifactSummary = {
    id: "art_0000001", botId: "a", threadId: "thread", title: "Chart", favorite: true,
    popped: false, createdAt: 1, updatedAt: 1, rev: 1, refresh: { state: "idle", failures: 0 },
  };
  const catalog = formerArtifactPage(artifact);
  const results = projectDeliverables([bot("a"), bot("b")], "viewer", [], [
    artifact, { ...artifact, botId: "b" }, { ...artifact, id: "orphan", threadId: "gone" },
  ], [catalog, { ...catalog, artifact: undefined, id: "page" }]);
  expect(results.map(({ botId, item }) => [botId, item.key])).toEqual([
    ["a", "page:page"], ["a", "artifact:art_0000001"], ["b", "artifact:art_0000001"],
  ]);
});
