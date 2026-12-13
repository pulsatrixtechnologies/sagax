import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { visibleSidebarThreads } from "./SidebarThreadRow";
import { UngroupedThreads } from "./UngroupedThreads";

it("keeps every default sidebar row and the separate bot quota when folded", () => {
  const older = [
    { pinned: true }, { unread: true }, { activity: "waiting-on-you" as const },
    { activity: "working" as const }, { queued: true }, { waitingForTeammates: true },
  ];
  const tasks = [
    ...Array.from({ length: 14 }, (_, i) => ({ threadId: "recent" + i, title: "Recent " + i })),
    ...older.map((state, i) => ({ ...state, threadId: "older" + i, title: "Older " + i })),
    ...Array.from({ length: 7 }, (_, i) => ({ threadId: "bot" + i, title: "Bot " + i })),
  ];
  const apart = (task: { threadId: string }) => task.threadId.startsWith("bot");
  const visible = visibleSidebarThreads(tasks, "recent13", "", [], false, apart);
  const html = renderToStaticMarkup(
    createElement(UngroupedThreads<(typeof tasks)[number]>, {
      tasks, visible, projectIds: [], activeId: "recent13", apart,
      hideSettled: false, expanded: false, showAll: false, setShowAll: () => {},
      render: (task) => createElement("div", { key: task.threadId, "data-sidebar-thread-row": task.threadId }, task.title),
    }),
  );
  for (const task of visible) expect(html).toContain(`data-sidebar-thread-row="${task.threadId}"`);
  expect(html).not.toContain('"bot6"');
  expect(html).not.toContain('"recent12"');
});
