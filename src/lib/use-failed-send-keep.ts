// Binds the signed-in person to the durable queue and, once the server
// answers, sends what this page still holds (#6615).
import { useEffect, useLayoutEffect } from "react";
import { useStoreDispatch, useStoreGetter, useStoreSelector } from "@/state/store-selector";
import { currentTaskBot, type AppState } from "@/state/store/model";
import { useNetworkOnline } from "./drafts";
import { flushDurableQueue, followFailedSendDismissals, installFailedSendPersistence, localDraftStore, restoreDurableQueue } from "./failed-send-keep";
import { composerImageTargetsSupport } from "./failed-send-retry";
import { groupMemberBots } from "./group-members";
import { viewerActorId } from "./viewer";

function retryImages(state: AppState, botId: string | undefined, groupId: string | undefined, threadId: string) {
  const profile = state.bots.find((bot) => bot.id === botId);
  const group = state.groups.find((candidate) => candidate.id === groupId);
  if (!group?.peopleDm && !state.instances.length) return () => undefined;
  return composerImageTargetsSupport(
    state.instances,
    profile && currentTaskBot(profile, threadId),
    group,
    group ? groupMemberBots(group, state.bots) : [],
    state.config?.viewer?.principalId ?? undefined,
  ).imageTargetsSupport;
}

export function useFailedSendKeep(): void {
  const config = useStoreSelector((state) => state.config);
  const connected = useStoreSelector((state) => state.connected);
  const hydrated = useStoreSelector((state) => state.hydrated);
  const instances = useStoreSelector((state) => state.instances);
  const online = useNetworkOnline();
  const dispatch = useStoreDispatch();
  const getState = useStoreGetter();
  const person = config ? viewerActorId(config) : null;
  const store = localDraftStore();
  useLayoutEffect(() => {
    installFailedSendPersistence(person, store);
    if (!person || !store) return;
    restoreDurableQueue(store, person);
    return followFailedSendDismissals(store, person);
  }, [person, store]);
  useEffect(() => {
    if (!person || !store || !online || !connected || !hydrated) return;
    flushDurableQueue(store, person, (action) => dispatch(action), {
      streamDown: () => {
        const current = getState();
        return current.everConnected && !current.connected;
      },
      imageTargetsSupport: (route, send, message, mode) => retryImages(
        getState(),
        route.type === "send" ? route.botId : undefined,
        route.type === "sendGroup" ? route.groupId : undefined,
        send.threadId,
      )(message, mode),
      showRefusal: (message) => dispatch({ type: "error", message }),
    });
  }, [person, store, online, connected, hydrated, instances, dispatch, getState]);
}
