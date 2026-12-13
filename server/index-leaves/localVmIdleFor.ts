// @ts-nocheck
/** localVmIdleFor (#1388). Pure move from server/index.ts. */
import { stopIdleDesk, targetDeskStaysAwake } from "../computer/desk-awake.ts";
export type Host = Record<string, any>;

export function createLocalVmIdleFor(getHost: () => Host): any {
function localVmIdleFor(target: LocalVmTarget) {
  const host = getHost();
  const { containerComputerAction, containerComputerStatus } = host;
  const staysAwake = () => targetDeskStaysAwake(target, (botId) => host.store?.bot?.(botId));

  let idle = host.localVmIdles.get(target.key);
  if (idle) return idle;
  idle = new host.LocalVmIdleTimer(
    host.localVmIdleMs(),
    () => host.localVmImageBusy || host.localVmLifecycleBusy.has(target.key) || host.localVmActiveThreads.has(target.key) || staysAwake(),
    async () => {
      host.localVmLifecycleBusy.add(target.key);
      try {
        const outcome = await stopIdleDesk({
          staysAwake,
          status: () => containerComputerStatus(undefined, undefined, target),
          stop: async () => {
            const stopped = await containerComputerAction("stop", undefined, undefined, target);
            host.recordLocalVmIdleStop(target.key, stopped.stopped_at);
          },
        });
        // Opting in during the status call re-arms the same 10 minute window.
        if (outcome === "kept") host.localVmIdles.get(target.key)?.touch();
      } finally {
        host.localVmLifecycleBusy.delete(target.key);
      }
    },
  );
  host.localVmIdles.set(target.key, idle);
  return idle;

}
  return localVmIdleFor;
}
