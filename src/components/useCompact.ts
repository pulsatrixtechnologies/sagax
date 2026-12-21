import { useState } from "react";
import { api } from "@/state/store";
import { useStoreDispatch } from "@/state/store-selector";

/** One request at a time per control; a failure lands in the chat's error banner. */
export function useCompact() {
  const dispatch = useStoreDispatch();
  const [pending, setPending] = useState(false);
  const run = (path: string, body: unknown) => {
    if (pending) return;
    setPending(true);
    void api(path, { method: "POST", body: JSON.stringify(body) })
      .catch((cause) => dispatch({ type: "error", message: cause instanceof Error ? cause.message : String(cause) }))
      .finally(() => setPending(false));
  };
  return { pending, run };
}
