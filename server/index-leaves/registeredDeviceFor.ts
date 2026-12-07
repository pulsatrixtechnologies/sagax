// @ts-nocheck
/** registeredDeviceFor (#1388). Pure move from server/index.ts. */
import { workerKey } from "../worker-lifecycle.ts";
import { workerOwns } from "../workers.ts";
export type Host = Record<string, any>;

export function createRegisteredDeviceFor(getHost: () => Host): any {
function registeredDeviceFor(input: { sessionId?: string; userId: string }) {
  const host = getHost();

  if (!input.userId) return null;
  const deviceId = input.sessionId
    ? host.sessionDeviceIds.get(input.sessionId) ?? null
    : host.loopbackDeviceIds.get(input.userId) ?? null;
  if (!deviceId) return null;
  if (!workerOwns(host.registeredWorkers, deviceId, input.userId)) return null;
  const ownerSession = host.deviceOwnerSession.get(workerKey({ userId: input.userId, deviceId }));
  if (input.sessionId) return ownerSession === input.sessionId ? deviceId : null;
  return ownerSession === "" ? deviceId : null;

}
  return registeredDeviceFor;
}
