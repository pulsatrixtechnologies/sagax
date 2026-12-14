// Versioned account records and the migration journal, pure and testable
// (docs/plans/several-accounts.md, "Identity and ownership" and
// "Compatibility and recovery").
//
// A Server record holds a stable deployment identity and verified endpoints;
// several accounts can reference it. An Account record holds an opaque random
// ID, a server or profile reference, a display alias, a lifecycle state and a
// generation; its verified identity is the combination of deployment,
// organization and principal IDs, never an origin, an alias, a bot ID or a
// provider login. A local account record holds a stable profile ID; the
// folder it is bound to lives in the profile record beside it. The protected
// session reference stays in the existing protected store, never here. The
// selected account ID is ONE field of the registry, shared by every window;
// one per window or tab is planned, not built.
//
// Everything a person sees stays behind the existing registry
// (environments.cjs): this module changes no screen and nothing a person
// sees yet.
const crypto = require("node:crypto");

const JOURNAL_SCHEMA = 1;
const JOURNAL_VERSION = 1;
const LEGACY_PROFILE_ID = "prof_default";

/** Lifecycle states of an account record. `unverified` is provisional
 * (created by Add before its return is bound). `legacy_unverified` is a
 * legacy entry with no owner yet: it stays separate from a provisional
 * record, so neither a sign-in return nor a cancellation can take it.
 * `unassigned` is a local profile with no verified principal yet: its data
 * stays in place, and only evidence from its own session verifies it. */
const LIFECYCLE_STATES = new Set(["active", "unverified", "legacy_unverified", "unassigned", "signed_out", "forgotten"]);
/** The legacy entry of "This computer" (the default data dir): PERSONAL.
 * The saved-environments module addresses it with the same ID. */
const LEGACY_PERSONAL_ID = require("./environments.cjs").LOCAL_ID;
const LOCAL_ID = LEGACY_PERSONAL_ID;
/** The state a remote account record holds: `signed_out` keeps the saved
 * association for a verified reconnect. */
const REMOTE_STATES = new Set(["signed_in", "signed_out"]);

/** The random ID alphabet of a generated record: opaque, label-safe. */
function randomId(prefix) {
  return `${prefix}_${crypto.randomBytes(12).toString("base64url")}`;
}

const accountId = () => randomId("acc");

// One name-cleaning rule for the whole app: the saved-environments module
// owns it (cleanName, MAX_NAME), the registry never keeps a second copy.
const { cleanName: cleanAlias, MAX_NAME: MAX_ALIAS } = require("./environments.cjs");

function isId(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 64;
}

/** A deterministic ID from a legacy ID: the prefix plus the legacy ID, kept
 * under the 64 limit (a legacy ID may be 64 characters). The prefix stays,
 * so the record is still told apart from the legacy store's own IDs, and
 * two legacy IDs that collide stay two records. */
const MAX_ID = 64;

function derivedId(prefix, legacyId) {
  const full = `${prefix}_${legacyId}`;
  return full.length <= MAX_ID ? full : `${prefix}_${String(legacyId).slice(0, MAX_ID - prefix.length - 1)}`;
}

function cleanIdentity(value) {
  if (!value || typeof value !== "object") return null;
  const deploymentId = typeof value.deploymentId === "string" ? value.deploymentId : null;
  const organizationId = typeof value.organizationId === "string" ? value.organizationId : null;
  const principalId = typeof value.principalId === "string" ? value.principalId : null;
  if (!deploymentId || !organizationId || !principalId) return null;
  return { deploymentId, organizationId, principalId };
}

/** Compare identity triples by their three parts, so key order never matters. */
function identityKey(parts) {
  return JSON.stringify([parts?.deploymentId ?? null, parts?.organizationId ?? null, parts?.principalId ?? null]);
}

/** Two records reference the same server when their deployment IDs match,
 * whatever their origin: one deployment can answer at several endpoints and
 * still be one server. */
function sameServer(a, b) {
  return Boolean(a?.deploymentId) && a.deploymentId === b.deploymentId;
}

/* ------------------------------------------------------------------ */
/* The versioned registry                                              */
/* ------------------------------------------------------------------ */

/** Parse the versioned registry file. Damaged content yields the empty
 * registry marked read-only (`reason: "damaged"`): the caller sets it aside
 * instead of replacing it. An older client reading a newer file sees a
 * version it does not know (`readOnly: true`, `reason: "newer_version"`): it
 * reads no content, keeps its legacy single-session route and never
 * overwrites this file. A missing or empty file is empty and writable;
 * `serializeRegistry` refuses any read-only registry. */
function parseRegistry(raw, knownVersions = new Set([JOURNAL_VERSION])) {
  const empty = { version: JOURNAL_VERSION, accounts: [], activeAccountId: null };
  let value;
  if (raw === undefined || raw === null || raw === "") return empty;
  try {
    value = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    // A file that is there but damaged: empty and read-only, so the caller
    // sets it aside instead of replacing it with an empty registry.
    return { ...empty, readOnly: true, reason: "damaged" };
  }
  // A version this client does not know: it reads no content from the file,
  // so its own writes go to the legacy single-session route and never
  // overwrite this registry.
  if (!knownVersions.has(value?.version)) return { ...empty, readOnly: true, reason: "newer_version" };
  const accounts = [];
  const seen = new Set();
  for (const entry of Array.isArray(value?.accounts) ? value.accounts : []) {
    if (!entry || typeof entry !== "object") continue;
    if (!isId(entry.id) || seen.has(entry.id)) continue;
    if (!LIFECYCLE_STATES.has(entry.lifecycle)) continue;
    if (entry.kind !== "remote" && entry.kind !== "local") continue;
    if (entry.generation !== 1 && !(Number.isInteger(entry.generation) && entry.generation > 1)) continue;
    if (typeof entry.alias !== "string") continue;
    if (entry.kind === "remote") {
      if (!isId(entry.serverId)) continue;
      if (!REMOTE_STATES.has(entry.state ?? "signed_out")) continue;
      if (entry.identity !== undefined && !cleanIdentity(entry.identity)) continue;
    }
    if (entry.kind === "local" && !isId(entry.profileId)) continue;
    seen.add(entry.id);
    accounts.push({
      id: entry.id,
      kind: entry.kind,
      alias: entry.alias,
      ...(entry.kind === "remote"
        ? {
            serverId: entry.serverId,
            state: entry.state === "signed_in" ? "signed_in" : "signed_out",
            ...(entry.identity ? { identity: cleanIdentity(entry.identity) } : {}),
          }
        : { profileId: entry.profileId }),
      lifecycle: entry.lifecycle,
      generation: entry.generation,
    });
  }
  const activeAccountId = typeof value?.activeAccountId === "string" && seen.has(value.activeAccountId) ? value.activeAccountId : null;
  return { version: value.version, accounts, activeAccountId };
}

/** Serialize the registry, or null when the file it came from is read-only
 * (a newer version, or damaged and set aside): the caller then leaves the
 * file alone instead of writing version 1 over it. */
function serializeRegistry(registry) {
  if (registry?.readOnly) return null;
  return JSON.stringify({ version: registry.version ?? JOURNAL_VERSION, accounts: registry.accounts, activeAccountId: registry.activeAccountId }, null, 2) + "\n";
}

/** Find a record by ID. A forgotten record is absent: every live operation
 * (Add, rename, reconnect, sign out, forget, completion, selection) skips
 * it, and the same membership can be added again. */
function findAccount(registry, id) {
  const entry = registry.accounts.find((candidate) => candidate.id === id);
  return entry && entry.lifecycle !== "forgotten" ? entry : null;
}

/** The account whose verified identity matches every part. An origin, an
 * alias, a bot ID or a provider login alone never identifies one. Only a
 * live record answers: a forgotten one is absent, and a provisional record
 * whose identity is only claimed (an Add in progress) answers nothing until
 * its sign-in return is bound to it. */
function findByIdentity(registry, parts) {
  const key = identityKey(parts ?? {});
  return registry.accounts.find((entry) => entry.kind === "remote" && entry.identity && entry.lifecycle !== "forgotten" && entry.lifecycle !== "unverified" && identityKey(entry.identity) === key) ?? null;
}

/** Add a verified membership as a new entry, even when it sits on a server
 * an entry already references. The sign-in return of an Add in progress
 * carries the record that started it (`provisional: { id, generation }`):
 * only that record is refreshed IN PLACE, the same record, advanced
 * generation. Everything else appends; an exact verified match (the same
 * deployment, organization and principal) is returned as it is. */
function addAccount(registry, input, makeId = accountId) {
  const alias = cleanAlias(input?.alias, "");
  if (!alias) return { ok: false, error: "alias" };
  if (input?.kind === "local") {
    if (!isId(input?.profileId)) return { ok: false, error: "profile" };
    const existing = registry.accounts.find((entry) => entry.kind === "local" && entry.profileId === input.profileId);
    if (existing) return { ok: true, id: existing.id, created: false, account: existing };
    const id = makeId();
    return { ok: true, id, created: true, account: { id, kind: "local", alias, profileId: input.profileId, lifecycle: "active", generation: 1 } };
  }
  if (input?.kind !== "remote") return { ok: false, error: "kind" };
  if (!isId(input?.serverId)) return { ok: false, error: "server" };
  const identity = cleanIdentity(input?.identity);
  if (!identity) return { ok: false, error: "identity" };
  const key = identityKey(identity);
  // Only a live record answers an Add: a forgotten entry is absent, so the
  // same membership can be added again.
  const live = registry.accounts.filter((entry) => entry.kind === "remote" && entry.lifecycle !== "forgotten");
  // A sign-in return is bound FIRST to the record that started it: its ID
  // and the generation it started at. Only that record is refreshed: the
  // same ID, the advanced generation, the verified identity, whatever
  // identity any other record on that server already holds. A legacy entry
  // with no owner is never one: the next sign-in on its server is a new
  // record.
  const binding = input?.provisional;
  if (binding) {
    const started = live.find((entry) => entry.id === binding.id);
    if (!started) return { ok: false, error: "unknown_account" };
    if (started.lifecycle !== "unverified") return { ok: false, error: "not_provisional" };
    if (binding.generation !== started.generation) return { ok: false, error: "stale_generation" };
    const account = { ...started, identity, state: "signed_in", lifecycle: "active", generation: started.generation + 1, alias: started.alias || alias };
    return { ok: true, id: account.id, created: false, account };
  }
  const sameIdentity = live.find((entry) => entry.identity && identityKey(entry.identity) === key);
  if (sameIdentity) return { ok: true, id: sameIdentity.id, created: false, account: sameIdentity };
  // With no binding, the one provisional record of that server takes the
  // return.
  const provisioned = live.find(
    (entry) =>
      entry.lifecycle === "unverified" &&
      entry.serverId === input.serverId &&
      (!entry.identity || identityKey(entry.identity) === key),
  );
  if (provisioned) {
    const account = { ...provisioned, identity, state: "signed_in", lifecycle: "active", generation: provisioned.generation + 1, alias: provisioned.alias || alias };
    return { ok: true, id: account.id, created: false, account };
  }
  const id = makeId();
  return {
    ok: true,
    id,
    created: true,
    account: { id, kind: "remote", alias, serverId: input.serverId, identity, state: "signed_in", lifecycle: "active", generation: 1 },
  };
}

/** The provisional record Add creates before its sign-in or pairing return
 * comes back: unverified, separate from every verified entry. */
function addProvisional(registry, input, makeId = accountId) {
  if (!isId(input?.serverId)) return { ok: false, error: "server" };
  const id = makeId();
  return {
    ok: true,
    id,
    created: true,
    account: {
      id,
      kind: "remote",
      alias: cleanAlias(input?.alias, ""),
      serverId: input.serverId,
      ...(cleanIdentity(input?.identity) ? { identity: cleanIdentity(input.identity) } : {}),
      state: "signed_out",
      lifecycle: "unverified",
      generation: 1,
    },
  };
}

/** Cancellation discards ONLY the provisional record: no other entry and no
 * selection is touched but the one that pointed at it. A legacy entry with
 * no owner is not provisional and survives it. */
function discardProvisional(registry, id) {
  const target = findAccount(registry, id);
  if (!target || target.lifecycle !== "unverified") return { ok: false, error: "not_provisional" };
  const accounts = registry.accounts.filter((entry) => entry !== target);
  return { ok: true, registry: { ...registry, accounts, activeAccountId: registry.activeAccountId === id ? null : registry.activeAccountId } };
}

/** Rename changes the selected entry's local alias only: its ID, folder,
 * server, membership and the other entries stay intact. */
function renameAccount(registry, id, alias) {
  const target = findAccount(registry, id);
  const next = cleanAlias(alias, "");
  if (!target || !next) return { ok: false, error: "alias" };
  return { ok: true, registry: { ...registry, accounts: registry.accounts.map((entry) => (entry === target ? { ...entry, alias: next } : entry)) } };
}

/** A completion carries the account ID and the generation it started at.
 * Applied only while the record still holds that generation: a stale
 * completion after replacement or invalidation mutates nothing. */
function applyCompletion(registry, { accountId: id, generation, mutate }) {
  const target = findAccount(registry, id);
  if (!target) return { ok: false, error: "unknown_account" };
  if (target.generation !== generation) return { ok: false, error: "stale_generation" };
  const next = mutate ? mutate(target) ?? target : target;
  return { ok: true, registry: { ...registry, accounts: registry.accounts.map((entry) => (entry === target ? next : entry)) } };
}

/** Reconnect: resume private state only after the same owner verifies. The
 * verified identity is required and must be the entry's own: an entry with
 * no identity cannot resume, and a bare ok flag proves nothing. A different
 * identity goes through Add and leaves this entry intact. */
function reconnectAccount(registry, id, verify) {
  const target = findAccount(registry, id);
  if (!target || target.kind !== "remote") return { ok: false, error: "unknown_account" };
  if (verify?.ok !== true) return { ok: false, error: "unverified" };
  const identity = cleanIdentity(verify?.identity);
  if (!identity) return { ok: false, error: "identity" };
  if (identityKey(identity) !== identityKey(target.identity ?? {})) return { ok: false, error: "identity_changed" };
  return {
    ok: true,
    registry: {
      ...registry,
      accounts: registry.accounts.map((entry) => (entry === target ? { ...entry, lifecycle: "active", state: "signed_in", generation: entry.generation + 1 } : entry)),
    },
  };
}

/** Sign out revokes only that session: the entry is kept for a verified
 * reconnect; the advanced generation invalidates every completion in flight. */
function signOutAccount(registry, id) {
  const target = findAccount(registry, id);
  if (!target || target.kind !== "remote" || target.state === "signed_out") return { ok: false, error: "unknown_account" };
  return {
    ok: true,
    registry: {
      ...registry,
      accounts: registry.accounts.map((entry) => (entry === target ? { ...entry, state: "signed_out", lifecycle: "signed_out", generation: entry.generation + 1 } : entry)),
    },
  };
}

/** Forget: the device association leaves the registry after its unsynced
 * work is protected (the caller's job); remote history and the local data
 * folder stay. The record ends with it: its session is over and its
 * generation advances, so a completion started before the forget is stale,
 * and selection, rename and Add all skip it as an absent record. */
function forgetAccount(registry, id) {
  const target = findAccount(registry, id);
  if (!target) return { ok: false, error: "unknown_account" };
  const ended = { ...target, lifecycle: "forgotten", generation: target.generation + 1, ...(target.kind === "remote" ? { state: "signed_out" } : {}) };
  const accounts = registry.accounts.map((entry) => (entry === target ? ended : entry));
  return { ok: true, registry: { ...registry, accounts, activeAccountId: registry.activeAccountId === id ? null : registry.activeAccountId } };
}

/** Selection holds one account ID per window or tab. An ID no record holds
 * selects nothing (the caller restores the last available account or the
 * existing welcome screen). */
/** The record a legacy ID names: "local" is Personal, a saved entry's ID is
 * its own record. A record no live entry holds is nothing. */
function recordForLegacyId(registry, id) {
  if (id === LOCAL_ID) return findAccount(registry, derivedId("acc_legacy", LEGACY_PERSONAL_ID));
  return findAccount(registry, derivedId("acc_legacy", id));
}

/** Selection holds one account ID per window or tab. An ID no record holds
 * selects nothing (the caller restores the last available account or the
 * existing welcome screen). A legacy ID ("local" for Personal, a saved
 * entry's ID for a named folder) selects the record that holds it. */
function selectAccount(registry, id) {
  if (id !== null) {
    const target = findAccount(registry, id) ?? recordForLegacyId(registry, id);
    if (!target) return { ok: false, error: "unknown_account" };
    return { ok: true, registry: { ...registry, activeAccountId: target.id } };
  }
  return { ok: true, registry: { ...registry, activeAccountId: null } };
}

/* ------------------------------------------------------------------ */
/* The migration journal                                               */
/* ------------------------------------------------------------------ */

/** The journal lives beside the registry file it converts. */
function journalPathFor(registryFile) {
  return `${registryFile}.migration.json`;
}

/** A step's outcome. Its error is a CODE, never a message: a message may
 * carry a folder path, and the journal is read by the retry and by a person
 * looking at the file. A code is safe to store and to compare. */
const STEP_ERROR_CODES = new Set(["interrupted", "threw", "disk_full", "read_only", "damaged", "newer_version", "unknown_schema", "journal"]);

function stepErrorCode(error) {
  if (error === undefined || error === null) return "interrupted";
  const code = typeof error === "string" ? error : error?.code;
  return typeof code === "string" && STEP_ERROR_CODES.has(code) ? code : "threw";
}

function cleanStep(entry) {
  if (!entry || typeof entry !== "object" || typeof entry.name !== "string" || !entry.name) return null;
  return {
    name: entry.name,
    ok: entry.ok === true,
    ...(entry.error !== undefined ? { error: stepErrorCode(entry.error) } : {}),
    at: Number.isFinite(entry.at) ? entry.at : 0,
  };
}

/** Read a journal file. A damaged or a newer journal reads as null for
 * parseJournal; readJournal tells the two apart and marks them read-only,
 * so the caller sets the file aside instead of retrying a conversion over
 * it. runMigrationSteps refuses a read-only journal. */
function readJournal(raw) {
  let value;
  let damaged = false;
  try {
    value = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    damaged = true;
  }
  if (damaged || !value) return { readOnly: true, reason: "damaged" };
  if (value.version !== JOURNAL_VERSION) return { readOnly: true, reason: "newer_version" };
  if (value.schema !== JOURNAL_SCHEMA) return { readOnly: true, reason: "unknown_schema" };
  return null;
}

function parseJournal(raw) {
  if (readJournal(raw)) return null;
  const value = typeof raw === "string" ? JSON.parse(raw) : raw;
  const steps = (Array.isArray(value?.steps) ? value.steps : []).map(cleanStep).filter(Boolean);
  return {
    schema: JOURNAL_SCHEMA,
    version: JOURNAL_VERSION,
    epoch: Number.isInteger(value?.epoch) && value.epoch >= 1 ? value.epoch : 1,
    registryBefore: value?.registryBefore ?? null,
    steps,
    // The records a conversion produced live in the journal itself, so a
    // retry after an interruption keeps exactly what already landed.
    ...(Array.isArray(value?.servers) ? { servers: value.servers } : {}),
    ...(Array.isArray(value?.profiles) ? { profiles: value.profiles } : {}),
    ...(Array.isArray(value?.accounts) ? { accounts: value.accounts } : {}),
    ...(typeof value?.activeAccountId === "string" || value?.activeAccountId === null ? { activeAccountId: value.activeAccountId } : {}),
    ...(value?.registry && typeof value.registry === "object" ? { registry: value.registry } : {}),
    ...(Array.isArray(value?.laterWrites) ? { laterWrites: value.laterWrites.map(cleanLaterWrite).filter(Boolean) } : {}),
  };
}

/** A write that landed after a rollback. Each one names the account it
 * belongs to and its own ID, so a reload keeps every write of that account
 * and a repeated step name never hides one. */
function cleanLaterWrite(entry) {
  if (!entry || typeof entry !== "object" || !isId(entry.accountId) || !isId(entry.writeId)) return null;
  if (!(Number.isInteger(entry.epoch) && entry.epoch >= 1)) return null;
  return { accountId: entry.accountId, epoch: entry.epoch, writeId: entry.writeId, ...(entry.name ? { name: String(entry.name) } : {}) };
}

/** The later writes of one account, in the order the journal holds them. */
function journalLaterWrites(journal, accountId) {
  return (journal?.laterWrites ?? []).filter((entry) => entry.accountId === accountId);
}

function serializeJournal(journal) {
  return JSON.stringify(journal, null, 2) + "\n";
}

/** Record a step's outcome in the journal. Steps land as pending BEFORE they
 * run and are marked done after: an interrupted run leaves them pending and
 * the next retry runs exactly the pending steps. */
function recordStep(journal, name, ok, error) {
  const step = { name: String(name), ok: ok === true, at: Date.now() };
  if (!ok) step.error = stepErrorCode(error);
  const others = journal.steps.filter((entry) => entry.name !== name);
  return { ...journal, steps: [...others, step] };
}

/** The steps an interrupted migration must retry: every pending step, in
 * order. A step already done is never re-run. */
function pendingSteps(journal) {
  const done = new Set(journal.steps.filter((entry) => entry.ok).map((entry) => entry.name));
  return journal.steps.filter((entry) => !done.has(entry.name)).map((entry) => entry.name);
}

/** A conversion step. `run` returns its own journal (a conversion that adds
 * records returns the registry with them); a run that throws leaves the step
 * pending and the migration fails without writing the registry. */
function migrationStep(name, run) {
  return { name, run };
}

/**
 * Run the pending steps of the migration under `journal`.
 * Each step is journaled pending before it runs; an interrupted step retries
 * idempotently on the next call; every step lands in the journal, so the
 * conversion is versioned step by step.
 * When a step throws, the journal keeps the failed step and the caller gets
 * `snapshot`, the registry the journal recorded before its steps ran, to
 * reopen. Writes that land AFTER such a rollback are journaled with the same
 * journal at a later epoch (journalPostRollbackWrite), so the rollback keeps
 * them and a later retry never re-runs them.
 *
 * @param {object} args
 * @param {object} args.journal a journal parsed with parseJournal (or a fresh one)
 * @param {Array} args.steps migrationStep records
 * @param {(journal: object) => void} [args.persist] called with the journal after each step
 */
function runMigrationSteps({ journal, steps, persist }) {
  if (journal && journal.readOnly) return { ok: false, error: journal.reason ?? "read_only", journal };
  if (!journal || !Array.isArray(journal.steps)) return { ok: false, error: "journal" };
  const done = new Set(journal.steps.filter((entry) => entry.ok).map((entry) => entry.name));
  let current = journal;
  for (const step of steps ?? []) {
    if (done.has(step.name)) continue;
    // Record the step as pending on disk BEFORE it runs: a crash inside the
    // step leaves it in the journal as not done, and the retry runs it.
    current = recordStep(current, step.name, false);
    if (persist) persist(current);
    try {
      step.run(current);
    } catch (error) {
      current = recordStep(current, step.name, false, error);
      if (persist) persist(current);
      return { ok: false, error: error?.message ?? String(error), journal: current, snapshot: current.registryBefore };
    }
    current = recordStep(current, step.name, true);
    if (persist) persist(current);
  }
  return { ok: true, journal: current, snapshot: current.registryBefore };
}

/** A write that lands after a rollback: journaled at the current epoch so a
 * retry of the migrated steps never re-runs it and the rollback keeps it.
 * The write names the account it belongs to and its own ID; the journal is
 * persisted at every step, so the write survives a reload and a second
 * write of the same name is a new entry, never a skipped one.
 *
 * @param {object} args
 * @param {object} args.journal the journal after the rollback
 * @param {string} args.accountId the account the write belongs to
 * @param {string} args.writeId a unique ID of this write
 * @param {string} [args.name] the step name (defaults to the write's own key)
 * @param {(journal: object) => void} args.run the write itself
 * @param {(journal: object) => void} [args.persist] called with the journal after each step
 */
function journalPostRollbackWrite({ journal, accountId, writeId, name, run, persist }) {
  if (!isId(accountId)) return { ok: false, error: "account" };
  if (!isId(writeId)) return { ok: false, error: "write" };
  if (!journal || !Array.isArray(journal.steps)) return { ok: false, error: "journal" };
  const epoch = (Number.isInteger(journal.epoch) && journal.epoch >= 1 ? journal.epoch : 1) + 1;
  const next = { ...journal, epoch };
  const stepName = name || `later:${writeId}`;
  return runMigrationSteps({
    journal: next,
    steps: [
      migrationStep(stepName, (journalNow) => {
        // The write is on the journal BEFORE it runs, so a process that
        // ends inside the write leaves it pending and the retry runs it;
        // the write's own ID is the key, so a repeated name never hides
        // one and a retry of the same write adds it once.
        const entries = (journalNow.laterWrites ?? []).filter((entry) => entry.writeId !== writeId);
        journalNow.laterWrites = [...entries, { accountId, epoch, writeId, ...(name ? { name } : {}) }];
        run?.(journalNow);
      }),
    ],
    persist,
  });
}

/* ------------------------------------------------------------------ */
/* Migrating the legacy registry                                       */
/* ------------------------------------------------------------------ */

/** A server record from a legacy entry, with its endpoint, mode settings and
 * alias kept. `deploymentId` stays empty until verified evidence links it. */
function legacyServerRecord(entry, id) {
  return {
    serverId: id,
    deploymentId: "",
    endpoint: entry.origin,
    org: entry.org === true,
    microphone: entry.microphone === true,
    ...(entry.label ? { label: entry.label } : {}),
    ...(entry.orgName ? { orgName: entry.orgName } : {}),
  };
}

/** A local profile becomes a local account record: its owner is the profile
 * on this computer, no principal needed. Its shape is one: no identity, no
 * state, the fields parseRegistry keeps. A profile with no verified principal
 * stays `unassigned`: its data stays in place and only evidence from its own
 * session verifies it. */
function legacyLocalAccount(entry, ids, alias, owner) {
  return {
    id: derivedId("acc_legacy", entry.id),
    kind: "local",
    alias,
    profileId: ids.profileId,
    ...(owner?.principalId ? { identity: { deploymentId: "", organizationId: "", principalId: owner.principalId } } : {}),
    lifecycle: owner?.principalId ? "active" : "unassigned",
    generation: 1,
  };
}

/** The name a legacy server shows today: the person's label, then the
 * organization name the server announced, then the host. The same rule the
 * saved-environments menu draws (withServerName, workspaceMenuTemplate). */
function legacyServerAlias(entry) {
  return entry.label || entry.orgName || entry.name;
}

/** The account a legacy remote entry becomes. An origin, an alias or a bot
 * ID proves nothing: without evidence linking the entry to a verified
 * membership (deployment, organization, principal) the record stays
 * unverified under the legacy identity and is never given to the next
 * sign-in. */
function legacyRemoteAccount(entry, ids, evidence) {
  const verified = evidence ? evidence(entry.id) : null;
  const identity = cleanIdentity(verified);
  return {
    id: derivedId("acc_legacy", entry.id),
    kind: "remote",
    alias: cleanAlias(legacyServerAlias(entry), ""),
    serverId: ids.serverId,
    ...(identity ? { identity } : {}),
    state: identity ? "signed_in" : "signed_out",
    lifecycle: identity ? "active" : "legacy_unverified",
    generation: 1,
  };
}

/** The sign-in return of a LEGACY entry's own session verifies it: the
 * verified identity is matched to that entry alone. A sign-in elsewhere is
 * never enough, and an entry that already holds another identity is left as
 * it is. */
function verifyLegacyAccount(registry, { accountId: id, identity }) {
  const target = findAccount(registry, id);
  if (!target || target.kind !== "remote" || target.lifecycle !== "legacy_unverified") return { ok: false, error: "not_legacy" };
  const verified = cleanIdentity(identity);
  if (!verified) return { ok: false, error: "identity" };
  const account = { ...target, identity: verified, state: "signed_in", lifecycle: "active", generation: target.generation + 1 };
  return { ok: true, registry: { ...registry, accounts: registry.accounts.map((entry) => (entry === target ? account : entry)) } };
}

/** A fresh journal for a migration of `legacy`: the old registry is recorded
 * before any change, so a rollback reopens it. Its steps run through
 * runMigrationSteps, whose first step is the snapshot. */
function freshJournal(legacy) {
  return { schema: JOURNAL_SCHEMA, version: JOURNAL_VERSION, epoch: 1, registryBefore: legacy, steps: [] };
}

/** A migration interrupted before its snapshot landed (the process ended
 * between creating the journal file and running its first step). */
function interruptedJournal() {
  return { schema: JOURNAL_SCHEMA, version: JOURNAL_VERSION, epoch: 1, registryBefore: null, steps: [cleanStep({ name: "snapshot", ok: false, error: "interrupted", at: Date.now() })] };
}

/**
 * The steps that convert a legacy registry (electron/environments.cjs parse
 * result) into the versioned records: one server per distinct saved origin,
 * one profile per named folder and one for the default dir, one account per
 * legacy entry, then the selection. Every record is deterministic from the
 * legacy IDs, so a retry produces the same records and never duplicates one.
 *
 * @param {object} args
 * @param {object} args.legacy parsed legacy state ({environments, activeId})
 * @param {string} [args.personalDir] the folder "This computer" runs on, the
 *        caller's default data dir; null when the caller has none
 * @param {(legacyId: string) => ({deploymentId: string, organizationId: string, principalId: string} | null | undefined)} [args.remoteEvidence]
 *        evidence linking a legacy remote entry to its verified membership
 * @param {(profileId: string) => ({principalId: string} | null | undefined)} [args.localEvidence]
 *        evidence linking a profile's authenticated session to its principal
 */
function migrationSteps({ legacy, personalDir, remoteEvidence, localEvidence } = {}) {
  if (!legacy || !Array.isArray(legacy.environments)) return [];
  const accounts = [];
  const servers = [];
  const profiles = [];
  const byLegacyId = new Map();
  const idsFor = (entry) => (entry.kind === "local" ? { profileId: derivedId("prof", entry.id) } : { serverId: derivedId("srv", entry.id) });

  for (const entry of legacy.environments) {
    const ids = idsFor(entry);
    if (entry.kind === "local") {
      if (!profiles.some((profile) => profile.profileId === ids.profileId)) {
        // Personal owns its profile ID: an entry that derives it keeps its
        // folder under its own profile ID.
        const profileId = ids.profileId === LEGACY_PROFILE_ID && entry.id !== LEGACY_PERSONAL_ID ? `${ids.profileId}_1` : ids.profileId;
        const profile = { profileId, name: entry.name, dataDir: entry.dataDir };
        profiles.push(profile);
        // Every named folder holds a local account record. With no verified
        // principal it stays unassigned: its data stays in place and only
        // evidence from its own session verifies it. Never the next
        // sign-in's.
        const owner = localEvidence ? localEvidence(profileId) : null;
        const account = legacyLocalAccount(entry, { profileId }, entry.name, owner);
        accounts.push(account);
        byLegacyId.set(entry.id, account);
      }
      continue;
    }
    if (!servers.some((server) => server.serverId === ids.serverId)) {
      servers.push(legacyServerRecord(entry, ids.serverId));
    }
    // The evidence callback answers for one legacy entry: its ID.
    const account = legacyRemoteAccount(entry, ids, remoteEvidence ? (legacyId) => remoteEvidence(legacyId) : null);
    accounts.push(account);
    byLegacyId.set(entry.id, account);
    // A remote entry with no evidence keeps a legacy record: its data stays
    // intact under the legacy identity, unassigned, never the next
    // sign-in's.
    if (!account.identity) byLegacyId.set(entry.id, null);
  }
  // Two saved endpoints whose evidence is the same verified membership are
  // one account: the first endpoint keeps the record, the second merges
  // into it and keeps its own server record.
  for (let index = 1; index < accounts.length; index += 1) {
    const account = accounts[index];
    if (account.kind !== "remote" || !account.identity) continue;
    const key = identityKey(account.identity);
    const holder = accounts.find((entry, earlier) => earlier < index && entry.kind === "remote" && entry.identity && identityKey(entry.identity) === key);
    if (!holder) continue;
    accounts.splice(index, 1);
    byLegacyId.set(legacy.environments[index].id, holder);
  }
  for (const server of servers) {
    const account = accounts.find((entry) => entry.kind === "remote" && entry.serverId === server.serverId && entry.identity);
    if (account) server.deploymentId = account.identity.deploymentId;
  }

  // "This computer" (Personal) is its own profile, kept in place, mapped to
  // the caller's current folder. With no verified principal it stays
  // unassigned until evidence from its own session links it. Personal owns
  // its profile ID: a saved entry that derives the same one (a hand-edited
  // "default") keeps its folder under its own profile ID, and Personal's
  // record is never that entry's.
  if (!profiles.some((profile) => profile.profileId === LEGACY_PROFILE_ID)) {
    profiles.push({ profileId: LEGACY_PROFILE_ID, name: "This computer", dataDir: personalDir ?? null });
  }
  {
    const owner = localEvidence ? localEvidence(LEGACY_PROFILE_ID) : null;
    const account = legacyLocalAccount({ id: LEGACY_PERSONAL_ID }, { profileId: LEGACY_PROFILE_ID }, "This computer", owner);
    accounts.push(account);
    byLegacyId.set(LEGACY_PERSONAL_ID, account);
  }

  const target = byLegacyId.get(legacy.activeId) ?? null;
  const registry = { version: JOURNAL_VERSION, accounts, activeAccountId: target ? target.id : null };

  return [
    // The snapshot records the legacy registry before any change: an
    // interrupted run retries it, and the retry of a finished migration never
    // re-runs it.
    migrationStep("snapshot", (journal) => {
      journal.registryBefore = legacy;
    }),
    ...servers.map((server) =>
      migrationStep(`server:${server.serverId}`, (journal) => {
        journal.servers ??= [];
        journal.servers.push(server);
      }),
    ),
    ...profiles.map((profile) =>
      migrationStep(`profile:${profile.profileId}`, (journal) => {
        journal.profiles ??= [];
        journal.profiles.push(profile);
      }),
    ),
    ...accounts.map((account) =>
      migrationStep(`account:${account.id}`, (journal) => {
        journal.accounts ??= [];
        if (!journal.accounts.some((entry) => entry.id === account.id)) journal.accounts.push(account);
      }),
    ),
    migrationStep("selection", (journal) => {
      journal.activeAccountId = registry.activeAccountId;
    }),
    migrationStep("registry", (journal) => {
      journal.registry = {
        version: JOURNAL_VERSION,
        accounts: (journal.accounts ?? []).filter((entry) => entry !== null),
        activeAccountId: journal.activeAccountId ?? null,
      };
      journal.servers ??= [];
      journal.profiles ??= [];
    }),
  ];
}

/** The registry a completed journal produced, or null while any step is
 * pending. */
function journalRegistry(journal) {
  if (!journal || pendingSteps(journal).length > 0) return null;
  return journal.registry ?? null;
}

module.exports = {
  JOURNAL_SCHEMA,
  JOURNAL_VERSION,
  LIFECYCLE_STATES,
  LEGACY_PROFILE_ID,
  LEGACY_PERSONAL_ID,
  LOCAL_ID,
  MAX_ALIAS,
  addAccount,
  addProvisional,
  applyCompletion,
  discardProvisional,
  findByIdentity,
  findAccount,
  forgetAccount,
  freshJournal,
  interruptedJournal,
  journalPathFor,
  journalPostRollbackWrite,
  journalLaterWrites,
  journalRegistry,
  legacyRemoteAccount,
  legacyServerRecord,
  migrationStep,
  migrationSteps,
  parseJournal,
  parseRegistry,
  readJournal,
  pendingSteps,
  randomId,
  recordStep,
  reconnectAccount,
  renameAccount,
  runMigrationSteps,
  sameServer,
  selectAccount,
  serializeJournal,
  serializeRegistry,
  signOutAccount,
  verifyLegacyAccount,
};
