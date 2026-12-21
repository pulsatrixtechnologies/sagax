import type { EngineInstall } from "../contracts.ts";

// OMP shares pi's protocol and credentials. Only its executable and package differ.
export const OMP_INSTANCE = { driver: "piAgent", displayName: "OMP", config: { cli: "omp" } };
export const OMP_PACKAGE = "@oh-my-pi/pi-coding-agent";
export const OMP_COMMAND = `npm install -g bun ${OMP_PACKAGE}`;
export const OMP_INSTALL: EngineInstall = {
  command: { darwin: OMP_COMMAND, linux: OMP_COMMAND, win32: OMP_COMMAND },
  needsNode: true,
};

export function isOmp(instanceId: string, driver: string | undefined): boolean {
  return instanceId === "omp" && driver === OMP_INSTANCE.driver;
}
