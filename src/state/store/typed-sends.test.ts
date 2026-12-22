// @vitest-environment happy-dom
// The server reads a send the person did not write as a press on what the bot drew (server/index-leaves/botmailConfined.ts),
// so every send says which it is, and only the places where a person writes or speaks may say `typed`.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => null));
vi.mock("./api", async (original) => ({ ...await original<typeof import("./api")>(), api }));

import { followUpSend } from "@/lib/follow-up-composer";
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
