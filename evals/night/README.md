# Night agent evals (#5654)

Quality suite for Sagax agents: 30 to 50 real tasks, 3 trials each (pass^3),
per engine. Measures final-state success, not the path.

## Status

Harness first. The committed `manifest.json` has three offline seeds so the
runner and pass^k scorer are exercisable without live keys. Grow the task
list toward `targetTasks` (40) from redacted failures (#4830, actionable
retries, compaction, delegation).

## Offline (any machine, including the Mac)

```sh
pnpm eval:night
# or
node --experimental-strip-types evals/night/run-night.ts
pnpm exec vitest run --config evals/vitest.config.ts evals/night/pass-power.test.ts
```

Offline mode never calls a provider. `--live` is refused on a developer Mac.

## Live night pass (Azure build VM only)

Use the Pulsatrix build VM driver. Do not run live on JC's Mac.

```sh
# from the Mac hub, after the branch is on the VM's checkout:
zsh /Users/Workspace/artifacts/build-vm-2026-11-17/px-build-vm.zsh start
# schedule or invoke a job that runs, inside the VM workdir:
#   SAGAX_EVAL_LIVE=1 pnpm eval:night -- --live
# Credentials stay on the VM / Keychain path the gate already uses.
# Collect the JSON under evals/reports/runs/night-*.json from the VM result blob.
```

Exact VM job wiring (`px-job` kind) is a follow-up once the seed suite is
green offline and live instance JSON is in place (same shape as `evals/live/`).

## pass^k

`pass^k` means every one of k trials passed (here k=3). That is stricter than
pass@k. See Anthropic, Demystifying evals for AI agents.

## Layout

| Path | Role |
|---|---|
| `manifest.json` | Task list and target size |
| `types.ts` | Manifest, trial, report shapes |
| `pass-power.ts` | pass^k aggregator |
| `seed-runners.ts` | Offline hermetic seeds |
| `run-night.ts` | CLI |
| `README.md` | This file |
