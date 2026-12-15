// @ts-nocheck
/** Readiness computer rows. Moved out of server/index.ts.
 * When the person's order (or today's rule) would start an Auto routine in
 * the cloud, that cloud counts as available without waking it. A cloud
 * routine keeps the running probe. A routine that runs as someone other
 * than the bot's owner does not put computer names on the check line. */
import { routineOrderCloudCovers, routineStartComputer } from "../../shared/routine-run-place.ts";

export type Host = Record<string, any>;

function orderDevices(host, principal) {
  return host.desktopBridges.devices(principal).flatMap((device) => device.kind === "phone" || !device.access
    ? []
    : [{ key: device.key, name: device.name, online: device.online, access: device.access }]);
}

/** The same devices, with which of them registered a Local VM when the bridge knows. */
export function routinePlaceDevices(host, principal) {
  const vmKeys = typeof host.desktopBridges.localVmKeys === "function" ? host.desktopBridges.localVmKeys(principal) : null;
  const devices = orderDevices(host, principal);
  return vmKeys ? devices.map((device) => ({ ...device, localVm: vmKeys.has(device.key) })) : devices;
}

/** The person a routine's turn works for: the bot owner, whose environment
 * and order the turn uses whatever runAs says (server/sandbox/
 * user-sandbox-routing.ts, server/turns/start-turn-prepare-admit.ts), else
 * the person it runs as. Lower case, "" when nobody is known. */
export function routineTurnPerson(host: Host, bot: unknown, routine: { botId?: string; runAs?: string }): string {
  const owner = typeof host.effectiveBotOwner === "function" ? host.effectiveBotOwner(bot) ?? "" : "";
  const runAs = typeof host.effectiveRunAs === "function" ? host.effectiveRunAs({ botId: routine.botId, ...(routine.runAs ? { runAs: routine.runAs } : {}) }) ?? "" : "";
  return String(owner || runAs).trim().toLowerCase();
}

export function createRoutineReadinessComputers(getHost: () => Host) {
  return async function routineReadinessComputers(routine, run, signal) {
    const host = getHost();
    const bot = host.store.bot(run.botId);
    if (!bot) return undefined;
    // The person whose computers, order and cloud the turn uses: the bot
    // owner whatever runAs says, by the one rule the routine's page and the
    // cited-path check call (#7933 second review).
    const principal = routineTurnPerson(host, bot, run) || host.localPrincipalId();
    const org = host.IDENTITY.kind === "perspicax";
    const computers = org
      ? host.desktopBridges.devices(principal).filter((device) => device.access !== "never")
      : host.sharedComputers.status(principal);
    const rows = computers.map((row) => ({ name: row.name, online: row.online }));
    const botHosts = host.effectiveRemoteHosts(bot);
    if (botHosts.length) {
      const listed = await host.remoteBotHosts.available(principal);
      if (listed.available) for (const remote of listed.hosts.filter((item) => botHosts.includes(item.hostId))) {
        rows.push({ name: remote.hostname ?? "Computer", online: remote.state !== "enrolled" ? false : remote.lastSeenAt ? Date.now() - Date.parse(remote.lastSeenAt) < 120_000 : undefined });
      }
    }
    const runOn = run.runOn ?? routine.runOn;
    const sandbox = Boolean(host.userSandbox);
    const cloudOnly = Boolean(org && sandbox && host.cloudOnlyBot?.(bot.id));
    const place = org && sandbox && typeof host.desktopBridges.orderOf === "function"
      ? { runOn, botComputer: bot.computer ?? null, botOrder: bot.computerOrder ?? null, personOrder: host.desktopBridges.orderOf(principal), devices: routinePlaceDevices(host, principal), sandboxConfigured: true, hideNames: false, cloudOnly }
      : null;
    if (place && routineOrderCloudCovers(place) && !rows.some((row) => row.name === "Cloud computer")) {
      rows.push({ name: "Cloud computer", online: true });
    }
    // The person's computer a run of this routine starts on, by the same rule
    // as the routine's page (shared/routine-run-place.ts). Requires computer
    // waits for that computer: a stopped cloud the run would not use holds no
    // run. A bot kept on one place by its computer setting keeps the rows
    // below, and so does a cloud-only bot, which starts in the cloud.
    const startKey = place && bot.computer == null && runOn !== "cloud" && !cloudOnly ? routineStartComputer(place) : null;
    const startAt = startKey ? computers.findIndex((device) => device.key === startKey) : -1;
    // A cloud-only bot starts in the cloud whatever Works on says. The page
    // cannot see this file, so only the check accounts for it.
    if (runOn !== "cloud" && cloudOnly && !rows.some((row) => row.name === "Cloud computer")) {
      rows.push({ name: "Cloud computer", online: true });
    }
    const surface = runOn === "cloud" ? "cloud" : bot.computer ?? (startAt < 0 && routine.requires?.computer && org && host.userSandbox ? "cloud" : undefined);
    const required = runOn === "cloud" || routine.requires?.computer === true;
    const cloudRow = rows.some((row) => row.name === "Cloud computer");
    if (surface && surface !== "off" && surface !== "browser") {
      if (surface === "cloud" && org && host.userSandbox && principal && !cloudRow) {
        let status = await host.userSandbox.status(principal, bot.id);
        const until = Date.now() + 3_500;
        while (status.state !== "running" && (status.starting || status.waking) && !signal.aborted && Date.now() < until) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          if (!signal.aborted) status = await host.userSandbox.status(principal, bot.id);
        }
        rows.push({ name: "Cloud computer", online: status.state === "running" });
      } else if (surface !== "cloud" || !cloudRow) {
        const option = (await host.selectableComputers(bot)).find((item) => item.surface === surface);
        // A managed computer that can wake is available. A failed status check
        // is unknown, not offline: dispatch rechecks it and the run retries.
        if (option) rows.push({ name: option.label, online: option.checkFailed ? undefined : option.available, ...(option.reason ? { detail: option.reason } : {}) });
      }
    }
    const marked = surface && surface !== "off" && surface !== "browser"
      ? rows.map((row) => ({ ...row, needed: required && (row.name === "Cloud computer" || row.name === host.surfaceLabel(surface)) }))
      : required && startAt >= 0 ? rows.map((row, index) => ({ ...row, needed: index === startAt }))
      : rows;
    const owner = String(host.effectiveBotOwner(bot) ?? "").trim().toLowerCase();
    const actor = String(host.effectiveRunAs(run) ?? "").trim().toLowerCase();
    if (actor && owner && actor !== owner) {
      for (const row of marked) if (row.name !== "Cloud computer") row.name = "Computer";
    }
    return marked;
  };
}
