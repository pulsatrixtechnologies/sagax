// @vitest-environment happy-dom
// #8717: Up in an empty message box. In the dots layout it brings the
// person's previous prompt back into the box, as the list published for the
// app that hosts that conversation says, and edits nothing. Every other
// layout keeps Sagax's own: it opens the last message for editing, when
// that message can be edited.
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentDraftText, restoreComposerDraft } from "@/lib/drafts";
import { INTERFACE_LAYOUT_IDS, INTERFACE_LAYOUT_KEY, interfaceLayoutChoice, type InterfaceLayoutId } from "@/lib/interface-layout";
import type { Message } from "@/state/store";
import { useEmptyBoxUp } from "./useEmptyBoxUp";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = { id: "atlas", threadId: "t1", busy: false };
const draftId = "bot:atlas:t1";
const sent = { id: "m1", role: "user", kind: "text", text: "Book the room for Friday" } as Message;
const edit = vi.fn();
let root: Root;
let up: (() => void) | undefined;

function Probe({ last, attachments, busy }: { last?: Message; attachments: boolean; busy: boolean }) {
  up = useEmptyBoxUp({ ...bot, busy }, last, attachments, edit);
  return null;
}

async function mount(layout: InterfaceLayoutId, props: { last?: Message; attachments?: boolean; busy?: boolean } = { last: sent }) {
  interfaceLayoutChoice.set(layout);
  await act(async () => { root.render(createElement(Probe, { last: props.last, attachments: props.attachments ?? false, busy: props.busy ?? false })); });
}

beforeEach(() => {
  restoreComposerDraft(draftId, { text: "", attachments: [] });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => { root.unmount(); });
  restoreComposerDraft(draftId, { text: "", attachments: [] });
  interfaceLayoutChoice.set("sagax");
  localStorage.removeItem(INTERFACE_LAYOUT_KEY);
  vi.clearAllMocks();
});

describe("Up in an empty message box", () => {
  it("brings the previous prompt back in the dots layout, and edits nothing", async () => {
    await mount("dots");
    up!();
    expect(currentDraftText(draftId)).toBe("Book the room for Friday");
    expect(edit).not.toHaveBeenCalled();
  });

  it("brings it back in the dots layout while the bot works or when the message held a file", async () => {
    await mount("dots", { last: sent, attachments: true, busy: true });
    up!();
    expect(currentDraftText(draftId)).toBe("Book the room for Friday");
  });

  it("does nothing in the dots layout when the person has sent nothing yet", async () => {
    await mount("dots", {});
    expect(up).toBeUndefined();
  });

  describe.each(INTERFACE_LAYOUT_IDS.filter((id) => id !== "dots"))("in the %s layout", (layout) => {
    it("opens the last message for editing, the box left empty", async () => {
      await mount(layout);
      up!();
      expect(edit).toHaveBeenCalledWith("m1");
      expect(currentDraftText(draftId)).toBe("");
    });

    it("does nothing for a message with a file, a busy bot or a message still being sent, as before", async () => {
      await mount(layout, { last: sent, attachments: true });
      expect(up).toBeUndefined();
      await mount(layout, { last: sent, busy: true });
      expect(up).toBeUndefined();
      await mount(layout, { last: { ...sent, id: "optimistic-1" } });
      expect(up).toBeUndefined();
    });
  });
});
