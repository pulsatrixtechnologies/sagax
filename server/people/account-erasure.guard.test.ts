// Holds account deletion to what the server really writes.
//
// 1. Every place of the inventory (server/people/account-erasure.ts) has a seed
//    that the end to end test writes and expects gone.
// 2. Every server module that writes to disk and names a person says here what
//    becomes of it at account deletion. A new one fails until it does: add its
//    place to the inventory (and its seed), or say why it needs none.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { PERSON_SEEDS, SEEDED_ELSEWHERE } from "../testing/person-data-seed.ts";
import { KEPT_PLACES, PERSON_PLACES } from "./account-erasure.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const WRITES = /\b(?:writeFileAtomic|writeFileAtomicIfChanged|writeFileSync|writeFile|appendFileSync|appendFile|createWriteStream)\s*\(|new DatabaseSync|INSERT INTO/;
const NAMES_A_PERSON = /principalId|ownerPrincipal|personId|\bprincipal\b|\bperson\b|ownerUserId|\bviewerId\b/i;

/** What becomes of what a module writes when an account is deleted:
 * - place ids of the inventory, or `kept:<id>` of KEPT_PLACES;
 * - `folder`: under `principals/<person id>/`, which goes whole;
 * - `deletion`: removed by the deletion's own steps (erasePersonDataNow);
 * - `bot`: goes with the person's bots and conversations;
 * - `nothing`: writes nothing about one person. */
const LEDGER: Record<string, string> = {
  "business/server/outbound/outbound-calls.ts": "outbound-calls",
  "business/server/qa-inbound-call-harness.ts": "nothing",
  "server/achievements/achievements.ts": "deletion",
  "server/agent-api/host.ts": "bot",
  "server/approvals/confined-writes.ts": "confined-writes",
  "server/approvals/owner-approval-store.ts": "owner-approvals",
  "server/artifacts/artifacts.ts": "artifacts",
  "server/atomic.ts": "nothing",
  "server/attachments/attachment-archives.ts": "uploads deletion",
  "server/attachments/attachment-uploaders.ts": "uploads",
  "server/attachments/attachments.ts": "uploads deletion",
  "server/attest/store.ts": "app-attest",
  "server/auth/idp-revocations.ts": "kept:erasure-queues",
  "server/auth/idp-session.ts": "deletion",
  "server/auth/principals.ts": "kept:principal-record",
  "server/auth/security-keys.ts": "security-keys",
  "server/auth/sessions.ts": "deletion",
  "server/auth/web-bot-auth.ts": "folder",
  "server/backup/workspace-backup-transfer.ts": "kept:backups",
  "server/bot-events/bot-event-subscriptions.ts": "bot-events",
  "server/bots/bot-deletion-overflow.ts": "bot",
  "server/bots/bot-deletion.ts": "bot",
  "server/bots/bot-folder.ts": "bot",
  "server/bots/bot-plugins.ts": "bot folder",
  "server/bots/bot-settings.ts": "deletion",
  "server/bots/bot-tailscale.ts": "tailnet folder",
  "server/bots/bot-task-list.ts": "bot-tasks",
  "server/bots/bot-wizard-store.ts": "bot-wizard",
  "server/bots/bot-zip.ts": "nothing",
  "server/bots/offline-brief.ts": "bot",
  "server/bots/viewer-bot-overrides.ts": "deletion",
  "server/browser/browser-engine.ts": "browser-profiles bot",
  "server/browser/my-chrome/settings.ts": "nothing",
  // a call goes with its bots (CalendarCallManager.removeBot); it keeps no person
  "server/calendar/calendar-calls.ts": "bot",
  "server/capabilities/capabilities-store-migration.ts": "folder",
  "server/capabilities/update-history.ts": "update-history",
  "server/claude-artifacts/runner.ts": "nothing",
  "server/claude-artifacts/tracked.ts": "claude-artifacts",
  "server/cli.ts": "kept:organization-settings",
  "server/cli/schedule-files.ts": "nothing",
  "server/cloud-agents/credentials.ts": "folder",
  "server/cloud-agents/store.ts": "cloud-agents",
  "server/code-branches.ts": "code-branches",
  "server/command-allowlist.ts": "bot",
  "server/computer/computer-care.ts": "computer-care",
  "server/computer/computer-order-store.ts": "desktop-computers",
  "server/computer/container-computer.ts": "bot",
  // Personal servers only. Deleting a bot clears its desktop's saved folder.
  "server/computer/desktop-shared-folder.ts": "bot",
  "server/computer/project-folder.ts": "project-folder-copies",
  // #10243: a person's contact keys and signed device list live in their own folder
  "server/contacts/keys.ts": "principal-folder",
  "server/computer/team-computers.ts": "nothing",
  "server/computer/vps-ssh.ts": "nothing",
  "server/config.ts": "kept:organization-settings",
  "server/connectors/hosts/claude-host.ts": "folder",
  "server/connectors/hosts/test-host.ts": "nothing",
  "server/connectors/registry.ts": "connectors",
  "server/contacts/store.ts": "folder",
  "server/data/sheet.ts": "deletion bot",
  "server/data/tools.ts": "deletion bot",
  "server/decision-log.ts": "kept:decisions",
  "server/desktop/desktop-appearance.ts": "nothing",
  "server/desktop/desktop-bridge-power.ts": "desktop-computers",
  "server/desktop/desktop-bridge-routes.ts": "kept:audit",
  "server/desktop/desktop-bridge.ts": "desktop-computers",
  "server/desktop/lid-return.ts": "desktop-computers",
  "server/desktop/desktop-local-models.ts": "local-models",
  "server/desktop/local-model-endpoint-keys.ts": "local-models",
  "server/drivers/acp/grok-mcp-isolation.ts": "engine-home-copies",
  "server/drivers/acp/grok-spill.ts": "folder",
  "server/drivers/acp/grok.ts": "folder",
  "server/drivers/acp/opencode-go.ts": "folder",
  "server/drivers/acp/qwen.ts": "folder",
  "server/drivers/claude/instance-api.ts": "nothing",
  "server/drivers/claude/turn-prepare-mcp.ts": "nothing",
  "server/drivers/claude/turn-spawn.ts": "nothing",
  "server/drivers/codex-background-text.ts": "nothing",
  "server/drivers/codex/ambient-mcp.ts": "nothing",
  "server/drivers/host-tools.ts": "shared-engine-keys folder",
  "server/drivers/local-inject.ts": "nothing",
  "server/drivers/pi-kit.ts": "folder",
  "server/drivers/pi-mcp-extension.ts": "nothing",
  "server/drivers/pi-model-servers.ts": "folder",
  "server/drivers/pi-send-prepare.ts": "nothing",
  "server/drivers/pi.ts": "folder",
  "server/drivers/spawn-contract.ts": "nothing",
  "server/encryption/content-at-rest.ts": "deletion",
  "server/encryption/content-keys.ts": "deletion",
  "server/encryption/pending-log.ts": "deletion", // the rows of an erased person that wait in memory go with their keys
  "server/engines/account-names.ts": "account-names",
  "server/engines/engine-install.ts": "nothing",
  "server/engines/engine-refusals.ts": "signed-out-holds",
  "server/engines/engine-transcripts.ts": "deletion folder",
  "server/engines/local-prefix-read.ts": "nothing",
  "server/engines/lost-engine-access.ts": "lost-engine-access",
  "server/engines/principal-engine-logins.ts": "engine-sign-ins folder",
  "server/engines/provider-accounts.ts": "nothing",
  "server/engines/provider-keys.ts": "folder",
  "server/environment.ts": "nothing",
  "server/feedback/service.ts": "feedback",
  "server/github/github-credentials.ts": "github-credentials",
  "server/grok-bridge/secrets.ts": "grok-bridge-secrets",
  "server/grok-bridge/store.ts": "grok-bridge",
  "server/heartbeat/heartbeat.ts": "bot",
  "server/host/mcp-servers-host.ts": "bot",
  "server/host/workspace-routes.ts": "nothing", // local CLI sign-in marker, timestamp only
  "server/index-leaves/agentApiStageFiles.ts": "uploads bot",
  "server/index-leaves/ingestEngineHook.ts": "deletion",
  "server/index-leaves/noteSandboxClusterWait.ts": "nothing",
  "server/index-leaves/xPostCard.ts": "bot-leftovers",
  // the server's entry: its own stores are the modules of this list
  "server/index.ts": "deletion",
  "server/insights/activation-notice.ts": "principal-folder",
  "server/insights/events-store.ts": "nothing",
  "server/lid-handoff.ts": "desktop-computers",
  "server/listening/listening-sessions.ts": "listening",
  "server/mail/mailer.ts": "nothing",
  "server/mcp/mcp-health.ts": "nothing",
  "server/mcp/mcp-oauth.ts": "folder",
  "server/mcp/openapi-connector.ts": "folder",
  "server/media/media-proxy.ts": "nothing",
  "server/media/office-media.ts": "uploads deletion",
  "server/meetings/meeting-requests.ts": "bot",
  "server/memes/store.ts": "folder",
  "server/memory/console-memory-mirror.ts": "console-mirror",
  "server/memory/engine-memory-guard.ts": "nothing",
  "server/memory/group-memory.ts": "kept:shared-history",
  "server/memory/memory-store.ts": "bot kept:shared-history",
  "server/memory/memory-upkeep.ts": "bot",
  "server/memory/team-memory.ts": "team-memory",
  "server/messages/message-db.ts": "deletion scheduled-room-messages read-receipts kept:shared-history",
  "server/model-catalog/catalog.ts": "nothing",
  "server/models/model-image.ts": "uploads deletion",
  "server/models/model-tool-test.ts": "nothing",
  "server/models/startup-model-catalog.ts": "nothing",
  // the copy kept on a person's own computer, not on the server
  "server/offline-brief.ts": "nothing",
  "server/offline-return-store.ts": "offline-returns",
  "server/order-follow-ups.ts": "order-follow-ups",
  "server/org/default-installs.ts": "deletion",
  "server/org/org-capabilities.ts": "nothing",
  "server/org/org-flow-plugins.ts": "nothing",
  "server/org/org-github-tokens.ts": "nothing",
  "server/org/org-library.ts": "nothing",
  "server/org/org-problem-log.ts": "kept:audit",
  "server/org/org-teams.ts": "nothing",
  "server/pages/page-board.ts": "pages",
  "server/pages/page-data-approvals.ts": "page-data-approvals",
  "server/pages/page-design-systems.ts": "pages",
  "server/pages/page-files.ts": "kept:page-submissions",
  "server/pages/page-link-approvals.ts": "page-link-approvals",
  "server/pages/page-session.ts": "pages",
  "server/pages/page-source-migration.ts": "moved-artifacts",
  "server/pages/page-source-store.ts": "pages",
  "server/pages/page-store.ts": "page-reader-documents",
  "server/pages/page-sync-job.ts": "pages",
  "server/pages/page-sync-settings.ts": "pages",
  "server/pages/published-pages.ts": "pages",
  "server/pages/published-teams.ts": "nothing",
  "server/people/account-erasure-pending.ts": "kept:erasure-queues",
  "server/people/account-erasure.ts": "marketplaces",
  "server/people/owner-identity.ts": "nothing",
  "server/people/person-connections.ts": "folder",
  "server/people/person-settings.ts": "folder",
  "server/people/preference-import.ts": "bot-leftovers",
  "server/people/user-preferences.ts": "deletion",
  "server/person-memory/record-journal.ts": "folder",
  "server/person-memory/record-store.ts": "folder",
  "server/personal-copy.ts": "personal-copies",
  "server/perspicax/product-fix-cards.ts": "product-health",
  "server/perspicax/role-journal.ts": "roles",
  "server/phone/phone-call-consent.ts": "folder",
  "server/phone/phone-line-contacts.ts": "phone-contacts",
  "server/phone/phone-tools.ts": "phone-grants",
  "server/pi-own-model-servers.ts": "folder",
  "server/plugins/installation-plugins.ts": "nothing",
  "server/plugins/plugin-marketplaces.ts": "marketplaces",
  "server/presets.ts": "nothing",
  "server/proactive/background-brief.ts": "bot-leftovers",
  "server/proactive/flow-watches.ts": "proactive-watches",
  "server/proactive/proactive-choices.ts": "proactive-choices",
  "server/proactive/proactive-metrics.ts": "bot",
  "server/proactive/proactive-wake.ts": "proactive-events",
  "server/proactive/signal-gate-store.ts": "signal-gate",
  "server/proactive/signal-ledger.ts": "signal-ledger",
  "server/profiles/profile-learned.ts": "folder",
  "server/profiles/profile-versions.ts": "bot kept:shared-history",
  "server/push/activity-devices.ts": "deletion",
  "server/push/devices.ts": "deletion",
  "server/push/fcm-devices.ts": "deletion",
  "server/push/ptt.ts": "ptt-channel",
  "server/reach-me/secrets.ts": "reach-me-secrets",
  "server/reach-me/store.ts": "reach-me reach-me-codes",
  "server/recall/semantic-index.ts": "deletion bot",
  "server/remote-support/host-computer-store.ts": "host-computers",
  "server/remote-support/remote-host-access.ts": "remote-host-access",
  "server/remote-support/remote-host-sharing.ts": "remote-host-sharing",
  "server/remote-support/remote-host-teams.ts": "remote-host-teams",
  "server/remote-support/remote-session-actions-audit.ts": "kept:audit",
  "server/remote-support/remote-session-probe.ts": "remote-sessions",
  "server/remote-support/remote-sessions.ts": "remote-sessions",
  "server/remote-support/remote-support-local.ts": "remote-sessions",
  "server/research/store.ts": "folder",
  "server/rooms/section-channels.ts": "kept:shared-access",
  "server/rooms/section-context.ts": "section-contexts",
  "server/routes/bot-zip.ts": "nothing",
  "server/routes/org-capabilities.ts": "nothing",
  "server/routines/routine-history.ts": "bot kept:shared-history",
  "server/routines/routine-shares.ts": "routine-shares",
  "server/routines/routine-watch.ts": "routines",
  "server/rules/custom-rules-store.ts": "custom-rules",
  "server/rules/rule-sets.ts": "bot",
  "server/runner/git.ts": "nothing",
  "server/runtime/store.ts": "deletion",
  "server/safety/moderation.ts": "deletion kept:moderation",
  "server/sandbox/sandbox-bot-folder.ts": "bot",
  "server/sandbox/sandbox-plugins.ts": "nothing",
  "server/sandbox/sandboxd-auth.ts": "nothing",
  "server/sandbox/user-sandbox-manager.ts": "deletion",
  "server/scheduled-sends/scheduled-send-store.ts": "folder",
  "server/skills/skill-history.ts": "bot kept:shared-history",
  "server/skills/skill-library.ts": "folder",
  "server/skills/skill-person-edit.ts": "bot",
  "server/skills/skill-rename-pending.ts": "nothing",
  "server/skills/skill-review.ts": "bot",
  "server/skills/skill-upload.ts": "nothing",
  "server/skills/skills.ts": "bot",
  "server/skills/turn-skill-links.ts": "bot",
  "server/store.ts": "deletion kept:shared-access",
  "server/template-links.ts": "template-links",
  "server/terminal/terminal-audit.ts": "kept:audit",
  "server/threads/thread-file-pins.ts": "bot",
  "server/threads/thread-starters.ts": "thread-starters",
  "server/tools/tool-grants.ts": "kept:tool-grants",
  "server/tools/tool-keep.ts": "tool-keep",
  "server/tools/tool-refusals.ts": "tool-refusals",
  "server/triggers/webhooks.ts": "webhooks",
  "server/turns/held-steers.ts": "turn-files",
  "server/turns/interrupted-turns.ts": "nothing",
  "server/turns/saved-permission-pass.ts": "nothing",
  "server/turns/turn-continuation.ts": "turn-files",
  "server/usage/learned-routing.ts": "nothing",
  "server/usage/limit-failover.ts": "limit-failovers",
  "server/usage/limit-resets.ts": "limit-holds",
  "server/usage/personal-spend-cap.ts": "nothing",
  "server/usage/plan-history.ts": "plan-history",
  "server/usage/spend.ts": "nothing",
  "server/usage/usage-ledger.ts": "kept:usage",
  "server/usage/usage-meter.ts": "folder",
  "server/vault/credential-vault.ts": "deletion folder",
  "server/vault/mcp-key-index.ts": "folder",
  "server/vault/vault-key-reset.ts": "nothing",
  "server/video/video-generation.ts": "video-jobs",
  "server/voice/person-voice-keys.ts": "folder",
  "server/waits/waits.ts": "bot",
  "server/web-search/store.ts": "folder",
  "server/widgets/booking-outcome.ts": "turn-files",
  "server/widgets/code-change.ts": "bot",
  "server/workflows.ts": "workflows",
  "server/workspace-backup.ts": "kept:backups",
  "server/workspace/workspace-manage.ts": "bot kept:project-files",
  "server/workspace/workspace.ts": "bot kept:project-files",
};

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name === "testing" ? [] : sources(path);
    return entry.name.endsWith(".ts") && !/\.(?:test|generated)\.|\.d\.ts$/.test(entry.name) ? [path] : [];
  });
}

describe("account deletion covers what the server keeps of a person", () => {
  it("seeds every place of the inventory, and no other", () => {
    const seeded = [...PERSON_SEEDS.map((entry) => entry.place), ...SEEDED_ELSEWHERE].sort();
    expect(seeded).toEqual(PERSON_PLACES.map((place) => place.id).sort());
    expect(new Set(seeded).size).toBe(seeded.length);
  });

  it("has an answer for every module that writes to disk and names a person", () => {
    const found = [join(ROOT, "server"), join(ROOT, "business", "server")].flatMap(sources)
      .filter((path) => {
        const text = readFileSync(path, "utf8");
        return WRITES.test(text) && NAMES_A_PERSON.test(text);
      })
      .map((path) => relative(ROOT, path).split(sep).join("/"));
    // missing from the ledger: decide what account deletion does with it
    expect(found.filter((name) => !(name in LEDGER)).sort()).toEqual([]);
    // gone or no longer writing: take its line out
    expect(Object.keys(LEDGER).filter((name) => !found.includes(name)).sort()).toEqual([]);
  });

  it("points at places and kept reasons that exist", () => {
    const known = new Set([
      ...PERSON_PLACES.map((place) => place.id),
      ...KEPT_PLACES.map((place) => `kept:${place.id}`),
      "folder", "deletion", "bot", "nothing",
    ]);
    const unknown = Object.entries(LEDGER).flatMap(([name, answer]) => answer.split(" ").filter((word) => !known.has(word)).map((word) => `${name}: ${word}`));
    expect(unknown).toEqual([]);
  });
});
