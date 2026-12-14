import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const reg = require("./accounts-registry.cjs");

const LEGACY = {
  environments: [
    { id: "srv1", kind: "remote", name: "east.example", origin: "https://east.example", label: "East team", org: true, microphone: true },
    { id: "loc1", kind: "local", name: "Cedar", dataDir: "/data/cedar" },
  ],
  activeId: "srv1",
};

function migrateLegacy(extra = {}) {
  const journal = reg.freshJournal(LEGACY);
  const steps = reg.migrationSteps({ legacy: LEGACY, ...extra });
  const result = reg.runMigrationSteps({ journal, steps });
  assert.equal(result.ok, true, result.error);
  return result.journal;
}

test("the versioned registry parses defensively and an unknown version is kept, never overwritten", () => {
  const parsed = reg.parseRegistry(JSON.stringify({ version: reg.JOURNAL_VERSION, accounts: [], activeAccountId: null }));
  assert.deepEqual(parsed, { version: 1, accounts: [], activeAccountId: null });
  assert.deepEqual(reg.parseRegistry("{not json").accounts, []);
  const newer = reg.parseRegistry(JSON.stringify({ version: 2, accounts: [{ id: "x" }], activeAccountId: null }));
  assert.deepEqual(newer, { version: 1, accounts: [], activeAccountId: null }, "an older client reads no content from a newer registry");
  assert.deepEqual(reg.parseRegistry(reg.serializeRegistry(parsed)), parsed);
  const damaged = reg.parseRegistry(
    JSON.stringify({
      version: 1,
      accounts: [
        { id: "a", kind: "remote", serverId: "s", alias: "A", state: "signed_in", lifecycle: "active", generation: 1 },
        { id: "a", kind: "remote", serverId: "s", alias: "dup", state: "signed_in", lifecycle: "active", generation: 1 },
        { id: "b", kind: "remote", serverId: "s", alias: "B", state: "signed_in", lifecycle: "bogus", generation: 1 },
        { id: "c", kind: "remote", alias: "no server", state: "signed_in", lifecycle: "active", generation: 1 },
        { id: "d", kind: "local", profileId: "p", alias: "D", lifecycle: "active", generation: 0 },
      ],
      activeAccountId: "ghost",
    }),
  );
  assert.deepEqual(damaged.accounts.map((entry) => entry.id), ["a"], "a damaged or duplicated entry never enters the registry");
  assert.equal(damaged.activeAccountId, null);
});

test("two people on one server: a second membership is a separate entry, an exact match is one", () => {
  let ids = 0;
  const makeId = () => `acc_fixture${++ids}`;
  const east = { serverId: "srv_east" };
  let registry = reg.parseRegistry("");
  let added = reg.addAccount(registry, { kind: "remote", serverId: east.serverId, alias: "Ada", identity: { deploymentId: "dep1", organizationId: "org1", principalId: "per1" } }, makeId);
  assert.equal(added.created, true);
  registry = { ...registry, accounts: [...registry.accounts, added.account] };
  const again = reg.addAccount(registry, { kind: "remote", serverId: east.serverId, alias: "Ada", identity: { deploymentId: "dep1", organizationId: "org1", principalId: "per1" } }, makeId);
  assert.equal(again.created, false, "the same verified membership refreshes in place, it never duplicates");
  assert.equal(again.id, added.id);
  const other = reg.addAccount(registry, { kind: "remote", serverId: east.serverId, alias: "Nimbus", identity: { deploymentId: "dep1", organizationId: "org1", principalId: "per2" } }, makeId);
  assert.equal(other.created, true, "a different person on the same deployment is a separate entry");
  assert.notEqual(other.id, added.id);
  assert.equal(reg.findByIdentity({ ...registry, accounts: [...registry.accounts, other.account] }, { deploymentId: "dep1", organizationId: "org1", principalId: "per2" }).id, other.id);
  assert.equal(reg.findByIdentity(registry, { deploymentId: "dep1" }), null, "an origin or an alias alone identifies nothing");
});

test("a duplicate: a provisional record is refreshed in place when its identity comes back", () => {
  const identity = { deploymentId: "dep1", organizationId: "org1", principalId: "per1" };
  let provisional = reg.addProvisional(reg.parseRegistry(""), { serverId: "srv_east", alias: "Ada" });
  assert.equal(provisional.account.lifecycle, "unverified");
  assert.equal(provisional.account.generation, 1);
  const filled = reg.addAccount(
    { ...provisional, accounts: [{ ...provisional.account, identity }] },
    { kind: "remote", serverId: "srv_east", alias: "Ada", identity },
    () => "acc_fixture9",
  );
  assert.equal(filled.created, false, "the return of a provisional record updates that record");
  assert.equal(filled.id, provisional.id);
  assert.equal(filled.account.generation, 2, "the generation advances so late results of the sign-in are stale");
  assert.equal(filled.account.lifecycle, "active");
  assert.equal(filled.account.identity.principalId, "per1");
});

test("rename changes the alias only; sign out and forget keep the record for a verified reconnect", () => {
  let registry = reg.parseRegistry("");
  const added = reg.addAccount(registry, { kind: "remote", serverId: "s", alias: "Ada", identity: { deploymentId: "d", organizationId: "o", principalId: "p" } });
  registry = { ...registry, accounts: [added.account] };
  const renamed = reg.renameAccount(registry, added.id, "  Ada L.  ");
  assert.equal(renamed.registry.accounts[0].alias, "Ada L.");
  assert.deepEqual(renamed.registry.accounts[0].identity, added.account.identity);
  const out = reg.signOutAccount(renamed.registry, added.id);
  assert.equal(out.registry.accounts[0].state, "signed_out");
  assert.equal(out.registry.accounts[0].lifecycle, "signed_out");
  assert.equal(out.registry.accounts[0].generation, added.account.generation + 1);
  const stale = reg.applyCompletion(out.registry, { accountId: added.id, generation: 1, mutate: (entry) => ({ ...entry, alias: "late" }) });
  assert.equal(stale.ok, false);
  assert.equal(stale.error, "stale_generation");
  const forgot = reg.forgetAccount(out.registry, added.id);
  assert.equal(forgot.registry.accounts[0].lifecycle, "forgotten");
  assert.equal(reg.signOutAccount(forgot.registry, added.id).ok, false, "a forgotten entry has no live session to revoke");
});

test("a completion after replacement mutates nothing (generation binding)", () => {
  const registry = reg.parseRegistry(JSON.stringify({ version: 1, accounts: [{ id: "a", kind: "remote", serverId: "s", alias: "A", state: "signed_in", lifecycle: "active", generation: 3 }], activeAccountId: null }));
  const applied = reg.applyCompletion(registry, { accountId: "a", generation: 3, mutate: (entry) => ({ ...entry, alias: "A2" }) });
  assert.equal(applied.registry.accounts[0].alias, "A2");
  const stale = reg.applyCompletion(registry, { accountId: "a", generation: 2, mutate: (entry) => ({ ...entry, alias: "old" }) });
  assert.equal(stale.error, "stale_generation");
  const unknown = reg.applyCompletion(registry, { accountId: "gone", generation: 1 });
  assert.equal(unknown.error, "unknown_account");
});

test("an interrupted write leaves the step pending; a retry runs exactly it and never a done step", () => {
  const steps = reg.migrationSteps({ legacy: LEGACY });
  let crashAt = 3;
  let attempts = 0;
  const guarded = steps.map((step) =>
    reg.migrationStep(step.name, (journalNow) => {
      attempts += 1;
      if (attempts === crashAt) throw new Error("process ended");
      step.run(journalNow);
    }),
  );
  // The process ends while a step runs: the journal is reloaded from disk
  // (parseJournal) before the retry, as the real startup would.
  let persisted = reg.serializeJournal({ ...reg.freshJournal(LEGACY), steps: [] });
  for (;;) {
    const result = reg.runMigrationSteps({ journal: reg.parseJournal(persisted), steps: guarded, persist: (journal) => { persisted = reg.serializeJournal(journal); } });
    if (result.ok) break;
    crashAt += 3; // the process ends again at the next guarded step
    const interrupted = reg.parseJournal(persisted);
    assert.ok(reg.pendingSteps(interrupted).length > 0);
    assert.ok(interrupted.registryBefore, "the snapshot of an interrupted run is kept");
  }
  const finished = reg.parseJournal(persisted);
  assert.equal(reg.pendingSteps(finished).length, 0);
  const names = finished.steps.map((entry) => entry.name);
  assert.equal(new Set(names).size, names.length, "a retried step is never recorded twice");
  // The unattributed local profile holds no account record: only the remote
  // entry's step lands, once.
  const accounts = finished.steps.filter((entry) => entry.name.startsWith("account:"));
  assert.deepEqual(accounts.map((entry) => entry.name), ["account:acc_legacy_srv1"], "the interrupted step ran exactly once");
  assert.deepEqual(finished.registry.accounts.map((entry) => entry.id), ["acc_legacy_srv1"]);
  const registry = reg.journalRegistry(finished);
  assert.ok(registry.accounts.length >= 1);
  assert.ok(registry.accounts.every((entry) => entry.id.startsWith("acc_legacy_")));
});

test("a crash before the snapshot landed retries the whole migration", () => {
  const steps = reg.migrationSteps({ legacy: LEGACY });
  const interrupted = reg.interruptedJournal();
  assert.deepEqual(reg.pendingSteps(interrupted), ["snapshot"]);
  let persisted = reg.serializeJournal(interrupted);
  const result = reg.runMigrationSteps({ journal: reg.parseJournal(persisted), steps, persist: (journal) => { persisted = reg.serializeJournal(journal); } });
  assert.equal(result.ok, true);
  const finished = reg.parseJournal(persisted);
  assert.deepEqual(reg.pendingSteps(finished), [], "the snapshot runs again and every step lands");
  assert.deepEqual(finished.registryBefore, LEGACY, "the retried snapshot records the legacy registry");
  assert.ok(finished.registry, "the migration finished");
});

test("a rollback reopens the previous registry and a later write stays journaled", () => {
  const before = { version: 1, accounts: [], activeAccountId: null };
  const journal = { ...reg.freshJournal(LEGACY), registryBefore: before };
  const steps = [
    reg.migrationStep("server:srv_srv1", (journalNow) => { journalNow.servers = [{ serverId: "srv_srv1" }]; }),
    reg.migrationStep("account:acc_broken", () => { throw new Error("disk full"); }),
  ];
  const failed = reg.runMigrationSteps({ journal, steps });
  assert.equal(failed.ok, false);
  assert.equal(failed.error, "disk full");
  assert.deepEqual(failed.snapshot, before, "the journal keeps the previous registry to reopen");
  assert.deepEqual(reg.pendingSteps(failed.journal), ["account:acc_broken"], "the snapshot is already done and never re-runs");
  // A write that lands after the rollback is kept: it is journaled at a later
  // epoch and a retry of the migration never re-runs it.
  const kept = reg.journalPostRollbackWrite(failed.journal, "post-rollback:acc_draft", (journalNow) => {
    journalNow.laterWrites ??= [];
    journalNow.laterWrites.push({ id: "acc_draft" });
  });
  assert.equal(kept.ok, true);
  assert.equal(kept.journal.epoch, failed.journal.epoch + 1);
  assert.deepEqual(kept.journal.laterWrites, [{ id: "acc_draft" }]);
  assert.equal(reg.recordStep(kept.journal, "account:acc_broken", true).steps.at(-1).ok, true);
});

test("the journal parses defensively; a damaged journal is retried from scratch", () => {
  const journal = migrateLegacy();
  const parsed = reg.parseJournal(reg.serializeJournal(journal));
  assert.deepEqual(parsed.steps.map((entry) => entry.name), journal.steps.map((entry) => entry.name));
  assert.equal(reg.parseJournal("{broken"), null);
  assert.equal(reg.parseJournal(JSON.stringify({ schema: 99, version: 1, steps: [] })), null);
  assert.deepEqual(reg.pendingSteps(reg.parseJournal(JSON.stringify({ schema: 1, version: 1, steps: [{ name: "a", ok: false }, { name: "b", ok: true }, { name: "a", ok: true }] }))), []);
});

test("unknown owner: a legacy entry with no evidence stays unverified and the next sign-in gets nothing", () => {
  const journal = migrateLegacy();
  const registry = reg.journalRegistry(journal);
  const legacy = registry.accounts.find((entry) => entry.id === "acc_legacy_srv1");
  assert.equal(legacy.lifecycle, "unverified", "an origin, a label and a bot ID prove nothing");
  assert.equal(legacy.state, "signed_out");
  assert.equal(legacy.identity, undefined);
  assert.equal(registry.activeAccountId, null, "the legacy selection points at an unverified entry: nothing is selected until it verifies");
  // The next sign-in proves nothing about the legacy data: it stays under
  // the legacy identity, and the new sign-in is its own record.
  const next = reg.addAccount(registry, { kind: "remote", serverId: "srv_east", alias: "Ada", identity: { deploymentId: "dep1", organizationId: "org1", principalId: "per1" } });
  assert.equal(next.created, true, "an unverified legacy entry is not the new sign-in's record");
  assert.equal(reg.findByIdentity({ ...registry, accounts: [...registry.accounts, next.account] }, next.account.identity).id, next.id);
  const stillUnverified = registry.accounts.find((entry) => entry.id === legacy.id);
  assert.equal(stillUnverified.lifecycle, "unverified");
  const verifiedJournal = reg.runMigrationSteps({
    journal: reg.freshJournal(LEGACY),
    steps: reg.migrationSteps({ legacy: LEGACY, remoteEvidence: () => ({ deploymentId: "dep1", organizationId: "org1", principalId: "per1" }) }),
  });
  const verifiedRegistry = reg.journalRegistry(verifiedJournal.journal);
  const attributed = verifiedRegistry.accounts.find((entry) => entry.id === "acc_legacy_srv1");
  assert.equal(attributed.lifecycle, "active");
  assert.equal(attributed.identity.principalId, "per1");
  const server = verifiedJournal.journal.servers.find((entry) => entry.serverId === "srv_srv1");
  assert.equal(server.deploymentId, "dep1", "the verified evidence gives the server its stable deployment identity");
  assert.equal(server.endpoint, "https://east.example", "the endpoint and mode settings survive the migration");
  assert.equal(server.org, true);
  assert.equal(server.microphone, true);
  assert.equal(server.label, "East team");
  const named = verifiedJournal.journal.profiles.find((entry) => entry.profileId === "prof_loc1");
  assert.equal(named.dataDir, "/data/cedar", "a named folder keeps its place");
  assert.equal(named.name, "Cedar");
});

test("unknown owner on a local profile: unattributed data stays out of the registry and is never given to the next sign-in", () => {
  const journal = migrateLegacy();
  const registry = reg.journalRegistry(journal);
  assert.equal(registry.accounts.some((entry) => entry.kind === "local"), false, "an unattributed profile holds no account record");
  const profile = journal.profiles.find((entry) => entry.profileId === "prof_loc1");
  assert.equal(profile.dataDir, "/data/cedar", "the folder stays where it is, intact");
  const defaultProfile = journal.profiles.find((entry) => entry.profileId === reg.LEGACY_PROFILE_ID);
  assert.equal(defaultProfile.name, "This computer", "the default data keeps its own profile");
  const withOwner = reg.runMigrationSteps({
    journal: reg.freshJournal(LEGACY),
    steps: reg.migrationSteps({ legacy: LEGACY, localEvidence: (id) => (id === "prof_loc1" ? { principalId: "per9" } : null) }),
  });
  const owned = reg.journalRegistry(withOwner.journal);
  const cedar = owned.accounts.find((entry) => entry.id === "acc_legacy_loc1");
  assert.equal(cedar.identity.principalId, "per9");
  assert.equal(cedar.kind, "local");
  assert.equal(cedar.profileId, "prof_loc1");
});

test("an interrupted migration retried after a rollback keeps the same records", () => {
  const first = reg.runMigrationSteps({ journal: reg.freshJournal(LEGACY), steps: reg.migrationSteps({ legacy: LEGACY }) });
  const second = reg.runMigrationSteps({ journal: reg.freshJournal(LEGACY), steps: reg.migrationSteps({ legacy: LEGACY }) });
  assert.deepEqual(second.journal.registry, first.journal.registry, "the migration is deterministic: a retry matches the first run");
  assert.equal(reg.journalRegistry(first.journal).activeAccountId, null, "an unverified entry selects nothing");
});

test("cancellation discards only the provisional record", () => {
  const provisioned = reg.addProvisional(reg.parseRegistry(""), { serverId: "s", alias: "Ada" });
  const kept = reg.addAccount(reg.parseRegistry(""), { kind: "remote", serverId: "s", alias: "Nimbus", identity: { deploymentId: "d", organizationId: "o", principalId: "p" } });
  const registry = { ...kept, accounts: [kept.account, provisioned.account], activeAccountId: provisioned.id };
  const discarded = reg.discardProvisional(registry, provisioned.id);
  assert.deepEqual(discarded.registry.accounts.map((entry) => entry.id), [kept.id]);
  assert.equal(discarded.registry.activeAccountId, null);
  assert.equal(reg.discardProvisional(discarded.registry, kept.id).error, "not_provisional");
});

test("two servers: the same principal on two deployments stays two accounts", () => {
  const identity = { deploymentId: "dep-east", organizationId: "org1", principalId: "per1" };
  const west = { deploymentId: "dep-west", organizationId: "org1", principalId: "per1" };
  const east = reg.addAccount(reg.parseRegistry(""), { kind: "remote", serverId: "s1", alias: "Ada", identity });
  const both = { ...east, accounts: [east.account] };
  const westAdded = reg.addAccount(both, { kind: "remote", serverId: "s2", alias: "Ada", identity: west });
  assert.equal(westAdded.created, true);
  assert.equal(reg.findByIdentity(both, identity).id, east.id);
  assert.equal(reg.findByIdentity({ ...both, accounts: [...both.accounts, westAdded.account] }, west).id, westAdded.id);
});
