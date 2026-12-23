# Plan: Local environments

Done. See [#410](https://github.com/pulsatrixtechnologies/sagax/pull/410).

**Status.** Implemented (Oct 2026). Named local environments let one desktop
installation restart onto several isolated data directories, one active at a
time: a name and a folder per environment, a lease hand-over with health probe
on switch, and a boot fallback when the target is unhealthy. Full design:
[2026-10-07 local environments design](../superpowers/specs/2026-10-07-local-environments-design.md).
Manual checks: [verification recipe](../verification/local-environments.md).