# Contributing to Sagax

Thanks for wanting to help. Community PRs have shipped in this repo, and more are welcome.
This file tells you how to get a working dev setup, what the codebase expects from a change, and what
makes a PR easy to merge. Read it once before opening anything; it's short on purpose.

## Ground rules

- **Small, focused PRs.** One concern per PR. A PR that ports a platform *and* adds a feature *and*
  refactors will be asked to split. Big changes: open an issue first and agree on the approach.
- **Match the altitude.** This codebase is deliberately small and direct — plain Node, no frameworks
  on the server, one store, one event bus. Don't introduce a dependency where thirty lines of code
  will do. New runtime dependencies need a reason in the PR description.
- **Keep it green.** The local gates below must pass. Server changes need tests (see below).
- **UI changes need screenshots.** Before/after images in the PR body; video for anything animated.
  Prefer MP4 or WebP over large GIFs. PR-only proofs that need a stable raw URL live on the
  orphan branch `pr-assets/shared` (same `docs/…` paths), never under tracked `docs/` on a product
  branch (see [`docs/pr-assets.md`](docs/pr-assets.md)). Match the existing palette and tone in
  [`src/styles.css`](src/styles.css).

## Dev setup

Requirements: **Node 24+**, **pnpm**, and for actually chatting with a bot, at least one agent CLI
([`claude`](https://claude.com/claude-code) or [`codex`](https://github.com/openai/codex)) installed
and logged in. macOS is the primary release platform and Ubuntu 24.04 x64 is the Linux desktop beta;
the harness server itself is portable Node and the test suite runs on macOS, Linux, and Windows.

```sh
git clone https://github.com/pulsatrixtechnologies/sagax && cd sagax
pnpm install

pnpm dev:server    # harness server → 127.0.0.1:8799
pnpm dev           # app → http://127.0.0.1:5199
pnpm dev:desktop   # Electron shell (macOS/Ubuntu; keep server + Vite running)

pnpm typecheck     # app + server
pnpm test          # vitest suite (server unit + driver contract + API smoke)
pnpm test:watch    # same, in watch mode
pnpm exec vitest run --shard=1/4   # one CI shard, exactly the files CI ran in it
pnpm check:electron # syntax-check the plain JS Electron entrypoints

pnpm package:mac   # DMG + ZIP; requires Swift/Xcode tools
pnpm package:linux # Ubuntu x64 .deb + AppImage; no Swift required
```

`pnpm dev:desktop` downloads and verifies the pinned Cloudflare Tunnel connector for the current
platform and architecture before Electron starts. Later launches re-verify and reuse the staged
binary. Packaging continues to use `pnpm build:cloudflared`, which stages every architecture the
host's desktop package build requires. To stage only the current development target without
launching Electron, run `node scripts/prepare-cloudflared.mjs --current`.

For Ubuntu installation and real desktop checks, see [`docs/linux-desktop.md`](docs/linux-desktop.md).

## Repo map

| Path | What lives there |
|---|---|
| `server/contracts.ts` | The driver SPI and canonical runtime event types. The whole architecture in one file — read it first. |
| `server/drivers/` | One file per provider (Claude, Codex, Grok, cloud computer). Adding a provider = one file + one registration line in `builtIn.ts`. |
| `server/harness/` | Registry (configs → live instances, unknown → shadow) and the fan-in event bus. |
| `server/index.ts` | The HTTP + SSE API the app talks to. |
| `server/<domain>/` | Server code grouped by domain (`approvals/`, `bots/`, `computer/`, `mcp/`, `sandbox/`, `threads/`, `turns/`, `voice/`, ...), each test beside its file. Entry points the bundle or a spawn site names by path (`index.ts`, `openmausbot.ts`, the proxies, the `*.worker.ts` files, `sandboxd.ts`, `sagax-runner.ts`), the files that resolve a worker from `import.meta.url`, and the shared core (`contracts.ts`, `config.ts`, `store.ts`, ...) stay at the root. A new file goes in its domain's folder. |
| `server/testing/` | Test fakes: an in-memory driver, plus scripted fake `claude` / `codex` CLIs. |
| `src/` | The React chat app. No transports of its own — HTTP commands out, one SSE stream in. |
| `electron/` | Desktop shell: dictation, screen capture, local computer-use daemon. macOS-specific code lives here, gated. |
| `shared/` | Code the app and the server both import. |
| `src/gallery/` | Dev galleries, one `<name>.html` and `<name>.tsx` per screen, served by `pnpm exec vite --config vite.gallery.config.ts`. Never shipped. |
| `scripts/` | Build, packaging, release and check scripts. `scripts/capture/` holds the headless screenshot captures, `scripts/testing/` the e2e harness and preview fixtures, `scripts/verify/release/` the gates that release, CI and the pre-push hook run, `scripts/verify/dev/` the one-off dev probes. |
| `apps/docs/content/docs/` | The public docs site (Fumadocs), the one source for each user page. A page that also keeps an older `docs/` path has a generated copy there (`pnpm docs:copies`, `scripts/docs-copies.mjs`); edit the `.mdx`. |
| `docs/` | Implementation notes, verification recipes and platform records. |
| `deploy/` | Self-hosting: Compose (the root `compose.yaml`, `deploy/local/`), Podman, Kubernetes, the sandbox and runner images. |
| `dist-server/` | **Build output.** Never hand-edit, never include in PRs — it's regenerated by `pnpm build:server` at release time. |

Data lives in `~/.sagax/` (bots, transcripts, per-thread NDJSON event logs, config with keys).

## Tests

The suite is colocated (`server/**/*.test.ts`) and runs with `pnpm test`. Three layers:

- **Unit** — registry, bus, store. Pure in-process, use the fake driver in
  [`server/testing/fake-driver.ts`](server/testing/fake-driver.ts).
- **Driver contract** — [`claude.test.ts`](server/drivers/claude.test.ts) and
  [`codex.test.ts`](server/drivers/codex.test.ts) spawn the scripted fake CLIs in `server/testing/`
  and assert the canonical event stream, argv/env hygiene, interrupts, and the permission broker.
  Failure modes are toggled by env var (`FAKE_CLAUDE_MODE=exit-early`, etc.) — extend those fakes
  rather than mocking `child_process`.
- **API smoke** — [`index.test.ts`](server/index.test.ts) boots the real server against a throwaway
  home directory and exercises the HTTP surface.

House rules for tests:

- **No sleeps.** Wait on the event that proves the behavior (see `server/testing/events.ts`'s
  `recordEvents(...).until(...)`). A test that needs a timeout to pass is wrong.
- **Never touch the real `~/.sagax`.** The setup file points `HOME` at a temp dir; keep it
  that way.
- Fake CLI shebang scripts must be launched through `spawnCli`/`execCli`, which resolve them through
  Node on Windows. Only gate a test when the behavior itself is genuinely platform-specific.

## Adding a provider driver

The SPI in [`server/contracts.ts`](server/contracts.ts) is deliberately small. A driver PR should:

1. Add `server/drivers/<name>.ts` implementing `ProviderDriver` and register it in
   [`builtIn.ts`](server/drivers/builtIn.ts).
2. `decodeConfig` **throws** on invalid config; `create` **rejects** (never throws synchronously) on
   failure — the registry downgrades both to an unavailable shadow instead of crashing the fleet.
   Do not remove or work around that behavior; it's what makes configs forward/backward compatible.
3. Emit only canonical `RuntimeEvent`s carrying your own `driverKind` — the bus drops cross-driver
   events on the floor.
4. A missing/broken CLI must surface as `snapshot() → { state: "unavailable", reason }`, and a
   failed spawn as a failed turn — never a hang, never a crash.
5. Bring a contract test following the fake-CLI pattern (scripted fake process + `recordEvents`).

## Agent-facing control CLIs

Before claiming a server or conversation change works, use the isolated flow
in [`docs/verification/README.md`](docs/verification/README.md). For new CLIs
intended for automation:

- Reuse an existing MCP or API operation; keep the CLI to argument parsing and
  result formatting.
- Mutating commands require an explicit target or an isolated launcher. Never
  silently target the user's live app.
- Return JSON for success and failure, use non-zero exit codes for failure, and
  provide `--help`.
- Errors name the failed action and the next valid step.
- Commands that delete or overwrite data provide `--dry-run`; test that it
  leaves state unchanged.
- Prefer task-level subcommands and add one smoke test for the main workflow.

The verification feature map is intentionally incomplete. Add an entry only
when the shared control surface can exercise it and a permanent test proves it.

## MCP tool schemas

Tool `inputSchema`s travel through every engine's own MCP-to-provider conversion before a model
sees them, and those converters are lossy: composition keywords get flattened, dropped, or pruned
by size-compaction passes (codex only began preserving `oneOf` in mid-2026; others simplify
harder). A model that never saw your schema's branches guesses shapes forever — that is exactly
how chat routine proposals failed in the field hours after 0.1.38 shipped (#544).

- **Never use `oneOf`, `anyOf`, `allOf`, `const`, or `format` in a tool `inputSchema`.** Advertise
  one flat object; put per-variant rules in `description`s. `enum` on plain strings is fine.
- **Coerce before you reject.** Models stringify nested objects, shorten enum values, and vary
  case. If an input has one obvious meaning, accept it and normalize on the wire.
- **Errors must teach.** When you refuse an input, the message states the supported shapes with a
  literal example the model can copy. "Invalid discriminator value" burns a turn; an example
  fixes the next call.
- A schema test should assert the tool surface stays flat
  (see `server/drivers/agents-proxy.test.ts` — it regexp-guards the serialized schema).
- The agents tools live in `server/drivers/agents-catalog.ts`, and their serialized `tools/list`
  is pinned byte for byte and size-budgeted by `server/drivers/agents-catalog-wire.test.ts`.
  After changing one on purpose, run that file once with `UPDATE_AGENTS_CATALOG_GOLDENS=1`,
  review the golden diff, and move its `BUDGET_BASELINE` by hand. Stay under the soft ceiling
  in `agents-catalog-budget.ts` (160_000 bytes, 128 tools). When a profile approaches that
  ceiling, use `SAGAX_CATALOG_GROUPS=1` (or an existing lazy path) rather than shortening
  descriptions only to pass the +2% ratchet (#1703).

## Translations

The app ships in English, French (`fr`) and Brazilian Portuguese (`pt-br`) as the maintained set;
other catalogs under `src/locales/` are community packs. English is the source of truth. When you
change an English string, update `fr.json` and `pt-br.json` and the matching hashes in
`src/locales/source-hashes.json` (the hash records which English text a translation was reviewed
against), then run `pnpm i18n:check`. A locale pack that fell behind falls back to English; never
fix that with a machine draft that nobody read.

## Adding a language

The renderer's strings live in JSON catalogs under `src/locales/`. English
(`src/locales/en.json`) is the source of truth (typing still flows from it). A
language is one file plus a one-line registration, exactly like a provider
driver:

1. Copy `src/locales/en.json` to `src/locales/<code>.json`. Filenames use a
   lowercase BCP-47 tag (`de.json`, `pt-br.json`). Translate the values; keys
   you leave out fall back to English, so partial community packs are fine.
2. Register it in `src/locales/index.ts`.
3. Run `pnpm i18n:check`, then select the language in **Settings → General**.

An authenticated local Claude CLI can produce a first draft; it never runs in
CI and its output still needs human review:

```sh
# Uses the locally logged-in Claude CLI
node scripts/generate-locale.mjs it "Italian"
```

The helper runs the model without repository access, custom instructions, or
write-capable tools. It accepts only one complete JSON object and tracks the
English source hash for each reviewed translation. See
[`docs/localization.md`](docs/localization.md) for the workflow and safety rules.

Only a slice of the UI is extracted so far. Move strings into the catalog
with `t("…")` as you touch components — never in big sweeps, which conflict
with everything.

## Platform rules

- The harness (`server/`) must stay portable Node. Anything macOS-only (TCC, Swift helpers,
  `~/Library` paths) belongs in `electron/` behind a `process.platform === "darwin"` gate.
- Renderer code must consume the desktop capability contract rather than infer support from Electron,
  the user agent, or the presence of a preload bridge. Screen preview, dictation, and local control are
  independent capabilities.
- Test Ubuntu platform claims on a real GNOME session. Xvfb proves packaging and fake-driver orchestration, not
  Wayland portal behavior or real CUA inspection/input delivery.
- Linux local control is enabled only on GNOME/Xorg after explicit opt-in. The owned daemon must start with
  `--no-overlay`: the decorative full-screen Cua cursor surface is not part of the product contract and must never
  sit between the person and their desktop. GNOME/Wayland must clear a legacy durable opt-in, report
  `linux-wayland-seat-safety-blocked`, and never start Cua until it independently passes the real-seat matrix in
  #345. Xvfb proves the overlay-free arguments, lifecycle, and input routing; it does not waive real-seat evidence.
  An unrelated app must remain clickable/typeable before any approved action. Global opt-in plus per-bot
  **This computer** remains mandatory; Linux Auto, full-auto/bypass modes, remembered grants, and cloud approvals
  must never authorize the user's desktop.
- Keep CUA discovery shell-free and pin accepted archive, inner-file, manifest, and driver contracts. Packaged Linux
  builds must prefer their reviewed outside-ASAR runtime and fail closed instead of executing ambient PATH code;
  source/dev builds may use the validated explicit/user-local paths. Never add a runtime downloader/self-updater or
  silently install GNOME extensions. GNOME/Wayland readiness must require its exact compositor/helper/portal health
  contract; never infer it from `WAYLAND_DISPLAY` or XWayland.
- Native release changes must update the checked-in Cua license report/SBOM, preserve MIT/OFL/MPL notices, pass the
  malicious-archive tests, and prove identical hashes in `linux-unpacked`, `.deb`, and AppImage artifacts. AppImage
  must additionally prove post-copy hashing in its private `0700` execution stage; never weaken the general path
  validator to accept a root-owned group-writable SquashFS path when its toolchain emits `0775` rather than `0755`.
- **Never build command strings for a shell.** No `shell: true`, no spawning through `cmd.exe` with
  quoted strings — model names, personas, and MCP config JSON travel through argv, and cmd.exe
  metacharacter expansion is a real injection class. On Windows, resolve `.cmd` shims to their JS
  entry and spawn `process.execPath` instead.
- POSIX-only calls (`process.kill(-pid)`, unix sockets) need a gated Windows equivalent
  (`taskkill /T`, named pipes) — not a silent failure.

## Secrets

API keys are write-only: they land in `~/.sagax/config.json` via `PUT /api/config` and the API
only ever reports `configured` booleans. Keep it that way — no logging keys, no echoing them in
responses or events, no baking them into argv where another local process could read them.

## Where contributions go

Sagax is developed only in `pulsatrixtechnologies` repositories. Open issues and pull requests on
[pulsatrixtechnologies/sagax](https://github.com/pulsatrixtechnologies/sagax) and nowhere else.
**Never open a pull request or issue against the original upstream project or any other
upstream**, and never push there. With the GitHub CLI, always pass
`--repo pulsatrixtechnologies/sagax` so it does not pick a parent repository. Do not add an upstream
remote with push access.

Release artifacts and update metadata go only to this repository's releases. Before distributing a
build, review the application name and identifiers, signing configuration, update metadata, and every
`electron-builder` publish target so none of them points outside `pulsatrixtechnologies`. Keep local
build paths, account names, credentials, private endpoints, and machine-specific configuration out of
commits and screenshots.

## Branches, commits and pull requests

- Work on a feature branch (`feat/...`, `fix/...`, `docs/...`) cut from `origin/main`. Do not push to
  `main`.
- One concern per PR. PRs are **squash merged** by a maintainer, so the PR title becomes the commit
  subject on `main`.
- Commit subjects and PR titles are in English, in the imperative, short ("Play the nudge sound when a
  nudge is received"). Conventional prefixes (`feat:`, `fix:`, `docs:`) are welcome.
- The PR body says what changed, why, what you ran (the gates above), and what a reviewer must
  confirm. Maintainers sometimes put two lines in French for the owner at the top of a body; outside
  contributors do not need to.
- Write prose in plain sentences with commas and periods. **No em dashes or en dashes** in code
  comments, docs, UI strings or commit messages.
- Commits made with an AI assistant end with its `Co-Authored-By:` trailer, and PR bodies made that
  way end with the matching "Generated with" line. Human contributors need no trailer. No DCO
  sign-off is required.
- Do not use `git stash` in shared worktrees, and do not merge your own PR.

## Docs to update with a change

- `AGENTS.md`: a standing rule future contributors must keep, in one or two lines with its date
  and issue, under its domain. Rules only: see "How to add to this file" at its top.
- `docs/code/<domain>.md`: how the code works (files, routes, tests). A description of code goes
  there, never in `AGENTS.md`; the PR and the issue keep the history, so no fix log anywhere.
- `docs/design/ux-reference-grokbot-cursor.md`, section 8: the appearance rules, one section per
  surface.
- Release notes: every release needs `docs/releases/X.Y.Z.md`, French first, then a line that is
  exactly `## English`. The app shows these notes before and after an update. See
  [`docs/releasing.md`](docs/releasing.md). Maintainers write them at release time; mention
  user-visible changes in your PR so they can.
- `README.md` and the relevant page under `docs/` when behavior users see changes.

## Releases and upstream sync

Maintainers cut releases (`pulsa-vX.Y.Z` tags on this repository) following
[`docs/releasing.md`](docs/releasing.md). The tag must land on the squash commit
on `main` (an ancestor of `main`), never on the release branch tip before that
squash. Merging upstream changes into Sagax is a
maintainer task with its own procedure (`AGENTS.md`, and "Upstream sync" in `docs/code/repository.md`: fetch-only
`upstream` remote, a real merge, `scripts/rebrand-upstream.mjs`, nothing ever pushed upstream).
Contributors do not need to do it.

## Security and conduct

Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md), never in a public
issue. Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Contribution licensing

- Sagax is owned by Pulsatrix Technologies inc. Everything written by Pulsatrix Technologies inc.
  is licensed under the [Sagax Public License 1.0](LICENSE). The code that comes from the
  original project stays under the Apache License 2.0, and third-party components keep their own
  licenses. See [LICENSING.md](LICENSING.md).
- **Contributions are welcome, and contributing is free.** The license lets any organization run
  Sagax for free to develop, test and submit contributions, paid staff and automated tests
  included. That permission never covers routine work or work for a customer.
- **Your contribution is accepted under the [Sagax Contributor Agreement](CLA.md).** You keep your
  copyright. Before a merge, Pulsatrix may only read, test and discuss your work, and a refused
  proposal stays entirely yours. At the merge, Pulsatrix receives a broad license to your
  contribution, commercial terms included. Submit only code you wrote or have the right to
  contribute.
- **How you accept the agreement.** The agreement is accepted by a click in your first pull
  request. The tool that records that click is not in place yet. Until it is, ask a maintainer
  for the agreement before you open a PR: outside contributions need the signed agreement before
  they are merged.
- Read "Before your first public commit or signature" in [CLA.md](CLA.md) first: commits and pull
  requests are public, so set an alias and a no-reply address if you want one.
- `business/` holds only code written for Sagax by Pulsatrix Technologies inc. or under the
  contributor agreement: never code from the original project or another outside source. The
  rest of the repository never imports `business/`.
- The cloud seam and the licensing files have code owners; a maintainer review is required there.
- The `enterprise/` directory of the original project is not part of this tree and must not be
  copied into it.

## Contributor program

A contribution can reduce the fee of a customer or reseller agreement, down to zero. Signing the
contributor agreement and contributing never cost anything, and neither credit nor a discount
grants commercial rights. The full text is the
[Sagax Contributor Program](docs/legal/contributor-program.md); when this summary and that text
disagree, that text wins.

The published criteria. Pulsatrix decides whether to award a discount and sets its rate. It
assesses two things:

1. **Value to users.** Show how the work solves a problem, improves reliability or makes Sagax
   easier to use. A critical one-line fix can qualify. Features, documentation and translations
   can qualify too.
2. **Maintenance over time.** Continued usefulness, compatibility checks, updates and responses to
   reported problems count. Stable work can keep its value without new changes.

Related changes are assessed together. The number of pull requests or lines of code is never
scored. Duplicates and fixes for defects created to earn credit do not count. Every refusal or
partial award is explained in writing.

- **One year, in writing.** An award is written into the signed customer or reseller agreement
  for one year.
- **End of a discount.** A discount ends only after written notice. The price goes back up on the
  anniversary of the agreement or 90 days after the notice, whichever is later.
- **Second reading.** A contributor may ask in writing for a second reading by another person at
  Pulsatrix. That person answers with reasons within 15 days, and that answer is final.
- **Credit.** You choose a name, an alias or no public credit. That choice does not affect a
  discount.

## Local gates (no GitHub Actions)

Sagax does not rely on GitHub Actions for review: Actions are not paid for on this repository, so a
red or missing check on a PR carries no weight. The gates run on your machine, and you list what you
ran in the PR body. Never put a result in the PR that you did not run.

- `pnpm typecheck`
- `pnpm lint`
- `pnpm i18n:check`
- `pnpm test:unit` (about 2.5 minutes) and, for server or conversation changes, `pnpm test:e2e`
  (about 11 minutes). `pnpm test:shards` runs both. See `docs/code/repository.md` ("Tests") for the sharded runner.
- `pnpm test:electron` for desktop-shell changes (also `pnpm check:electron`).
- `pnpm build` for anything that touches the UI or the server bundle.

A `pre-push` hook installed by `pnpm install` runs the light gate before a working push: lint,
typecheck, locale catalogs, source terms, and the tests of the changed files (a changed test, and
the tests beside a changed source). It does not run the guard tests, and it writes no OK stamp. The
merge queue's push is a working push, so it runs that same light gate. A rebase that changes no
patch runs lint, typecheck, catalogs and terms only, and leaves no OK stamp. On the whole gate,
tests that directly import a changed file stay under the same 150 s ceiling as the related tests.
A push to `main` or to a `release/*` branch runs the whole gate (`pnpm verify:merge`).
`SAGAX_GATE=merge` still selects that whole gate, and nothing sets it. `pnpm verify:merge` by hand
is that whole gate. `git push --no-verify` skips the hook once; `SAGAX_SKIP_HOOKS=1` skips it for a session.
`SAGAX_GATE_RUNNER` (unset by default) runs the light gate's test files on another machine of yours; see
`scripts/gate-runner.mjs`.

Verify behavior against the isolated fixture described in
[`docs/verification/README.md`](docs/verification/README.md) (`node --experimental-strip-types
scripts/control-omb.ts launch`). It uses a temporary home and a fake engine. **Never test against live
data**: not your own `~/.sagax`, not someone's organization server, not a real Perspicax tenant.

Provider fakes under `server/testing/fake-*.ts` must stay dependency-free: they run as bare
subprocesses and at least one is copied out of the repo by a test, so a relative import from the repo
dies at link time. `server/testing/fakes-self-contained.test.ts` enforces it.

## Before you open the PR

- [ ] `pnpm typecheck` and `pnpm lint` pass
- [ ] `pnpm test:unit` passes (and `pnpm test:e2e` for server changes)
- [ ] Locale changes pass `pnpm i18n:check`, keep `source-hashes.json` in step, and en, fr and pt-br are all updated
- [ ] Verified on the isolated fixture, never on live data
- [ ] `pnpm check:electron` passes for desktop-shell changes
- [ ] Ubuntu packaging changes pass `pnpm package:linux` and `node scripts/verify/release/verify-linux-package.mjs`
- [ ] No em or en dashes, issues and PR target `pulsatrixtechnologies/sagax` only
- [ ] New server behavior has a test; driver changes keep the contract tests green
- [ ] No `dist-server/` churn, no lockfile churn beyond your actual dependency change
- [ ] macOS-only code is platform-gated; nothing breaks the packaged app
- [ ] UI changes include before/after screenshots (PR body or cited docs paths; see docs/pr-assets.md)

By contributing you agree to the contribution terms above and in [CLA.md](CLA.md).

## Moving code out of server/index.ts

The host is being split into modules under `server/host/` (rules in
`server/host/README.md`) and `server/routes/` (`server/routes/README.md`).
Two tests keep it from growing back: `scripts/testing/file-size-ratchet.test.ts`
lists every source file over 1,000 lines and only lets a count go down, and
`scripts/testing/index-route-ratchet.test.ts` counts the route guards left in
index.ts. A move changes no behaviour (review it with
`git diff --color-moved=dimmed-zebra`); a behaviour change is its own PR.
