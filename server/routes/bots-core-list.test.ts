import { expect, it, vi } from "vitest";
import { createBotsCoreListRoutes } from "./bots-core-list.ts";

vi.mock("../messages/message-db.ts", () => ({
  readOneMessage: (thread: string, id: string) => ({
    id, kind: "widget", widget: { root: { type: "ListView", title: thread } },
  }),
}));

it("projects only the viewer's pinned list outside the transcript page", async () => {
  const tasks = [
    { threadId: "river", pinnedMessageId: "reed", confidential: false },
    { threadId: "hill", pinnedMessageId: "stone", confidential: false },
  ];
  const list = async (viewer: string) => {
    const handler = createBotsCoreListRoutes({
      store: {
        bots: [{ id: "finch", threadId: "river" }], groups: [], tasks: () => tasks,
        projectBotForTask: () => ({ threadId: viewer }),
      },
      visibleFor: () => ({ everything: true, bot: () => true, sections: () => [] }),
      viewerId: () => viewer, privateThreads: () => true, ensureViewerThread: () => viewer,
      listedBotVisible: () => true, pageSize: () => 1, listedTasks: (_: string, rows: unknown[]) => rows,
      threadsShownTo: () => tasks.filter((task) => task.threadId === viewer),
      wireBot: () => ({}), viewerBotActivity: () => ({}), wireTask: vi.fn(),
      messagePage: () => ({ messages: [] }), viewerForApproval: () => viewer,
      projectBotTranscript: (page: unknown) => page,
      refreshGroupUsage: vi.fn(), publicBotQueuedMessages: vi.fn(), threadsWithActiveCoordination: vi.fn(),
      threadKeyedForViewer: vi.fn(), orgVisibleSections: vi.fn(), botComputerControlSnapshot: () => ({}),
    } as unknown as Parameters<typeof createBotsCoreListRoutes>[0]);
    const json = vi.fn();
    await handler({
      path: "/api/bots", url: new URL("https://example.test/api/bots"), method: "GET", json,
    } as unknown as Parameters<typeof handler>[0]);
    return json.mock.calls[0][2].bots[0].pinnedWidget;
  };
  expect(await list("river")).toMatchObject({ id: "reed" });
  expect(await list("hill")).toMatchObject({ id: "stone" });
  tasks[0].pinnedMessageId = "";
  expect(await list("river")).toBeUndefined();
  expect(await list("hill")).toMatchObject({ id: "stone" });
  tasks[1].confidential = true;
  expect(await list("hill")).toBeUndefined();
});
