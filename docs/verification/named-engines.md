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
| OMP | no card yet (#5792): it is pi with `config.cli: "omp"` | `pi` | `piAgent` | npm `@oh-my-pi/pi-coding-agent` (needs Bun); documented in [custom engines](../custom-engines.md) |
| Devin | no card yet (#5792): one Custom (ACP) instance | `customAcp` instance | `customAcp` | npm `devin`, then `devin acp` as the instance command (run on 2026-11-30, below) |

All three entries are `access: "custom"`: each CLI keeps its own sign-in and its
own model list, so no Sagax provider key pays for a turn. Each is a provider of
its own in Settings → Account → Connected accounts, under *Sign in with your account*: Mistral Vibe
is not folded into the Mistral provider, so Mistral stays under *Paste a key*
and a person who only has a Mistral API key reaches its key field in one step,
as before. None of the three is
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
| Devin (no card yet, #5792) | `devin 3000.15.14` (2026-11-30) | npm package `devin` (per-platform binaries as optional dependencies, no install script), installed with `--ignore-scripts` into a temporary prefix | protocolVersion 1, `loadSession: true`, image and embeddedContext true, MCP http and sse, session capabilities list/delete/close, one authMethod `devin-browser`, `_meta["cognition.ai/midTurnPrompts"]: true` |

The shape of each spawn follows from what the CLI itself advertises: `vibe-acp`
is the ACP server and takes no mode flag (its help lists `-h`, `-v`, `--setup`
only), so `spawnArgs` is empty; `kiro-cli` and `cmd` both answer behind `acp`.
`images` follows `promptCapabilities`, so Kiro is `false` and the other two are
`true`. Model lists come from the CLI over ACP (the same discovery Custom ACP
uses), with one row that leaves the agent's own pick alone.

## Sign-in and keys, checked on 2026-11-30

Each CLI was run with an empty `HOME` and no account:

| Engine | Sign-in check Sagax runs | Signed out | Signed in |
| --- | --- | --- | --- |
| Kiro CLI | `kiro-cli whoami --format json` | `{"account":null}`, exit 1 | with `KIRO_API_KEY` set: `{"accountType":"ApiKey","email":null}`, exit 0 |
| Command Code | `cmd status --json` | `{"authenticated":false,"version":"1.93.5"}`, exit 1 | with `COMMAND_CODE_API_KEY` set: `{"authenticated":true,...}`, exit 0, and `cmd status` names `Source: $COMMAND_CODE_API_KEY` |

Settings reads Kiro and Command Code's CLI status through
`server/drivers/acp/cli-sign-in.ts`. Vibe checks for a nonblank
`MISTRAL_API_KEY` in its environment or in `$VIBE_HOME/.env` (default
`~/.vibe/.env`). The check reports presence, and does not validate an API key
or probe an OS keyring. Solo turns continue to use the CLI's own sign-in.
`COMMAND_CODE_API_KEY` takes precedence over `~/.commandcode/auth.json`;
`CMD_API_KEY` is not read by the Command Code CLI.

ACP drivers keep only their allowlisted provider credentials. The CLI probe,
Claude Code and Codex also strip foreign provider keys, including
`KIRO_API_KEY` and `COMMAND_CODE_API_KEY`.

When scoped access is supplied, the three drivers use the payer's isolated
home. They require a key from the resolved payer and only use an instance key
for an authorized organization key plan (M-20261128-333). The chat and
text-only readers resolve the sign-in notes through the language catalogs.

## What was not verified

No Mistral, Kiro or Command Code account exists on the machine, so no paid turn
ran: what is claimed here is the handshake, the version, the install command and
the sign-in route, not an answered prompt on each vendor's model. No Linux or
Windows run. The three engines are not verified to withhold their own shell and
file tools, so an organization server still refuses their turns with
`409 host_tools` until `scripts/verify/dev/verify-org-host-tools.ts` captures
them. Devin's handshake was run (above) but no Devin account signed in; its
card and OMP's are #5792.

## Automated checks

```sh
pnpm exec vitest run server/drivers/acp/vibe.test.ts server/drivers/acp/kiro.test.ts server/drivers/acp/commandcode.test.ts \
  server/config.test.ts server/runtime/capabilities.test.ts server/engines/engines-self-check.test.ts \
  shared/harness-matrix.test.ts shared/model-provider.test.ts \
  server/drivers/tool-scope-coverage.test.ts \
  src/components/EngineLibrary.test.ts src/components/settings/ProvidersSettings.dom.test.ts
```

The three driver tests use the scripted fake ACP CLI
(`server/testing/fake-acp-cli.ts`) and disposable homes. They check that each
engine is in the catalogue under its own name, shows the install command it was
qualified on, spawns the argv that command implies (empty for `vibe-acp`,
`["acp"]` for Kiro and Command Code), keeps its own credential name on the child,
settles a turn with canonical events, and reports `available` with a working CLI.
The tests cover signed-out status, the isolated payer homes and refusal when a
scoped turn has no authorized key. The Claude Code and Codex tests check that
foreign credentials stay out of their turn environments. The engine matrix guard
(`server/engines/engines-self-check.test.ts`) is what forces the
`engines.lock.json` rows: it names every built-in driver once, as installed, not
preinstalled, or needing no install.

## Screens

`node --experimental-strip-types scripts/verify/dev/verify-engines-ui.ts` boots
its own port (never 5173) with synthetic engine statuses and no real account. The
before and after captures ride the PR body on the media branch, per
[`docs/pr-assets.md`](../pr-assets.md): Settings → Account → Connected accounts → *Add a provider*
offers **Command Code**, **Kiro** and **Mistral Vibe** under *Sign in with your
account* after this change and did not before; **Mistral** stays under *Paste a
key*, its key field one step away. Kiro and Command Code, with no logo here,
show their letters, never the key glyph of a pasted key.
