# Fluidity bench: the work behind each frame

`scripts/perf/fluidity-bench.ts` opens the real shell in a headless Chrome, on
a disposable fixture (fake engine, synthetic bots, a long conversation), and
measures its main interactions. No window is shown and nobody's data is read.

```sh
node --experimental-strip-types scripts/perf/fluidity-bench.ts --out DIR \
  [--build prod|dev] [--rounds 3] [--turns 30] [--layout sagax|claude|grok|dots] \
  [--scheme dark|light] [--scenarios idle,scroll,draft,...]
```

## Why work and not frames per second

A browser without a window ticks at 60 Hz whatever the screen, so its frame
rate cannot say whether the app would hold a 120 Hz display. The bench counts
work: `frameWork` is the CPU time the page's main thread spent for each frame
it produced, to compare with 8.3 ms (`over` counts the frames past it). CPU
time does not include the time a busy machine made the page wait, but a busy
machine is also a slower one: read `load` beside every number, and compare two
versions back to back.

Two counts do not depend on the machine at all, and are the best way to tell
whether a change helped: `styleElements` (elements restyled) and
`forcedLayouts`.

## What each scenario is for

| Key | Interaction |
|---|---|
| `idle` | nobody touches the app for 10 s: `rendererCpuPct`, `graphicsCpuPct`, `graphicsChipPct` should be close to nothing |
| `switch`, `page`, `inbox` | go from one conversation or page to another |
| `scroll` | wheel through a long conversation |
| `hover` | move the pointer down the sidebar |
| `stream` | a long reply arriving word by word |
| `typing`, `draft` | type in an empty message box, and in one that already holds two lines |
| `sidebar`, `menu`, `modal`, `palette`, `panel`, `plus`, `record` | what opens over or beside the conversation |

`--build dev` adds React's own render counts, by component.

## Limits

- Graphics chip time comes from the Apple graphics driver; elsewhere it is
  null.
- The recorder draws every frame while it runs, except in `idle`.
- Desktop windows, real networks and phones are not measured here. For the
  desktop app see [interaction-bench.md](interaction-bench.md).
