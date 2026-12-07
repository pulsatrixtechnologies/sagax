# Claude cold-thread prewarm

Tracker leftover under [#1971](https://github.com/pulsatrixtechnologies/sagax/issues/1971).
After #1949 to #2055, the largest remaining overhead on
`pnpm bench:turn-latency` for Claude cold was process boot still paid inside
the measured send.

## What changed

1. `warmOnly` waits until the Claude process is up, then emits
   `[turn-trace] claude-prewarmed`.
2. The turn-latency harness prewarms each cold Claude thread the same way as
   HTTP (#1975) and Grok ACP (#2055), waiting on that step.
3. Correction (2026-12-07): this first waited for `init`, which the real CLI
   prints only once it has a prompt (2.1.332 printed nothing in 10 s without
   one). Only the fake CLI announced it at boot, so in production every warm
   ran to its 120 s cap, and a call's first spoken turn waited for it. The
   warm now asks the control request `mcp_status`, which the real CLI answers
   about 0.2 s after launch with no model call, and the fake CLI prints `init`
   only with a prompt, as the real one does.

## Yardstick

```sh
pnpm bench:turn-latency --engine claude --mode both --turns 8
```

| Metric | Before (this line, no Claude /warm) | After (prewarm + wait for init) |
|---|---:|---:|
| cold overhead_ttft p50 / p95 | 242 / 359 | 81 / 103 |
| cold first_token p50 / p95 | 3442 / 3559 | 681 / 703 |
| warm overhead_ttft p50 / p95 | 84 / 186 | 76 / 95 |

Cold measured turns reused the prewarmed process (cold spawns 0). Engine floor
for those turns is the 600 ms first-token delay only.

## Related reliability

SSE reconnect now flushes the bus text-merge window and the SSE delta
coalescer before honouring `Last-Event-ID`, so in-flight `content.delta` text
is in the replay buffer instead of being dropped mid-window.
