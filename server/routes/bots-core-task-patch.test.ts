import { expect, it, vi } from "vitest";
import { createBotsCoreTaskPatchRoutes } from "./bots-core-task-patch.ts";

vi.mock("../messages/message-db.ts", async (original) => ({
  ...await original<typeof import("../messages/message-db.ts")>(),
  readOneMessage: (thread: string, id: string) => thread === "river" && id === "reed" ? { id } : null,
}));

it("pins only a message in this thread without loading its history", async () => {
  const bot = { id: "finch", threadId: "river" };
  const messagesFor = vi.fn(() => [{ id: "reed" }]);
  const patchTask = vi.fn();
  const handler = createBotsCoreTaskPatchRoutes({
    store: { projectBotForTask: () => bot, taskByThread: () => ({}), bot: () => bot, messagesFor, patchTask },
    wireTask: vi.fn(), projectBotTranscript: vi.fn(), publicBot: vi.fn(), viewerForApproval: vi.fn(),
  } as unknown as Parameters<typeof createBotsCoreTaskPatchRoutes>[0]);
  const patch = async (pinnedMessageId: string | null) => {
    const json = vi.fn();
    await handler({
      path: "/api/bots/finch/tasks/river", method: "PATCH", json, readBody: async () => ({ pinnedMessageId }),
    } as unknown as Parameters<typeof handler>[0]);
    return json.mock.calls[0]?.[1];
  };
  expect(await patch("reed")).toBe(200);
  expect(patchTask).toHaveBeenCalledWith("finch", "river", { pinnedMessageId: "reed" });
  expect(await patch("stone")).toBe(400);
  expect(await patch(null)).toBe(200);
  expect(patchTask).toHaveBeenLastCalledWith("finch", "river", { pinnedMessageId: undefined });
  expect(messagesFor).not.toHaveBeenCalled();
});

it("rejects thread links with user information before saving", async () => {
  const bot = { id: "finch", threadId: "river" };
  const patchTask = vi.fn();
  const handler = createBotsCoreTaskPatchRoutes({
    store: { projectBotForTask: () => bot, taskByThread: () => ({}), bot: () => bot, patchTask },
    wireTask: vi.fn(), projectBotTranscript: vi.fn(), publicBot: vi.fn(), viewerForApproval: vi.fn(),
  } as unknown as Parameters<typeof createBotsCoreTaskPatchRoutes>[0]);
  for (const link of ["https://demo@example.test", "http://:demo@example.test", "https://a:b@example.test"]) {
    const json = vi.fn();
    await handler({
      path: "/api/bots/finch/tasks/river", method: "PATCH", json, readBody: async () => ({ link }),
    } as unknown as Parameters<typeof handler>[0]);
    expect(json.mock.calls[0]?.[1]).toBe(400);
  }
  expect(patchTask).not.toHaveBeenCalled();
});
