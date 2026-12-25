import { lastWorkspace } from "../../shared/workspace-line.ts";

export type Host = Record<string, any>;

export function createLastAutoPlace(getHost: () => Host) {
  return (threadId: string) => lastWorkspace(getHost().store.messagesFor(threadId));
}
