# Named engines: Mistral Vibe, Kiro CLI, Command Code

Issue #5700 asked for the three engine names a person could read on a vendor's
site and not find in Settings (D-20261115-055), and for a written answer on the
two names that stay on a generic path. Each name got one of the two answers the
issue allowed: an engine entry with a real install path, or a sentence saying
why there is no entry.

| Name | Answer | Engine id | Driver | Install path |
| --- | --- | --- | --- | --- |
| Mistral Vibe | engine entry | `vibe` | `vibeAgent` | `curl -LsSf https://mistral.ai/vibe/install.sh \| bash`, PyPI `mistral-vibe` on Windows, or the release binary |
| Kiro CLI | engine entry | `kiro` | `kiroAgent` | `curl -fsSL https://cli.kiro.dev/install \| bash` (macOS, Linux), Kiro's download page on Windows |
| Command Code | engine entry | `commandCode` | `commandCodeAgent` | `npm install -g command-code`, run by the app itself when npm is on PATH |
| OMP | no card: it is pi with `config.cli: "omp"` | `pi` | `piAgent` | its own installer; documented in [custom engines](../custom-engines.md) |
| Devin | no card: no install path was qualified | `customAcp` instance | `customAcp` | `devin acp` as the instance command |

All three entries are `access: "custom"`: each CLI keeps its own sign-in and its
own model list, so no Sagax provider key pays for a turn. None of the three is
in `engines.lock.json` as preinstalled, so a server image does not carry them;
Settings shows the vendor's command, and Command Code additionally installs
itself through the app's npm path (`server/engines/engine-install.ts`).

## What was verified on 2026-11-29

Each CLI was downloaded, hashed, started, and asked the ACP handshake Sagax
depends on. The facts in each driver's header comment come from those runs.

| Engine | Version checked | Source and SHA-256 | `initialize` answered |
| --- | --- | --- | --- |
| Mistral Vibe | `vibe-acp 3.1.4` | release archive `vibe-acp-darwin-aarch64-3.1.4`, `4492735d66b615cb321e19e762199df957744ff9f8e7cccaf39fbebd55cad8a0` | protocolVersion 1, `loadSession: true`, `promptCapabilities` image and embeddedContext true, session capabilities list/fork/close, one authMethod `browser-auth` |
| Kiro CLI | `kiro-cli 3.6.2` | release archive `kirocli-universal-darwin.tar.gz`, `d752571286636c5f69a6115d39c92e3ffb83ce91a6f6061ef19e12f280b50c21` | protocolVersion 1, `loadSession: false`, image and embeddedContext false, no session capabilities, one authMethod `kiro-login`; a signed-out CLI writes `Set the KIRO_API_KEY environment variable or run kiro-cli login` |
| Command Code | `cmd 1.93.5` | npm package `command-code`, installed with `npm install -g command-code` | protocolVersion 1, `loadSession: true`, image and embeddedContext true, MCP capability http, session capabilities list/resume/close, one authMethod `command-code-cli` |

The shape of each spawn follows from what the CLI itself advertises: `vibe-acp`
is the ACP server and takes no mode flag (its help lists `-h`, `-v`, `--setup`
only), so `spawnArgs` is empty; `kiro-cli` and `cmd` both answer behind `acp`.
`images` follows `promptCapabilities`, so Kiro is `false` and the other two are
`true`. Model lists come from the CLI over ACP (the same discovery Custom ACP
uses), with one row that leaves the agent's own pick alone.

## What was not verified

No Mistral, Kiro or Command Code account exists on the machine, so no paid turn
ran: what is claimed here is the handshake, the version, the install command and
the sign-in route, not an answered prompt on each vendor's model. No Linux or
Windows run. The three engines are not verified to withhold their own shell and
file tools, so an organization server still refuses their turns with
`409 host_tools` until `scripts/verify/dev/verify-org-host-tools.ts` captures
them. Devin was not downloaded: its name is accepted (D-20261115-055) and its
route is the generic ACP recipe, and that is what the matrix and the custom
engines doc say.

## Automated checks

```sh
pnpm exec vitest run server/drivers/acp/vibe.test.ts server/drivers/acp/kiro.test.ts server/drivers/acp/commandcode.test.ts \
  server/config.test.ts server/runtime/capabilities.test.ts server/engines/engines-self-check.test.ts \
  shared/harness-matrix.test.ts shared/model-provider.test.ts shared/tool-scope-coverage.test.ts \
  src/components/EngineLibrary.test.ts src/components/settings/ProvidersSettings.dom.test.ts
```

The three driver tests use the scripted fake ACP CLI
(`server/testing/fake-acp-cli.ts`) and disposable homes. They check that each
engine is in the catalogue under its own name, shows the install command it was
qualified on, spawns the argv that command implies (empty for `vibe-acp`,
`["acp"]` for Kiro and Command Code), keeps its own credential name on the child,
settles a turn with canonical events, and reports `available` with a working CLI
and no sign-in of its own. The engine matrix guard
(`server/engines/engines-self-check.test.ts`) is what forces the
`engines.lock.json` rows: it names every built-in driver once, as installed, not
preinstalled, or needing no install.

## Screens

`node --experimental-strip-types scripts/verify/dev/verify-engines-ui.ts` boots
its own port (never 5173) with synthetic engine statuses and no real account. The
before and after captures ride the PR body on the media branch, per
[`docs/pr-assets.md`](../pr-assets.md): Settings → Providers → *Add a provider*
offers **Command Code** and **Kiro** after this change and did not before, and
the Mistral provider page names **Mistral Vibe** (Mistral Vibe is offered under
the provider it shares with the Mistral API, so its name only appears on that
page).
