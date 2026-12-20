import { expect, it, vi } from "vitest";
import { workingStepFor } from "../../../shared/working-step.ts";
import { handleItemEvents } from "../../runtime-events/items.ts";
import { createStreamHandlers } from "./session-stream.ts";
import type { AcpSession, AcpSupport } from "./types.ts";

it.each([{ rawInput: { path: "report.txt" } }, { locations: [{ path: "report.txt" }] }])(
  "updates the running activity when a target arrives late via %j", (details) => {
    const current = {
      state: { promptSent: true }, acknowledge: vi.fn(), flushAssistantText: vi.fn(),
      runningTools: new Set(), turnId: "turn",
    };
    const row = { id: "row", tool: { name: "Read", input: "{}" } };
    const host = {
      toolMessageByItem: new Map([["thread:call", row.id]]),
      toolWorkingStep: workingStepFor,
      store: {
        messagesFor: () => [row],
        patchMessage: (_thread: string, _id: string, patch: object) => Object.assign(row, patch),
      },
    };
    const { handleNotification } = createStreamHandlers({
      getSession: () => ({ current }) as unknown as AcpSession,
      support: {} as AcpSupport, threadId: "thread", base: () => ({ threadId: "thread" }),
      ACP_COMPACTION_COLLAPSE_RATIO: 0.5,
      emit: (event) => {
        if (event.type === "item.updated") handleItemEvents(event, {}, host);
      },
    });
    const send = (update: object) => handleNotification({
      method: "session/update", params: { update: { toolCallId: "call", ...update } },
    });
    send({ sessionUpdate: "tool_call", title: "Read", rawInput: {} });
    send({ sessionUpdate: "tool_call_update", status: "in_progress", ...details });
    expect(row.tool.input).toContain("report.txt");
    expect(row.tool).toMatchObject({ name: "Read", step: { detail: "report.txt" } });
  },
);
