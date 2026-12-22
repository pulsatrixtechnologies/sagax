// The tasks shared with the main bot, what waits on the person first
// (PhoneTasks.tsx). It came with the phone layout that left the web
// (M-20261221-168): no screen draws it now. What waits is the Inbox tray's
// list (useInbox, oldest first by sortInbox), each request once; a row opens
// its conversation as the tray opens it.
import { useMemo } from "react";
import { sortInbox } from "../../shared/approvals-inbox";
import { inboxWaitingSignal } from "@/components/approvals/useInboxTrayList";
import { inboxChatTarget, inboxTitle, useInbox } from "@/lib/approvals-inbox";
import { useShowThreads } from "@/lib/thread-preferences";
import { openNotificationTarget } from "@/state/store";
import { useStoreDispatch, useStoreFields } from "@/state/store-selector";
import { useLayoutMainBot } from "./layout-main-bot";
import { PhoneTasks } from "./PhoneTasks";

export function TasksView({ onOpen }: { onOpen: () => void }) {
  const mainBot = useLayoutMainBot();
  const state = useStoreFields("bots", "groups", "routineRuns");
  const dispatch = useStoreDispatch();
  const showThreads = useShowThreads();
  const signal = useMemo(() => inboxWaitingSignal(state.bots), [state.bots]);
  const { data } = useInbox(false, signal);
  const approvals = useMemo(() => {
    const seen = new Set<string>();
    return sortInbox(data?.pending ?? []).filter((entry) => !seen.has(entry.key) && Boolean(seen.add(entry.key)));
  }, [data]).map((entry) => ({
    key: entry.key, title: inboxTitle(entry), botName: entry.botName,
    open: () => { openNotificationTarget(dispatch, inboxChatTarget(entry), state, showThreads); onOpen(); },
  }));
  return mainBot ? <PhoneTasks key={mainBot.id} bot={mainBot} approvals={approvals} onOpen={onOpen} /> : null;
}
