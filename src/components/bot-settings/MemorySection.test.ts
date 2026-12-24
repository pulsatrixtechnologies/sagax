import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import * as layout from "@/lib/ui-layout/preference";
import type { MemoryCapacity, MemoryFileInfo, MemoryJournalRow } from "@/lib/memory";

vi.mock("../DesktopCapabilities", () => ({
  useDesktopCapabilities: () => ({}),
  useCaptionChrome: () => ({ padClass: "" }),
  useMacInsetChrome: () => ({ macInset: false, browser: false }),
}));

const { MemoryToggleCard, ConflictNotice, LendingReviewNotice, MemoryEditorDialog, MemoryFileRows, MemoryGauge, MemoryJournalList, MemoryUpkeepCard, keptMemoryDraft, memorySaveStillHere } = await import("./MemorySection");

// renderToStaticMarkup HTML-escapes quotes and apostrophes; decode before
// comparing against plain-text fixtures.
function render(element: Parameters<typeof renderToStaticMarkup>[0]): string {
  return renderToStaticMarkup(element).replace(/&#x27;/g, "'").replace(/&quot;/g, '"');
}

const index = (overrides: Partial<MemoryCapacity> = {}): MemoryCapacity => ({
  lines: 40,
  bytes: 2_000,
  maxLines: 200,
  maxBytes: 24_000,
  loadedLines: 40,
  loadedBytes: 2_000,
  truncated: false,
  hash: "h",
  ...overrides,
});

describe("memory reload", () => {
  it("keeps every earlier draft when reload is needed twice", () => {
    expect(keptMemoryDraft(null, "First draft.")).toBe("First draft.");
    expect(keptMemoryDraft("First draft.", "First draft.")).toBe("First draft.");
    expect(keptMemoryDraft("First draft.", "Second draft.")).toBe("First draft.\n\nSecond draft.");
  });

  it("ignores a save that finishes after the person moved to another bot", () => {
    expect(memorySaveStillHere("ada", "ada", "MEMORY.md", "MEMORY.md")).toBe(true);
    expect(memorySaveStillHere("ada", "nimbus", "MEMORY.md", "MEMORY.md")).toBe(false);
    expect(memorySaveStillHere("ada", "ada", null, "MEMORY.md")).toBe(false);
  });
});

describe("MemoryGauge", () => {
  it("names pressure and drops the meters when the reading is unavailable", () => {
    const gauge = (reading: MemoryCapacity | null) => render(createElement(MemoryGauge, { index: reading }));
    const normal = gauge(index());
    expect(normal).toContain("Normal");
    expect(normal).toContain("memory:pressure");
    expect(normal).toContain("memory:meters");
    expect(gauge(index({ bytes: 20_000 }))).toContain("Nearly full");
    expect(gauge(index({ lines: 200 }))).toContain(">Full<");
    expect(gauge(index({ lines: 260, truncated: true }))).toContain(">Full<");
    const unavailable = gauge(null);
    expect(unavailable).toContain("Unavailable");
    expect(unavailable).not.toContain('role="meter"');
  });

  it("respects the saved pressure position and visibility", () => {
    const saved = layout.defaultUiLayout();
    const zone = saved.zones.botPage;
    zone.order = ["memory:meters", "memory:pressure"];
    const hook = vi.spyOn(layout, "useUiLayout").mockReturnValue(saved);
    try {
      const gauge = () => render(createElement(MemoryGauge, { index: index() }));
      expect(gauge()).toMatch(/40 \/ 200.*Memory pressure/);
      zone.hidden = ["memory:pressure"];
      expect(gauge()).not.toContain("Memory pressure");
      expect(gauge()).toContain("40 / 200");
    } finally {
      hook.mockRestore();
    }
  });

  it("shows two meters with their numbers and no sentence", () => {
    const markup = render(createElement(MemoryGauge, { index: index() }));
    expect(markup).toContain("40 / 200");
    expect(markup).toContain("2 KB / 23.4 KB");
    // tabular-nums gives the decimal mark a digit's width in the Claude skin
    expect(markup).toMatch(/<span class="w-\[120px\] shrink-0 text-right">2 KB \/ 23\.4 KB<\/span>/);
    expect(markup).not.toContain(" of 200 lines");
    expect(markup).toContain('aria-valuenow="20"');
    expect(markup).toContain("bg-accent");
    expect(markup).not.toContain("bg-danger");
  });

  it("turns red and says how many lines are not being loaded", () => {
    const markup = render(createElement(MemoryGauge, { index: index({ lines: 260, loadedLines: 200, truncated: true }) }));
    expect(markup).toContain("60 lines are not loaded");
    expect(markup).toContain("bg-danger");
    // the bar never overflows its track
    expect(markup).toContain('aria-valuenow="100"');
  });
});

describe("ConflictNotice", () => {
  it("names the bot, promises nothing was saved, and offers both ways out", () => {
    const markup = render(createElement(ConflictNotice, { botName: "Scout", busy: false, onReload: vi.fn(), onOverwrite: vi.fn() }));
    expect(markup).toContain("Scout changed this file while you were editing.");
    expect(markup).toContain("Nothing has been saved.");
    expect(markup).toContain(">Reload<");
    expect(markup).toContain(">Overwrite with mine<");
  });
});

describe("MemoryFileRows", () => {
  const files: MemoryFileInfo[] = [
    { path: "memory/clients.md", name: "clients.md", bytes: 120, modifiedAt: Date.now() - 3 * 60_000 },
  ];

  it("lists files with size and age, and a delete control per row", () => {
    const markup = render(createElement(MemoryFileRows, { files, empty: "No topic files yet.", onOpen: vi.fn(), onDelete: vi.fn() }));
    expect(markup).toContain("clients.md");
    expect(markup).toContain("120 B");
    expect(markup).toContain("3 min ago");
    expect(markup).toContain('aria-label="Delete clients.md"');
  });

  it("says its empty line for an empty list", () => {
    expect(render(createElement(MemoryFileRows, { files: [], empty: "No topic files yet.", onOpen: vi.fn(), onDelete: vi.fn() }))).toContain("No topic files yet.");
  });
});

describe("MemoryJournalList", () => {
  const now = Date.UTC(2026, 8, 10, 12, 0, 0);
  const rows: MemoryJournalRow[] = [
    {
      id: "r1",
      at: now - 3 * 60_000,
      botId: "b1",
      path: "MEMORY.md",
      actor: "bot",
      via: "turn",
      threadId: "t1",
      threadTitle: "Follow-up",
      kind: "edited",
      beforeHash: "a",
      afterHash: "b",
      diff: "--- a/MEMORY.md\n+++ b/MEMORY.md\n@@ -1,0 +1,2 @@\n+one\n+two",
      added: 2,
      removed: 0,
      canRevert: true,
    },
    {
      id: "r2",
      at: now - 26 * 3_600_000,
      botId: "b1",
      path: "memory/keys.md",
      actor: "bot",
      via: "turn",
      kind: "edited",
      beforeHash: "c",
      afterHash: "d",
      diff: "",
      added: 1,
      removed: 1,
      canRevert: false,
      revertUnavailableReason: "The earlier version contained sensitive text that was hidden, so it cannot be restored exactly.",
    },
  ];

  it("shows Loading… and the empty state", () => {
    expect(render(createElement(MemoryJournalList, { rows: null, botName: "Scout", reverting: null, onRevert: vi.fn() }))).toContain("Loading…");
    expect(render(createElement(MemoryJournalList, { rows: [], botName: "Scout", reverting: null, onRevert: vi.fn() }))).toContain("No changes recorded yet.");
  });

  it("reads each row as a sentence with the chat it came from, and offers Undo", () => {
    const markup = render(createElement(MemoryJournalList, { rows, botName: "Scout", reverting: null, onRevert: vi.fn(), now }));
    expect(markup).toContain("Scout added 2 lines to MEMORY.md");
    expect(markup).toContain("3 min ago");
    expect(markup).toContain("from chat “Follow-up”");
    expect(markup).toContain("+2 −0 · show what changed");
    expect(markup).toContain("+one");
    expect(markup.match(/>Undo</g)).toHaveLength(1);
    // the redacted row explains itself instead of offering an Undo it cannot honour
    expect(markup).toContain("Can't undo");
    expect(markup).toContain("sensitive text that was hidden");
    expect(markup).toContain("Scout rewrote 1 line in the keys topic");
    expect(markup).toContain("yesterday");
  });

  it("marks the row being undone", () => {
    const markup = render(createElement(MemoryJournalList, { rows, botName: "Scout", reverting: "r1", onRevert: vi.fn(), now }));
    expect(markup).toContain("Undoing…");
  });
});

describe("MemoryUpkeepCard", () => {
  const noop = () => undefined;
  it("explains the switch and hides the tidy button while off", () => {
    const markup = render(createElement(MemoryUpkeepCard, { enabled: false, status: null, tidying: false, onToggle: noop, onTidy: noop }));
    expect(markup).toContain("Upkeep");
    // the explanation is behind the switch's info button
    expect(markup).toContain("you can undo it");
    expect(markup).not.toContain("you can remove any");
    expect(markup).not.toContain("Tidy up now");
  });

  it("shows the last tidy-up and says when the engine cannot run the model steps", () => {
    const markup = render(createElement(MemoryUpkeepCard, {
      enabled: true,
      status: { enabled: true, modelSteps: false, lastTidy: { at: Date.now() - 60_000, expired: 1, duplicates: 2, superseded: 0, deferred: 0, contradictionsChecked: false } },
      tidying: false,
      onToggle: noop,
      onTidy: noop,
    }));
    expect(markup).toContain("Tidy up now");
    expect(markup).toContain("archived 1 expired note, merged 2 duplicates");
    expect(markup).toContain("Limited with this bot");
    expect(markup).toContain("can't make the quick background model call");
    const noticed = render(createElement(MemoryUpkeepCard, { enabled: true, status: { enabled: true, modelSteps: true, lastCapture: { at: Date.now() - 60_000, added: 1, topics: 2, aboutMe: 1 } }, tidying: false, onToggle: noop, onTidy: noop }));
    expect(noticed).toContain("Last noticed 3 facts");
    expect(noticed).not.toContain("already known");
  });

  it("shows a receipt of what the last capture added and what was already known (M3)", () => {
    const status = (lastCapture: { added: number; topics?: number; known?: number }) => render(createElement(MemoryUpkeepCard, {
      enabled: true, status: { enabled: true, modelSteps: true, lastCapture: { at: Date.now() - 60_000, aboutMe: 0, ...lastCapture } }, tidying: false, onToggle: noop, onTidy: noop,
    }));
    const both = status({ added: 2, topics: 1, known: 2 });
    expect(both).toContain("Last noticed 3 facts");
    expect(both).toContain("2 were already known.");
    expect(status({ added: 1, known: 1 })).toContain("1 was already known.");
    const none = status({ added: 0, known: 4 });
    expect(none).toContain("nothing new");
    expect(none).toContain("4 were already known.");
    // an older report without the count reads as before
    expect(status({ added: 0 })).not.toContain("nothing new");
  });

  it("shows Learn from group chats beside upkeep, only while upkeep is on", () => {
    const rooms = { enabled: false, saving: false, error: "", onToggle: noop };
    const on = render(createElement(MemoryUpkeepCard, { enabled: true, status: null, tidying: false, onToggle: noop, onTidy: noop, rooms }));
    expect(on).toContain("Learn from group chats");
    expect(on).toContain("fewer people can see than the bot never feeds its memory");
    // Sagax's SwitchRow: the switch is named by the label that wraps it
    expect(on).toMatch(/<label[^>]*>(?:(?!<\/label>).)*Learn from group chats(?:(?!<\/label>).)*role="switch"/s);
    const failed = render(createElement(MemoryUpkeepCard, { enabled: true, status: null, tidying: false, onToggle: noop, onTidy: noop, rooms: { ...rooms, error: "Could not save the group chat setting." } }));
    expect(failed).toContain('role="alert"');
    const off = render(createElement(MemoryUpkeepCard, { enabled: false, status: null, tidying: false, onToggle: noop, onTidy: noop, rooms }));
    expect(off).not.toContain("Learn from group chats");
  });

  it("says under Learn from group chats when this bot's engine can't make the background call, and only then", () => {
    const rooms = { enabled: true, saving: false, error: "", onToggle: noop };
    const line = "can't make the background model call this needs, so it won't learn anything from group chats";
    const cannot = render(createElement(MemoryUpkeepCard, { enabled: true, status: { enabled: true, modelSteps: false }, tidying: false, onToggle: noop, onTidy: noop, rooms }));
    expect(cannot).toContain(line);
    // the line sits with the group chat switch (Sagax keeps the card's own
    // "limited" note under the upkeep switch, above it)
    expect(cannot.indexOf(line)).toBeGreaterThan(cannot.indexOf("Learn from group chats"));
    expect(cannot.indexOf(line)).toBeGreaterThan(cannot.indexOf("can't make the quick background model call upkeep uses"));
    // Sagax keeps its own limited note (botPanel.memory.noSteps), once
    expect(cannot.split("can't make the quick background model call upkeep uses").length).toBe(2);
    const can = render(createElement(MemoryUpkeepCard, { enabled: true, status: { enabled: true, modelSteps: true }, tidying: false, onToggle: noop, onTidy: noop, rooms }));
    expect(can).toContain("Learn from group chats");
    expect(can).not.toContain(line);
    expect(can).not.toContain("can't make the quick background model call");
    // switched off, the line still says what turning it on would do
    const off = render(createElement(MemoryUpkeepCard, { enabled: true, status: { enabled: true, modelSteps: false }, tidying: false, onToggle: noop, onTidy: noop, rooms: { ...rooms, enabled: false } }));
    expect(off).toContain(line);
  });
});

describe("MemoryEditorDialog", () => {
  const editing = {
    path: "memory/work-style.md",
    text: "hello note",
    hash: "h",
    dirty: true,
    readOnly: false,
  };
  const props = {
    editing,
    botName: "Scout",
    conflict: null,
    saving: false,
    savedDraft: null,
    onChange: vi.fn(),
    onSave: vi.fn(),
    onDiscard: vi.fn(),
    onClose: vi.fn(),
    onReload: vi.fn(),
    onOverwrite: vi.fn(),
    onDismissDraft: vi.fn(),
    onOpenIndex: vi.fn(),
  };

  it("shows the file as a pushed page, with save and a way back to the index", () => {
    const markup = render(createElement(MemoryEditorDialog, props));
    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('data-panel-page=""');
    expect(markup).toContain('data-memory-editor-page=""');
    expect(markup).toContain("memory/work-style.md");
    expect(markup).toContain("hello note");
    expect(markup).toContain(">Save<");
    expect(markup).toContain("Back to MEMORY.md");
    expect(markup).toContain('aria-label="Close memory editor"');
  });

  it("hides the index shortcut when the open file is MEMORY.md", () => {
    const markup = render(createElement(MemoryEditorDialog, { ...props, editing: { ...editing, path: "MEMORY.md", dirty: false } }));
    expect(markup).not.toContain("Back to MEMORY.md");
    expect(markup).toContain(">Save<");
  });

  it("keeps a daily log read-only", () => {
    const markup = render(createElement(MemoryEditorDialog, {
      ...props,
      editing: { path: "memory/log/2026-10-05.md", text: "did the work", hash: "h", dirty: false, readOnly: true },
    }));
    expect(markup).toContain("read-only here");
    expect(markup).not.toContain(">Save<");
  });
});

describe("LendingReviewNotice", () => {
  const changed = ["MEMORY.md", "/srv/projects/site/CLAUDE.md"];
  it("says plainly why the bot cannot use the Mac, names what changed, and marks it reviewed in one click", () => {
    const onReviewed = vi.fn();
    const markup = render(createElement(LendingReviewNotice, { changed, stale: false, busy: false, onReviewed }));
    expect(markup).toContain("This bot's memory was changed in a conversation you didn't write, so it can't use your Mac.");
    expect(markup).toContain("Changed:");
    for (const file of changed) expect(markup).toContain(`>${file}<`);
    expect(markup).toContain(">Mark reviewed<");
    const tree = LendingReviewNotice({ changed, stale: false, busy: false, onReviewed }) as { props: { children: Array<{ type: string; props: { onClick?: () => void } }> } };
    tree.props.children.find((child) => child.type === "button")!.props.onClick!();
    expect(onReviewed).toHaveBeenCalledOnce();
  });
  it("says so when the memory changed again after the owner looked", () => {
    const markup = render(createElement(LendingReviewNotice, { changed, stale: true, busy: false, onReviewed: vi.fn() }));
    expect(markup).toContain("The memory changed again after you looked");
  });
});

describe("MemoryToggleCard", () => {
  it("renders memory as a switch, checked when on, with the description", () => {
    const markup = render(createElement(MemoryToggleCard, { enabled: true, busy: false, onToggle: vi.fn() }));
    expect(markup).toContain('role="switch"');
    expect(markup).toContain('aria-checked="true"');
    expect(markup).not.toContain('type="checkbox"');
    expect(markup).toContain("Use memory");
    expect(markup).toContain("Off stops memory prompts");
    expect(markup).toContain("<label");
  });

  it("is unchecked when off and disabled while the bot is busy", () => {
    const markup = render(createElement(MemoryToggleCard, { enabled: false, busy: true, onToggle: vi.fn() }));
    expect(markup).toContain('aria-checked="false"');
    expect(markup).toContain("disabled");
  });
});
