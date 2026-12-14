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
  assert.equal(parsed.readOnly, undefined, "a file this client knows is writable");
  assert.deepEqual(reg.parseRegistry("{not json").accounts, []);
  const newer = reg.parseRegistry(JSON.stringify({ version: 2, accounts: [{ id: "x", kind: "remote", serverId: "s", alias: "X", lifecycle: "active", generation: 1 }], activeAccountId: null }));
  assert.deepEqual(newer.accounts, [], "an older client reads no content from a newer registry");
  assert.equal(newer.readOnly, true, "a newer file tells the caller not to write");
  assert.equal(newer.reason, "newer_version");
  // A newer file is never overwritten by an older app, even once an account
  // was added to what it read: the write is refused.
  const addedToNewer = reg.addAccount(newer, { kind: "remote", serverId: "srv", alias: "Ada", identity: { deploymentId: "d", organizationId: "o", principalId: "p" } }, () => "acc_new");
  assert.equal(addedToNewer.ok, true);
  const written = reg.serializeRegistry({ ...newer, accounts: [...newer.accounts, addedToNewer.account] });
  assert.equal(written, null, "serializeRegistry refuses a read-only registry instead of writing version 1 over a newer file");
  // A damaged file is told apart from an empty one: set aside, not replaced.
  const damagedFile = reg.parseRegistry("{not json");
  assert.equal(damagedFile.readOnly, true, "a damaged file is set aside, not silently replaced");
  assert.equal(damagedFile.reason, "damaged");
  assert.equal(reg.serializeRegistry(damagedFile), null);
  const emptyFile = reg.parseRegistry("");
  assert.equal(emptyFile.readOnly, undefined, "a missing file is empty, not damaged: the caller writes it");
  assert.ok(reg.serializeRegistry(emptyFile));
  // The valid control needs a verified identity to distinguish it from damaged active records.
  const damaged = reg.parseRegistry(
    JSON.stringify({
      version: 1,
      accounts: [
        { id: "a", kind: "remote", serverId: "s", alias: "A", identity: membership("a"), state: "signed_in", lifecycle: "active", generation: 1 },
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

test("reconnect: only the verified owner of that entry resumes; selection picks a live record", () => {
  const identity = { deploymentId: "dep1", organizationId: "org1", principalId: "per1" };
  let registry = reg.parseRegistry("");
  const added = reg.addAccount(registry, { kind: "remote", serverId: "srv_east", alias: "Ada", identity }, () => "acc_a");
  registry = { ...registry, accounts: [added.account] };
  const out = reg.signOutAccount(registry, added.id);
  assert.equal(out.registry.accounts[0].state, "signed_out");
  // A bare ok flag is no identity: it resumes nothing.
  const bare = reg.reconnectAccount(out.registry, added.id, { ok: true });
  assert.equal(bare.ok, false, "a reconnect without the verified identity is refused");
  assert.equal(bare.error, "identity");
  const nothing = reg.reconnectAccount(out.registry, added.id);
  assert.equal(nothing.ok, false);
  // Another person: refused, the entry is left as it is.
  const stranger = reg.reconnectAccount(out.registry, added.id, { ok: true, identity: { deploymentId: "dep1", organizationId: "org1", principalId: "per2" } });
  assert.equal(stranger.error, "identity_changed");
  assert.equal(stranger.registry, undefined, "a refused reconnect changes nothing");
  assert.equal(out.registry.accounts[0].state, "signed_out");
  // The same owner, verified: the entry is active again, signed in, and the
  // generation advanced so a late result of the sign-out is stale.
  // Only a completion started at the current generation may resume it.
  assert.equal(reg.reconnectAccount(out.registry, added.id, { ok: true, identity, generation: 1 }).error, "stale_generation");
  const same = reg.reconnectAccount(out.registry, added.id, { ok: true, identity, generation: out.registry.accounts[0].generation });
  assert.equal(same.ok, true, same.error);
  assert.equal(same.registry.accounts[0].lifecycle, "active");
  assert.equal(same.registry.accounts[0].state, "signed_in");
  assert.equal(same.registry.accounts[0].generation, out.registry.accounts[0].generation + 1);
  assert.equal(reg.applyCompletion(same.registry, { accountId: added.id, generation: out.registry.accounts[0].generation, mutate: (entry) => ({ ...entry, alias: "late" }) }).error, "stale_generation");
  // An entry with no identity at all (a hand-edited record) cannot verify.
  const faceless = reg.addProvisional(reg.parseRegistry(""), { windowId: "main", serverId: "srv_east", alias: "Ada" });
  const withFaceless = { ...faceless, accounts: [faceless.account], activeAccountId: faceless.id };
  const refused = reg.reconnectAccount(withFaceless, faceless.id, { ok: true, identity });
  assert.equal(refused.error, "identity_changed", "an entry with no identity of its own resumes for no one");
  assert.equal(refused.registry, undefined);
  // Selection: a live record is selected; an unknown ID selects nothing.
  const selected = reg.selectAccount(registry, added.id);
  assert.equal(selected.registry.activeAccountId, added.id);
  assert.equal(reg.selectAccount(registry, "ghost").error, "unknown_account");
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

test("a duplicate: a sign-in return refreshes the record that started it, and never another one", () => {
  const identity = { deploymentId: "dep1", organizationId: "org1", principalId: "per1" };
  let registry = reg.parseRegistry("");
  const first = reg.addProvisional(registry, { windowId: "main", serverId: "srv_east", alias: "Ada" }, () => "acc_a");
  assert.equal(first.account.lifecycle, "unverified");
  assert.equal(first.account.generation, 1);
  // Two Adds in progress on one server. The return carries the record it
  // started at (its ID and its generation), not "the first one on that
  // server": it lands on acc_a even though acc_b is listed first.
  const second = reg.addProvisional({ ...registry, accounts: [first.account] }, { windowId: "main", serverId: "srv_east", alias: "Ada" }, () => "acc_b");
  registry = { ...registry, accounts: [second.account, first.account] };
  const filled = reg.addAccount(
    { ...registry, accounts: [{ ...second.account, identity }, first.account] },
    { kind: "remote", serverId: "srv_east", alias: "Ada", identity, provisional: { windowId: "main", id: first.id, generation: 1 } },
    () => "acc_fixture9",
  );
  assert.equal(filled.id, first.id, "the return updates the record it started at, not another one on the same server");
  assert.equal(filled.account.generation, 2, "the generation advances so late results of the sign-in are stale");
  assert.equal(filled.account.lifecycle, "active");
  assert.equal(filled.account.identity.principalId, "per1");
  const withBoth = { ...registry, accounts: [{ ...second.account }, { ...filled.account }] };
  assert.equal(reg.findAccount(withBoth, second.id).lifecycle, "unverified", "the other Add in progress is left as it is");
  assert.equal(reg.findAccount(withBoth, second.id).identity, undefined);
  // A return for a record that is no longer an Add in progress is refused;
  // one that carries the wrong generation of that record never touches it.
  const settled = reg.addAccount(withBoth, { kind: "remote", serverId: "srv_east", alias: "Ada", identity, provisional: { windowId: "main", id: first.id, generation: 1 } });
  assert.equal(settled.error, "not_provisional");
  // The other Add in progress still waits: a return bound to it with the
  // wrong generation never touches it.
  const wrongGeneration = reg.addAccount(withBoth, { kind: "remote", serverId: "srv_east", alias: "Ada", identity, provisional: { windowId: "main", id: second.id, generation: 3 } });
  assert.equal(wrongGeneration.error, "stale_generation");
  assert.equal(wrongGeneration.registry, undefined, "a refused return changes nothing");
  // Server affinity cannot prove which window initiated the return.
  const unbound = reg.addAccount(withBoth, { kind: "remote", serverId: "srv_east", alias: "Ada", identity: { deploymentId: "dep1", organizationId: "org1", principalId: "per2" } });
  assert.notEqual(unbound.id, second.id, "an unbound Add leaves even a single provisional record alone");
  // The server condition still matters: an Add in progress on ANOTHER server
  // is not this return's record.
  const west = reg.addProvisional(withBoth, { windowId: "main", serverId: "srv_west", alias: "Cedar" }, () => "acc_west");
  const twoServers = { ...withBoth, accounts: [...withBoth.accounts, west.account] };
  const elsewhere = reg.addAccount(twoServers, { kind: "remote", serverId: "srv_west", alias: "Cedar", identity: { deploymentId: "dep2", organizationId: "org1", principalId: "per3" } });
  assert.notEqual(elsewhere.id, "acc_west", "an unbound return cannot take a pending Add on either server");
  assert.equal(reg.findAccount(twoServers, second.id).lifecycle, "unverified", "the Add in progress on the other server is untouched");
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

test("forgetting a signed-in account ends it: a late completion, selection and a later add all treat it as gone", () => {
  const identity = { deploymentId: "dep1", organizationId: "org1", principalId: "per1" };
  let registry = reg.parseRegistry("");
  const added = reg.addAccount(registry, { kind: "remote", serverId: "srv_east", alias: "Ada", identity }, () => "acc_a");
  registry = { ...registry, accounts: [added.account], activeAccountId: added.id };
  // Forgetting an account that is signed in: the session ends with it.
  const forgotten = reg.forgetAccount(registry, added.id);
  assert.equal(forgotten.ok, true);
  const gone = forgotten.registry.accounts[0];
  assert.equal(gone.lifecycle, "forgotten");
  assert.equal(gone.state, "signed_out", "forgetting a signed-in account ends its session");
  assert.equal(gone.generation, added.account.generation + 1, "the generation advances");
  assert.equal(forgotten.registry.activeAccountId, null, "the selection leaves with it");
  // A completion started before the forget lands on nothing: the record is
  // absent from the live registry, so it mutates nothing.
  const late = reg.applyCompletion(forgotten.registry, { accountId: added.id, generation: added.generation, mutate: (entry) => ({ ...entry, alias: "late" }) });
  assert.equal(late.ok, false);
  assert.equal(late.error, "unknown_account", "a forgotten record is absent: a late completion has nothing to change");
  assert.equal(forgotten.registry.accounts[0].alias, "Ada", "the alias the late completion would have written never lands");
  // Selection and rename skip it: it is absent from the live registry.
  assert.equal(reg.selectAccount(forgotten.registry, added.id).error, "unknown_account");
  assert.equal(reg.renameAccount(forgotten.registry, added.id, "other").error, "alias");
  // The same membership can be added again: a forgotten record never answers.
  const again = reg.addAccount(forgotten.registry, { kind: "remote", serverId: "srv_east", alias: "Ada", identity }, () => "acc_b");
  assert.equal(again.created, true, "a forgotten entry never holds the membership");
  assert.notEqual(again.id, added.id);
  assert.equal(again.account.lifecycle, "active");
});

test("a completion after replacement mutates nothing (generation binding)", () => {
  const registry = reg.parseRegistry(JSON.stringify({ version: 1, accounts: [{ id: "a", kind: "remote", serverId: "s", alias: "A", identity: membership("a"), state: "signed_in", lifecycle: "active", generation: 3 }], activeAccountId: null }));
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
  // Every local profile has its own account step, including unassigned profiles.
  const accounts = finished.steps.filter((entry) => entry.name.startsWith("account:"));
  assert.deepEqual(accounts.map((entry) => entry.name), ["account:acc_legacy_srv1", "account:acc_legacy_loc1", "account:acc_legacy_local"], "the interrupted step ran exactly once, and every profile holds its local record");
  assert.deepEqual(finished.registry.accounts.map((entry) => entry.id), ["acc_legacy_srv1", "acc_legacy_loc1", "acc_legacy_local"]);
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
  // A write that lands after the rollback is kept: it is journaled on its
  // account, at a later epoch, and a retry of the migration never re-runs
  // it. The journal is written at every step (persist).
  const saved = reg.serializeJournal(failed.journal);
  let persisted = saved;
  const kept = reg.journalPostRollbackWrite({
    journal: reg.parseJournal(saved),
    accountId: "acc_a",
    writeId: "write_1",
    persist: (journal) => { persisted = reg.serializeJournal(journal); },
  });
  assert.equal(kept.ok, true, kept.error);
  assert.equal(kept.journal.epoch, failed.journal.epoch + 1);
  // The journal is reloaded from disk, as the next startup would.
  const reloaded = reg.parseJournal(persisted);
  assert.deepEqual(
    reloaded.laterWrites,
    [{ accountId: "acc_a", epoch: kept.journal.epoch, writeId: "write_1" }],
    "the write survives a reload with its account, its epoch and its ID",
  );
  assert.equal(
    reg.journalLaterWrites(reloaded, "acc_a").length,
    1,
    "the writes of an account are read back per account",
  );
  // A second write of the SAME name is a different write, not a skipped one:
  // both stay, keyed by the write's ID.
  const second = reg.journalPostRollbackWrite({ journal: reloaded, accountId: "acc_a", writeId: "write_2", name: "post-rollback" });
  assert.equal(second.ok, true);
  assert.deepEqual(
    reg.journalLaterWrites(reg.parseJournal(reg.serializeJournal(second.journal)), "acc_a").map((entry) => entry.writeId),
    ["write_1", "write_2"],
  );
  // An account with no later write reads as none.
  assert.deepEqual(reg.journalLaterWrites(reg.parseJournal(reg.serializeJournal(second.journal)), "acc_b"), []);
  assert.equal(reg.recordStep(kept.journal, "account:acc_broken", true).steps.at(-1).ok, true);
});

test("the journal parser sets a damaged journal aside", () => {
  const journal = migrateLegacy();
  const parsed = reg.parseJournal(reg.serializeJournal(journal));
  assert.deepEqual(parsed.steps.map((entry) => entry.name), journal.steps.map((entry) => entry.name));
  assert.equal(reg.parseJournal("{broken"), null);
  assert.equal(reg.parseJournal(JSON.stringify({ schema: 99, version: 1, steps: [] })), null, "a journal of another schema reads as nothing");
  // A newer journal is told apart from a damaged one, and both are refused
  // by the runner instead of being retried over it.
  const newerJournal = reg.readJournal(JSON.stringify({ schema: 1, version: 2, steps: [] }));
  assert.equal(newerJournal.readOnly, true);
  assert.equal(newerJournal.reason, "newer_version");
  const damagedJournal = reg.readJournal("{broken");
  assert.equal(damagedJournal.readOnly, true);
  assert.equal(damagedJournal.reason, "damaged");
  const overNewer = reg.runMigrationSteps({ journal: newerJournal, steps: reg.migrationSteps({ legacy: LEGACY }) });
  assert.equal(overNewer.ok, false);
  assert.equal(overNewer.error, "newer_version");
  assert.equal(overNewer.journal, newerJournal, "the newer journal is handed back untouched");
  const overDamaged = reg.runMigrationSteps({ journal: damagedJournal, steps: reg.migrationSteps({ legacy: LEGACY }) });
  assert.equal(overDamaged.error, "damaged");
  const fresh = reg.runMigrationSteps({ journal: reg.freshJournal(LEGACY), steps: reg.migrationSteps({ legacy: LEGACY }) });
  assert.equal(fresh.ok, true, "a fresh journal is writable");
  assert.deepEqual(reg.pendingSteps(reg.parseJournal(JSON.stringify({ schema: 1, version: 1, steps: [{ name: "a", ok: false }, { name: "b", ok: true }, { name: "a", ok: true }] }))), []);
});

test("unknown owner: a legacy entry with no evidence stays unverified and the next sign-in gets nothing", () => {
  const journal = migrateLegacy();
  const registry = reg.journalRegistry(journal);
  const legacy = registry.accounts.find((entry) => entry.id === "acc_legacy_srv1");
  assert.equal(legacy.lifecycle, "legacy_unverified", "an origin, a label and a bot ID prove nothing; the entry keeps its own legacy state, never a provisional one");
  assert.equal(legacy.state, "signed_out");
  assert.equal(legacy.identity, undefined);
  assert.equal(registry.activeAccountId, null, "the legacy selection points at an unverified entry: nothing is selected until it verifies");
  // The next sign-in proves nothing about the legacy data: it stays under
  // the legacy identity, and the new sign-in is its own record.
  const next = reg.addAccount(registry, { kind: "remote", serverId: "srv_east", alias: "Ada", identity: { deploymentId: "dep1", organizationId: "org1", principalId: "per1" } });
  assert.equal(next.created, true, "an unverified legacy entry is not the new sign-in's record");
  assert.equal(reg.findByIdentity({ ...registry, accounts: [...registry.accounts, next.account] }, next.account.identity).id, next.id);
  const stillUnverified = registry.accounts.find((entry) => entry.id === legacy.id);
  assert.equal(stillUnverified.lifecycle, "legacy_unverified");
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

test("every local profile becomes a local account record; the selection maps to it and survives a reload", () => {
  const personalDir = "/data/personal";
  const journal = reg.runMigrationSteps({
    journal: reg.freshJournal(LEGACY),
    steps: reg.migrationSteps({ legacy: LEGACY, personalDir }),
  });
  assert.equal(journal.ok, true, journal.error);
  const registry = reg.journalRegistry(journal.journal);
  // Personal and the named folder each hold a local account record, with one
  // shape: no identity, no state, the same fields parseRegistry keeps.
  const cedar = registry.accounts.find((entry) => entry.id === "acc_legacy_loc1");
  assert.equal(cedar.kind, "local", "a named folder holds a local account record");
  assert.equal(cedar.profileId, "prof_loc1");
  assert.equal(cedar.alias, "Cedar");
  const personal = registry.accounts.find((entry) => entry.id === `acc_legacy_${reg.LOCAL_ID}`);
  assert.equal(personal.kind, "local", "Personal holds a local account record");
  assert.equal(personal.alias, "This computer");
  assert.equal(personal.profileId, reg.LEGACY_PROFILE_ID);
  for (const entry of registry.accounts.filter((item) => item.kind === "local")) {
    assert.deepEqual(Object.keys(entry).sort(), ["alias", "generation", "id", "kind", "lifecycle", "profileId"], "a local record has one shape");
  }
  // The selection maps "local" and a named folder to their records.
  const selected = reg.selectAccount(registry, "loc1");
  assert.equal(selected.registry.activeAccountId, "acc_legacy_loc1", "selecting a named folder selects its record");
  const selectedPersonal = reg.selectAccount(registry, reg.LOCAL_ID);
  assert.equal(selectedPersonal.registry.activeAccountId, `acc_legacy_${reg.LOCAL_ID}`, "selecting Personal selects its record");
  // Personal's folder comes from the caller and is kept.
  const personalProfile = journal.journal.profiles.find((entry) => entry.profileId === reg.LEGACY_PROFILE_ID);
  assert.equal(personalProfile.dataDir, personalDir, "Personal maps to its current folder");
  const namedProfile = journal.journal.profiles.find((entry) => entry.profileId === "prof_loc1");
  assert.equal(namedProfile.dataDir, "/data/cedar", "a named folder keeps its place");
  // The records survive a reload: the same shape, the selection kept.
  const chosen = reg.selectAccount(reg.selectAccount(registry, "loc1").registry, reg.LOCAL_ID).registry;
  const reloaded = reg.parseRegistry(reg.serializeRegistry(chosen));
  assert.deepEqual(reloaded.accounts.map((entry) => entry.id), registry.accounts.map((entry) => entry.id));
  assert.equal(reloaded.activeAccountId, `acc_legacy_${reg.LOCAL_ID}`);
  assert.equal(reg.findByIdentity(reloaded, { deploymentId: "d", organizationId: "o", principalId: "p" }), null, "a local record holds no remote identity");
  // A local profile is never given to a sign-in: only its own profile's
  // evidence (localEvidence) verifies it, and it stays a local record.
  const withOwner = reg.runMigrationSteps({
    journal: reg.freshJournal(LEGACY),
    steps: reg.migrationSteps({ legacy: LEGACY, personalDir, localEvidence: (id) => (id === "prof_loc1" ? { principalId: "per9" } : null) }),
  });
  const owned = reg.journalRegistry(withOwner.journal);
  const ownedCedar = owned.accounts.find((entry) => entry.id === "acc_legacy_loc1");
  assert.equal(ownedCedar.kind, "local", "evidence never turns a local record into a remote one");
  assert.equal(ownedCedar.profileId, "prof_loc1");
  assert.equal(ownedCedar.identity.principalId, "per9");
  assert.deepEqual(reg.parseRegistry(reg.serializeRegistry(owned)), owned, "reload preserves the verified local principal");
});

test("an interrupted migration retried after a rollback keeps the same records", () => {
  // A first migration that fails on one step and is rolled back: the
  // journal keeps the snapshot and the step is left pending.
  let persisted = reg.serializeJournal(reg.freshJournal(LEGACY));
  const failOnce = [reg.migrationStep("snapshot", (j) => { j.registryBefore = LEGACY; })];
  const failing = reg.runMigrationSteps({
    journal: reg.parseJournal(persisted),
    steps: [
      ...failOnce,
      reg.migrationStep("server:srv_srv1", (j) => { j.servers = []; }),
      reg.migrationStep("account:acc_legacy_srv1", () => { throw new Error("disk full"); }),
    ],
    persist: (j) => { persisted = reg.serializeJournal(j); },
  });
  assert.equal(failing.ok, false);
  assert.deepEqual(failing.snapshot, LEGACY, "the rollback reopens the snapshot");
  // The old file gained a server and a new selection while the migration
  // was interrupted, then the retry runs over the SAME journal.
  const grown = { environments: [...LEGACY.environments, { id: "srv2", kind: "remote", name: "west.example", origin: "https://west.example", label: "West team" }], activeId: "srv1" };
  const retried = reg.runMigrationSteps({
    journal: reg.parseJournal(persisted),
    steps: reg.migrationSteps({ legacy: grown }),
    persist: (j) => { persisted = reg.serializeJournal(j); },
  });
  assert.equal(retried.ok, true, retried.error);
  const finished = reg.parseJournal(persisted);
  // The new entry is in the journal's records AND in the registry the
  // journal finished with, not left out of both.
  assert.ok(finished.accounts.some((entry) => entry.id === "acc_legacy_srv2"), "the server added between the runs gets its record");
  assert.ok(finished.servers.some((entry) => entry.serverId === "srv_srv2"), "and its server record");
  const registry = reg.journalRegistry(finished);
  assert.ok(registry.accounts.some((entry) => entry.id === "acc_legacy_srv2"), "the finished registry holds it");
  assert.equal(registry.activeAccountId, null, "an unverified entry selects nothing, before and after the second run");
  assert.equal(finished.activeAccountId, null, "the selection step keeps the legacy active entry out of the registry until it verifies");
  // Deterministic: the same legacy content retried from scratch gives the
  // same records.
  const first = reg.runMigrationSteps({ journal: reg.freshJournal(LEGACY), steps: reg.migrationSteps({ legacy: LEGACY }) });
  const second = reg.runMigrationSteps({ journal: reg.freshJournal(LEGACY), steps: reg.migrationSteps({ legacy: LEGACY }) });
  assert.deepEqual(second.journal.registry, first.journal.registry, "the migration is deterministic: a retry matches the first run");
  assert.equal(reg.journalRegistry(first.journal).activeAccountId, null, "an unverified entry selects nothing");
});

test("one membership saved under two endpoints becomes one account, not two", () => {
  const both = {
    environments: [
      { id: "srv1", kind: "remote", name: "east.example", origin: "https://east.example", label: "East team" },
      { id: "srv2", kind: "remote", name: "mirror.example", origin: "https://mirror.example", label: "Mirror" },
    ],
    activeId: "srv1",
  };
  // The evidence answers for one legacy entry: its ID. Both endpoints
  // answer for the same verified membership.
  const membership = { deploymentId: "dep1", organizationId: "org1", principalId: "per1" };
  const evidence = { srv1: membership, srv2: membership };
  const journal = reg.runMigrationSteps({
    journal: reg.freshJournal(both),
    steps: reg.migrationSteps({ legacy: both, remoteEvidence: (legacyId) => evidence[legacyId] ?? null }),
  });
  const registry = reg.journalRegistry(journal.journal);
  const withPer1 = registry.accounts.filter((entry) => entry.identity?.principalId === "per1");
  assert.equal(withPer1.length, 1, "two saved endpoints whose evidence is the same membership are one account");
  assert.equal(withPer1[0].id, "acc_legacy_srv1", "the first endpoint keeps the record");
  // Both endpoints stay in the journal: the second is the same server, not
  // a second account.
  assert.equal(journal.journal.servers.length, 2, "both endpoints keep their server record");
  assert.equal(reg.findByIdentity(registry, { deploymentId: "dep1", organizationId: "org1", principalId: "per1" }).id, "acc_legacy_srv1");
});

test("unknown owner on the same server: the next sign-in gets nothing of the legacy entry", () => {
  const registry = reg.journalRegistry(migrateLegacy());
  const legacy = registry.accounts.find((entry) => entry.id === "acc_legacy_srv1");
  assert.equal(legacy.lifecycle, "legacy_unverified");
  // The next sign-in happens on the SAME server the legacy entry sits on. It
  // proves nothing about that entry: a new record, the legacy entry untouched.
  const stranger = { deploymentId: "dep1", organizationId: "org1", principalId: "stranger" };
  const next = reg.addAccount(registry, { kind: "remote", serverId: "srv_srv1", alias: "Ada", identity: stranger });
  assert.equal(next.created, true, "a legacy entry with no owner is never the next sign-in's record");
  assert.notEqual(next.id, "acc_legacy_srv1");
  assert.equal(next.account.identity.principalId, "stranger");
  const after = { ...registry, accounts: [...registry.accounts, next.account] };
  const kept = reg.findAccount(after, "acc_legacy_srv1");
  assert.equal(kept.lifecycle, "legacy_unverified", "the legacy entry keeps its state");
  assert.equal(kept.identity, undefined, "the stranger's identity never lands in it");
  assert.equal(kept.alias, "East team", "and it keeps its name");
  assert.equal(kept.serverId, "srv_srv1");
  // A second person signing in later is the same: a new record, the legacy
  // entry still untouched.
  const later = reg.addAccount(after, { kind: "remote", serverId: "srv_srv1", alias: "Nimbus", identity: { deploymentId: "dep1", organizationId: "org1", principalId: "per2" } });
  assert.equal(later.created, true);
  assert.equal(reg.findAccount({ ...after, accounts: [...after.accounts, later.account] }, "acc_legacy_srv1").identity, undefined);
  // The record a finished sign-in left behind is not provisional either:
  // only an Add in progress is.
  const cancelled = reg.discardProvisional(after, next.id);
  assert.equal(cancelled.ok, false, "a record whose sign-in finished is not provisional");
  assert.equal(cancelled.error, "not_provisional");
  // Cancelling a sign-in that was never finished discards its record, never
  // the legacy one.
  const opening = reg.addProvisional(after, { windowId: "main", serverId: "srv_srv1", alias: "Ada" });
  const withOpening = { ...after, accounts: [...after.accounts, opening.account] };
  const cancelledOpening = reg.discardProvisional(withOpening, opening.id);
  assert.equal(cancelledOpening.ok, true, cancelledOpening.error);
  assert.deepEqual(cancelledOpening.registry.accounts.map((entry) => entry.id), ["acc_legacy_srv1", "acc_legacy_loc1", "acc_legacy_local", next.id]);
  // Only evidence from its OWN session verifies a legacy entry: the
  // sign-in return of that session, matched to the entry, never a new one.
  // A bare triple cannot establish which saved session supplied it.
  const verified = reg.verifyLegacyAccount(registry, { accountId: legacy.id, resolveSession: (legacyId) => {
    assert.equal(legacyId, "srv1");
    return { legacyId, identity: { deploymentId: "dep1", organizationId: "org1", principalId: "per1" } };
  } });
  assert.equal(verified.ok, true, verified.error);
  assert.equal(verified.registry.accounts[0].lifecycle, "active");
  assert.equal(verified.registry.accounts[0].identity.principalId, "per1");
  const wrongAccount = reg.verifyLegacyAccount(registry, { accountId: "other", identity: { deploymentId: "dep1", organizationId: "org1", principalId: "per1" } });
  assert.equal(wrongAccount.error, "not_legacy");
  // A record that already holds an identity, an Add in progress or a
  // forgotten one is not a legacy entry: its own session verifies nothing.
  const withIdentity = reg.addAccount(registry, { kind: "remote", serverId: "srv_west", alias: "Nimbus", identity: { deploymentId: "dep2", organizationId: "org1", principalId: "per2" } });
  const mixed = { ...registry, accounts: [...registry.accounts, withIdentity.account] };
  assert.equal(reg.verifyLegacyAccount(mixed, { accountId: withIdentity.id, identity: { deploymentId: "dep9", organizationId: "org1", principalId: "per9" } }).error, "not_legacy", "a verified record is never re-verified as a legacy one");
  assert.equal(reg.verifyLegacyAccount(registry, { accountId: next.id, identity: { deploymentId: "dep1", organizationId: "org1", principalId: "per1" } }).error, "not_legacy", "a record of the new sign-in is not a legacy entry");
  const ended = reg.forgetAccount(registry, "acc_legacy_srv1");
  assert.equal(ended.registry.accounts[0].lifecycle, "forgotten");
  assert.equal(reg.verifyLegacyAccount(ended.registry, { accountId: "acc_legacy_srv1", identity: { deploymentId: "dep1", organizationId: "org1", principalId: "per1" } }).error, "not_legacy", "a forgotten legacy entry is absent");
});

test("the persisted bytes show pending before the step runs and after it throws", () => {
  const read = [];
  const endsInside = () => {
    // Read only bytes saved by persist. The in-memory step argument would mask a missing save.
    read.push(reg.parseJournal(persisted));
    throw new Error("process ended");
  };
  let persisted = reg.serializeJournal(reg.freshJournal(LEGACY));
  const result = reg.runMigrationSteps({
    journal: reg.parseJournal(persisted),
    steps: [reg.migrationStep("account:acc_legacy_srv1", endsInside)],
    persist: (journal) => { persisted = reg.serializeJournal(journal); },
  });
  assert.equal(result.ok, false);
  const onDisk = reg.parseJournal(persisted);
  assert.deepEqual(
    reg.pendingSteps(onDisk),
    ["account:acc_legacy_srv1"],
    "the persisted step stays pending when execution stops",
  );
  // The journal the step read already held its pending write.
  const readByStep = read.at(-1);
  assert.equal(readByStep.steps.at(-1).name, "account:acc_legacy_srv1");
  assert.equal(readByStep.steps.at(-1).ok, false);
  // A run that records the step done BEFORE it runs (no pending write)
  // leaves nothing pending when the process ends inside it: the retry
  // would skip the step and the write would be lost.
  const recordedFirst = reg.runMigrationSteps({
    journal: reg.freshJournal(LEGACY),
    steps: [reg.migrationStep("account:acc_legacy_srv1", endsInside)],
    persist: (journal) => { persisted = reg.serializeJournal(journal); },
  });
  const wrongOrder = { ...recordedFirst.journal, steps: recordedFirst.journal.steps.map((entry) => ({ ...entry, ok: true })) };
  assert.deepEqual(reg.pendingSteps(wrongOrder), [], "a step marked done before it ran hides its write from the retry");
  // The retry runs exactly the pending step.
  const retried = reg.runMigrationSteps({
    journal: reg.parseJournal(persisted),
    steps: [reg.migrationStep("account:acc_legacy_srv1", (journalNow) => { journalNow.accounts ??= []; journalNow.accounts.push({ id: "acc_legacy_srv1" }); })],
    persist: (journal) => { persisted = reg.serializeJournal(journal); },
  });
  assert.equal(retried.ok, true);
  assert.deepEqual(reg.pendingSteps(reg.parseJournal(persisted)), []);
});

test("a legacy server's alias is the name shown today, and a step's error is a code", () => {
  const entry = { id: "srv9", kind: "remote", name: "host.example", origin: "https://host.example", orgName: "Acme Inc" };
  const account = reg.legacyRemoteAccount(entry, { serverId: "srv_srv9" }, null);
  assert.equal(account.alias, "Acme Inc", "the organization name the server announced, the name shown today");
  const labelled = reg.legacyRemoteAccount({ ...entry, label: "Bureau" }, { serverId: "srv_srv9" }, null);
  assert.equal(labelled.alias, "Bureau", "the person's label comes first");
  const bare = reg.legacyRemoteAccount({ ...entry, orgName: undefined }, { serverId: "srv_srv9" }, null);
  assert.equal(bare.alias, "host.example", "then the host");
  const long = "x".repeat(80);
  const trimmed = reg.legacyRemoteAccount({ ...entry, label: `  ${long}  ` }, { serverId: "srv_srv9" }, null);
  assert.equal(trimmed.alias.length, 60, "the alias goes through the same length rule as every name");
  assert.equal(trimmed.alias, long.slice(0, 60).trim());
  // The name helper is the saved-environments module's, not a second copy.
  const env = require("./environments.cjs");
  assert.equal(reg.MAX_ALIAS, env.MAX_NAME);
  // A step's error is stored as a code, never the message a path may ride in.
  const journal = reg.recordStep(reg.freshJournal(LEGACY), "account:x", false, new Error("cannot write /data/some/where/file"));
  assert.equal(journal.steps.at(-1).error, "threw", "the message never reaches the journal");
  const coded = reg.recordStep(reg.freshJournal(LEGACY), "account:y", false, "disk_full");
  assert.equal(coded.steps.at(-1).error, "disk_full");
  const interrupted = reg.recordStep(reg.freshJournal(LEGACY), "account:z", false);
  assert.equal(interrupted.steps.at(-1).error, "interrupted");
  // A failed run reports its code too, and the journal keeps codes.
  const failed = reg.runMigrationSteps({
    journal: reg.freshJournal(LEGACY),
    steps: [reg.migrationStep("account:bad", () => { throw new Error("cannot write /data/some/where/file"); })],
  });
  assert.equal(failed.ok, false);
  assert.equal(failed.journal.steps.at(-1).error, "threw");
  assert.ok(!JSON.stringify(failed.journal).includes("/data/some/where"), "no folder path in the journal");
  // One export per function: runMigrationSteps once, not under two names.
  assert.equal(reg.migrate, undefined, "the second name for the same function is gone");
  assert.equal(typeof reg.runMigrationSteps, "function");
});

test("a hand-edited long legacy ID survives the reload, and a legacy ID that collides does not lose Personal", () => {
  const longId = "l".repeat(64);
  const collidingId = "default";
  const legacy = {
    environments: [
      { id: longId, kind: "remote", name: "long.example", origin: "https://long.example" },
      { id: "srv1", kind: "remote", name: "east.example", origin: "https://east.example", label: "East team" },
      { id: collidingId, kind: "local", name: "Collide", dataDir: "/data/collide" },
    ],
    activeId: "srv1",
  };
  const journal = reg.runMigrationSteps({ journal: reg.freshJournal(legacy), steps: reg.migrationSteps({ legacy, personalDir: "/data/personal" }) });
  assert.equal(journal.ok, true, journal.error);
  const registry = reg.journalRegistry(journal.journal);
  // The long legacy ID stays under the 64 limit: the record survives a read.
  const longRecord = registry.accounts.find((entry) => entry.alias === "long.example");
  assert.ok(longRecord, "a long legacy ID gets its own record");
  assert.ok(longRecord.id.length <= 64, "its ID stays under the limit");
  assert.ok(longRecord.serverId.length <= 64, "and so does its server ID");
  // A legacy entry whose ID is "default" collides with nothing: its own
  // profile ID and its own record, and Personal keeps its own.
  const collide = registry.accounts.find((entry) => entry.id === `acc_legacy_${collidingId}`);
  assert.ok(collide, "a colliding legacy ID keeps its own profile and record");
  // Looking up prof_default twice only exercised Personal.
  assert.equal(collide.kind, "local");
  assert.notEqual(collide.profileId, reg.LEGACY_PROFILE_ID);
  const personal = registry.accounts.find((entry) => entry.profileId === reg.LEGACY_PROFILE_ID);
  assert.ok(personal, "Personal keeps its own profile");
  assert.equal(personal.alias, "This computer");
  // Every record survives a reload: none is dropped for being too long.
  const reloaded = reg.parseRegistry(reg.serializeRegistry(registry));
  assert.deepEqual(reloaded.accounts.map((entry) => entry.id), registry.accounts.map((entry) => entry.id));
  assert.equal(reloaded.accounts.length, registry.accounts.length, "no record is lost at the next read");
});

test("findByIdentity answers only a live record that holds a verified identity", () => {
  const identity = { deploymentId: "dep1", organizationId: "org1", principalId: "per1" };
  let registry = reg.parseRegistry("");
  const added = reg.addAccount(registry, { kind: "remote", serverId: "s", alias: "Ada", identity }, () => "acc_a");
  registry = { ...registry, accounts: [added.account] };
  assert.equal(reg.findByIdentity(registry, identity).id, "acc_a");
  // A provisional record whose identity is only claimed is not a match.
  const opening = reg.addProvisional(registry, { windowId: "main", serverId: "s", alias: "Ada", identity }, () => "acc_b");
  // Put the claim first so a verified match cannot mask a lookup regression.
  const claimed = { ...registry, accounts: [opening.account, ...registry.accounts] };
  assert.equal(reg.findByIdentity(claimed, identity).id, "acc_a", "the claimed identity of an Add in progress answers nothing");
  // A forgotten record is absent.
  const forgotten = reg.forgetAccount(registry, "acc_a");
  assert.equal(reg.findByIdentity(forgotten.registry, identity), null);
});

test("cancellation discards only the provisional record", () => {
  const provisioned = reg.addProvisional(reg.parseRegistry(""), { windowId: "main", serverId: "s", alias: "Ada" });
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

const membership = (principalId) => ({ deploymentId: "dep", organizationId: "org", principalId });
const endpoints = (ids, activeId) => require("./environments.cjs").parseEnvironments({
  version: 2, activeId, environments: ids.map((id, i) => ({ id, origin: `https://site${i}.example` })),
});

for (const owners of ["AABBCC", "AAA"]) {
  test(`every merged endpoint selects its original owner in ${owners}`, () => {
    const ids = [...owners].map((_, i) => String(i));
    for (const activeId of ids) {
      const journal = migrateLegacy({ legacy: endpoints(ids, activeId), remoteEvidence: (id) => membership(owners[id]) });
      const registry = reg.parseRegistry(reg.serializeRegistry(journal.registry));
      assert.equal(reg.findAccount(registry, registry.activeAccountId).identity.principalId, owners[activeId]);
      assert.equal(registry.accounts.filter((a) => a.kind === "remote").length, new Set(owners).size);
      assert.equal(reg.selectAccount(registry, activeId).registry.activeAccountId, registry.activeAccountId);
    }
  });
}

test("each merged server retains its deployment", () => {
  const journal = migrateLegacy({ legacy: endpoints(["1", "2"], "2"), remoteEvidence: () => membership("A") });
  assert.deepEqual(journal.servers.map((s) => s.deploymentId), ["dep", "dep"]);
});

test("full legacy IDs distinguish owners even after reload and reordering", () => {
  const ids = ["1", "2"].map((suffix) => "x".repeat(63) + suffix);
  const run = () => migrateLegacy({ legacy: endpoints(ids, ids[1]), remoteEvidence: membership });
  const journal = run();
  const registry = reg.parseRegistry(reg.serializeRegistry(journal.registry));
  assert.equal(reg.findAccount(registry, registry.activeAccountId).identity.principalId, ids[1]);
  assert.equal(new Set(journal.servers.map((s) => s.serverId)).size, 2);
  ids.reverse();
  assert.equal(reg.findByIdentity(run().registry, membership(ids[0])).id, registry.activeAccountId);
});

test("Personal, default and default_1 retain three different folders", () => {
  const environments = ["default", "default_1"].map((id) => ({ id, kind: "local", name: id, dataDir: "/data/" + id }));
  const journal = migrateLegacy({ legacy: { environments, activeId: "default_1" } });
  assert.equal(new Set(journal.profiles.map((p) => p.profileId)).size, 3);
  assert.equal(reg.findAccount(journal.registry, journal.activeAccountId).alias, "default_1");
});

test("a new login or a different saved session cannot claim a legacy record", () => {
  const registry = reg.parseRegistry(reg.serializeRegistry(migrateLegacy().registry));
  const accountId = "acc_legacy_srv1";
  const identity = membership("new");
  assert.equal(reg.verifyLegacyAccount(registry, { accountId, identity }).ok, false);
  assert.equal(reg.verifyLegacyAccount(registry, { accountId, resolveSession: () => ({ legacyId: "other", identity }) }).ok, false);
  const added = reg.addAccount(registry, { kind: "remote", serverId: "srv_srv1", alias: "New", identity });
  const after = { ...registry, accounts: [...registry.accounts, added.account] };
  assert.equal(reg.verifyLegacyAccount(after, { accountId, resolveSession: (legacyId) => ({ legacyId, identity }) }).ok, false);
});

const login = { kind: "remote", alias: "East", serverId: "east", identity: membership("A") };
function pendingAdd() {
  const empty = reg.parseRegistry("");
  const provisional = { id: "pending", generation: 1, windowId: "primary" };
  const started = reg.addProvisional(empty, { ...login, windowId: provisional.windowId }, () => provisional.id);
  const registry = reg.parseRegistry(reg.serializeRegistry({ ...empty, accounts: [started.account] }));
  return { registry, provisional };
}

for (const mismatch of ["server", "window"]) {
  test(`a bound return rejects a different ${mismatch} after reload`, () => {
    const { registry, provisional } = pendingAdd();
    const input = { ...login, provisional };
    assert.equal(reg.addAccount(registry, input).id, provisional.id);
    if (mismatch === "server") input.serverId = "west";
    else provisional.windowId = "secondary";
    assert.equal(reg.addAccount(registry, input).ok, false);
  });
}

test("a bound return resolves the verified membership and retires only its pending Add", () => {
  const { registry, provisional } = pendingAdd();
  registry.accounts.push(reg.addAccount(reg.parseRegistry(""), login, () => "verified").account);
  const result = reg.addAccount(registry, { ...login, provisional });
  assert.equal(result.id, "verified");
  assert.deepEqual(result.registry.accounts.map((a) => a.id), ["verified"]);
});

test("unbound Add and reconnect cannot consume claims even with two pending Adds", () => {
  const { registry } = pendingAdd();
  const other = reg.addProvisional(registry, { serverId: "east", windowId: "secondary" });
  registry.accounts.push(other.account);
  assert.equal(reg.addAccount(registry, login).created, true);
  assert.equal(reg.addAccount(registry, { ...login, identity: membership("B") }).created, true);
  assert.equal(reg.reconnectAccount(registry, "pending", { ...login, ok: true, generation: 1 }).ok, false);
});

test("a forgotten local profile can be added again", () => {
  const forgotten = reg.forgetAccount(migrateLegacy().registry, "acc_legacy_local");
  const added = reg.addAccount(forgotten.registry, { kind: "local", profileId: "prof_default", alias: "Personal" });
  assert.equal(added.created, true);
  assert.notEqual(added.id, "acc_legacy_local");
});

test("inconsistent states and forgotten pointers cannot be restored", () => {
  const empty = reg.parseRegistry("");
  const account = reg.addAccount(empty, login).account;
  const parse = (patch) => reg.parseRegistry({ ...empty, accounts: [{ ...account, ...patch }], activeAccountId: account.id });
  for (const patch of [{ lifecycle: "forgotten" }, { state: "signed_out" }, { identity: undefined }, { lifecycle: "unassigned" }]) {
    assert.equal(parse(patch).accounts.length, 0);
    assert.equal(parse(patch).readOnly, true);
  }
  assert.equal(parse({ lifecycle: "forgotten", state: "signed_out" }).activeAccountId, null);
});

test("a read-only journal cannot be serialized over its source", () => {
  for (const raw of ["{", { version: 2 }, { version: 1, schema: 2 }]) {
    assert.equal(reg.serializeJournal(reg.readJournal(raw)), null);
  }
});

test("malformed journal structures cannot become writable empty steps", () => {
  for (const patch of [{ steps: 42 }, { steps: [{}] }, { laterWrites: [{}] }, { accounts: 1 }, { registry: [] }, { epoch: 0 }]) {
    const raw = { ...reg.freshJournal(LEGACY), ...patch };
    assert.equal(reg.readJournal(raw)?.reason, "damaged");
    assert.equal(reg.parseJournal(raw), null);
    assert.equal(reg.serializeJournal(raw), null);
  }
});

test("repeated labels keep distinct writes and retry each account and write ID once", () => {
  let journal = reg.freshJournal(LEGACY);
  const calls = [];
  for (const [accountId, writeId] of [["a", "1"], ["a", "2"], ["b", "1"], ["a", "1"]]) {
    const result = reg.journalPostRollbackWrite({ journal, accountId, writeId, name: "draft", run: () => calls.push(accountId + writeId) });
    journal = reg.parseJournal(reg.serializeJournal(result.journal));
  }
  assert.deepEqual(calls, ["a1", "a2", "b1"]);
  assert.deepEqual(journal.laterWrites.map((w) => [w.accountId, w.writeId, w.epoch]), [["a", "1", 2], ["a", "2", 3], ["b", "1", 4]]);
  assert.equal(journal.epoch, 4);
});

test("the pending bytes carry recovery metadata before the write and reuse its epoch", () => {
  let bytes;
  let interrupted;
  const write = { accountId: "a", writeId: "w", name: "draft" };
  reg.journalPostRollbackWrite({
    journal: reg.freshJournal(LEGACY), ...write,
    persist: (j) => { bytes = reg.serializeJournal(j); },
    run: () => { interrupted = reg.parseJournal(bytes); throw new Error("stop"); },
  });
  assert.deepEqual(interrupted.laterWrites, [{ ...write, epoch: 2 }]);
  assert.equal(reg.pendingSteps(interrupted).length, 1);
  const retried = reg.journalPostRollbackWrite({ journal: interrupted, ...write });
  assert.deepEqual(retried.journal.laterWrites, interrupted.laterWrites);
  assert.deepEqual(reg.pendingSteps(retried.journal), []);
});

for (const phase of ["pending", "failure", "done"]) {
  test(`a persist error at ${phase} returns a snapshot and a retryable journal`, () => {
    let calls = 0;
    let writes = 0;
    const result = reg.runMigrationSteps({
      journal: reg.freshJournal(LEGACY),
      steps: [reg.migrationStep("work", () => {
        calls++;
        if (phase === "failure") throw new Error("stop");
      })],
      persist: () => { if (++writes === (phase === "pending" ? 1 : 2)) throw new Error("disk full"); },
    });
    assert.equal(result.ok, false);
    assert.equal(result.error, "disk full");
    assert.equal(calls, phase === "pending" ? 0 : 1);
    assert.deepEqual(result.snapshot, LEGACY);
    assert.deepEqual(reg.pendingSteps(result.journal), ["work"]);
  });
}

test("completed migration reconciles changed selection, records and later writes together", () => {
  const run = (legacy, journal) => reg.runMigrationSteps({
    journal: reg.parseJournal(reg.serializeJournal(journal)),
    steps: reg.migrationSteps({ legacy, remoteEvidence: membership }),
  }).journal;
  const first = endpoints(["1"], "1");
  const completed = run(first, reg.freshJournal(first));
  const kept = reg.journalPostRollbackWrite({ journal: completed, accountId: "acc_legacy_1", writeId: "draft" }).journal;
  const grown = run(endpoints(["1", "2"], "2"), kept);
  assert.equal(grown.registry.activeAccountId, "acc_legacy_2");
  assert.deepEqual(grown.accounts, grown.registry.accounts);
  const selected = run(endpoints(["1", "2"], "1"), grown);
  assert.equal(selected.registry.activeAccountId, "acc_legacy_1");
  const reduced = run(first, selected);
  assert.deepEqual(reduced.registry, completed.registry);
  assert.deepEqual(reduced.servers, completed.servers);
  assert.deepEqual(reduced.laterWrites, kept.laterWrites);
  assert.deepEqual(run(first, reduced), reduced);
});

test("a local record keeps a full principal and cannot be active without one", () => {
  const principalId = "p".repeat(80);
  const { registry } = migrateLegacy({ localEvidence: () => ({ principalId }) });
  assert.deepEqual(reg.parseRegistry(reg.serializeRegistry(registry)), registry);
  const local = registry.accounts.find((a) => a.kind === "local");
  assert.equal(reg.parseRegistry({ ...registry, accounts: [{ ...local, identity: undefined }] }).readOnly, true);
});

test("a pending Add or unknown legacy owner cannot become the shared selection", () => {
  for (const registry of [pendingAdd().registry, migrateLegacy().registry]) {
    const id = registry.accounts[0].id;
    assert.equal(reg.selectAccount(registry, id).ok, false);
    assert.equal(reg.parseRegistry({ ...registry, activeAccountId: id }).activeAccountId, null);
  }
});
