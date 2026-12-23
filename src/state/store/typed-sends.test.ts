// @vitest-environment happy-dom
// The server reads a send the person did not write as a press on what the bot drew (server/index-leaves/botmailConfined.ts),
// so every send says which it is, and only the places where a person writes or speaks may say `typed`.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => null));
vi.mock("./api", async (original) => ({ ...await original<typeof import("./api")>(), api }));

import { answerPersonRequest } from "@/components/InputRequestCard";
import { followUpSend } from "@/lib/follow-up-composer";
import { recordAskBot } from "@/lib/record-ask-bot";
import { dispatchBotsEffects } from "./dispatch-bots";
import { dispatchSendEffects } from "./dispatch-send";
import type { DispatchEnv } from "./dispatch-types";
import type { Action } from "./model";

const env = {
  rawDispatch: vi.fn(), dispatch: vi.fn(), stateRef: { current: { bots: [], groups: [], freshTopic: {} } }, waitForExecutionSettings: async () => {},
  showError: (error: unknown) => { throw error; }, persistCard: async () => {}, executionBotsBeforeAction: [],
} as unknown as DispatchEnv;
const sent = async (action: Action) => {
  api.mockClear();
  dispatchSendEffects(action as never, env);
  dispatchBotsEffects(action as never, env);
  await expect.poll(() => api.mock.calls.length).toBeGreaterThan(0);
  return JSON.parse((api.mock.calls.at(-1)![1] as { body: string }).body) as Record<string, unknown>;
};
beforeEach(() => { localStorage.clear(); });

it("says of every send whether the person wrote it", async () => {
  expect(await sent({ type: "send", botId: "nimbus", threadId: "main", text: "Close the ticket", typed: true })).toMatchObject({ typed: true });
  expect(await sent(followUpSend({ botId: "nimbus", threadId: "main" }, "Close the ticket"))).toMatchObject({ typed: false });
  expect(await sent(followUpSend({ groupId: "ops", threadId: "room" }, "Close the ticket"))).toMatchObject({ typed: false });
  expect(await sent({ type: "sendGroup", groupId: "ops", threadId: "room", text: "Close the ticket", typed: true })).toMatchObject({ typed: true });
  expect(await sent({ type: "editMessage", botId: "nimbus", threadId: "main", messageId: "m1", text: "Close it" })).toMatchObject({ typed: false });
  expect(await sent({ type: "editMessage", botId: "nimbus", threadId: "main", messageId: "m1", text: "Close it", typed: true })).toMatchObject({ typed: true });
});

it("says which message a pressed button is on", async () => {
  const on = { pressedOn: { threadId: "main", messageId: "m1" } };
  expect(await sent({ type: "send", botId: "nimbus", threadId: "main", text: "Here is the transcript.", ...on })).toMatchObject({ typed: false, ...on });
  expect(await sent({ type: "sendGroup", groupId: "ops", threadId: "main", text: "Here is the transcript.", ...on })).toMatchObject({ typed: false, ...on });
  expect(await sent(followUpSend({ botId: "nimbus", threadId: "main" }, "Close the ticket", "m1"))).toMatchObject({ typed: false, ...on });
  const store = { state: { bots: [] }, dispatch: vi.fn() };
  recordAskBot(store as never, "bot:nimbus:main", "m1")!("Book it.");
  expect(await sent(store.dispatch.mock.calls[0]![0] as Action)).toMatchObject({ typed: false, threadId: "main", ...on });
  expect(await sent({ type: "send", botId: "nimbus", threadId: "main", text: "Close it", typed: true })).not.toHaveProperty("pressedOn");
});

it("the answer to a question shown in another conversation says which card it was given on", async () => {
  const card = { kind: "question", items: [{ text: "Pay it?" }], botId: "nimbus", botName: "Nimbus", threadId: "run", sourceMessageId: "m0" } as never;
  api.mockClear();
  await answerPersonRequest(card, "Yes", { botId: "nimbus", threadId: "main", messageId: "m1" });
  const [path, init] = api.mock.calls[0] as [string, { body: string }];
  expect(path).toBe("/api/bots/nimbus/messages");
  expect(JSON.parse(init.body)).toMatchObject({ text: "Yes", threadId: "run", typed: false, pressedOn: { threadId: "main", messageId: "m1" } });
});

it("every button drawn in a message says which one", () => {
  const read = (file: string) => readFileSync(join(__dirname, "../../components", file), "utf8");
  for (const [file, handler] of [
    ["ChatView.tsx-parts/Bubble.tsx", "youtubeSendToBot"], ["GroupView.tsx-parts/RoomTextMessage.tsx", "youtubeSendToBot"],
    ["ChatView.tsx-parts/MessagesListItem.tsx", "onRequestRefresh"], ["GroupView.tsx-parts/RoomMessageItem.tsx", "onRequestRefresh"],
  ] as const) {
    const handlers = read(file).split("\n").filter((line) => line.includes(`${handler}={`));
    expect(handlers.length, file).toBeGreaterThan(0);
    for (const line of handlers) expect(line, file).toMatch(/\.\.\.pressedOn\((threadId|group\.threadId), (m|message)\.id\)/);
  }
  for (const file of ["remote-session/RemoteSessionCard.tsx", "ClaudeArtifactPanelView.tsx", "PhoneTasks.tsx"]) {
    expect(read(file).match(/type: "send"[^\n]*/)?.[0], file).toContain("...pressedOn(");
  }
  // the suggested task and the record's card pass on the message they are drawn in
  expect(read("PhoneTasks.tsx")).toContain("start(suggestion, false, last?.id)");
  expect(read("RecordLink.tsx")).toContain("recordAskBot(store, draftId, messageId)");
});

it("only where the person writes or speaks is a send marked as theirs", () => {
  const root = join(__dirname, "../..");
  const marked = (readdirSync(root, { recursive: true }) as string[])
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && /\btyped: true\b/.test(readFileSync(join(root, file), "utf8")))
    .map((file) => file.replaceAll("\\", "/")).sort();
  expect(marked).toEqual([
    "components/ChatView.tsx-parts/useChatViewPresence.tsx", // a message edited in place
    "components/Composer.tsx-parts/ComposerShell.tsx", // a picture picked in the message box
    "components/Composer.tsx-parts/useComposerSend.ts", // the message box
    "components/GroupCallView.tsx-parts/useGroupCallTurnEffects.ts", // a line said on a room's call
    "components/coding/CodingChat.tsx", // the follow-up field of a task
    "components/floating-bots/FloatingBots.tsx", // the field of a floating bot
    "components/quick-bar/session.ts", // the quick bar
    "components/voice-mode/useLiveCallEngineSession.ts", // a line said on a call
    "lib/citation-reply.ts", // a comment written on a quote
    "lib/failed-send-retry.ts", // the message box's own words, sent again
    "lib/project-view.ts", // the first message of a project's conversation
    "state/store/fold-live-frame.ts", // the reply of a notification
  ]);
});
