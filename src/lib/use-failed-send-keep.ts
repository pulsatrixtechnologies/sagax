// Binds the signed-in person to the durable queue and, once the server
// answers, sends what this page still holds (#6615).
import { useEffect } from "react";
import { useStoreDispatch, useStoreGetter, useStoreSelector } from "@/state/store-selector";
import { forgetAttachmentUploads } from "./attachment-uploads";
import { useNetworkOnline } from "./drafts";
import { flushDurableQueue, installFailedSendPersistence, localDraftStore, restoreDurableQueue } from "./failed-send-keep";
import { viewerActorId } from "./viewer";

export function useFailedSendKeep(): void {
  const config = useStoreSelector((state) => state.config);
  const connected = useStoreSelector((state) => state.connected);
  const online = useNetworkOnline();
  const dispatch = useStoreDispatch();
  const getState = useStoreGetter();
  const person = config ? viewerActorId(config) : null;
  const store = localDraftStore();
  installFailedSendPersistence(person, store);
  if (person && store) restoreDurableQueue(store, person);
  useEffect(() => {
    if (!person || !store || !online || !connected) return;
    flushDurableQueue(store, person, (action) => dispatch(action), {
      streamDown: () => {
        const current = getState();
        return current.everConnected && !current.connected;
      },
      onSent: (send) => forgetAttachmentUploads(send.attachmentIds ?? []),
    });
  }, [person, store, online, connected, dispatch, getState]);
}
