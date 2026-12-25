# Settings > Usage, before and after #9735

Coming back to Settings > Usage now reads the plan limits again at once, instead
of waiting for the next 120s polling cycle. That is a read, not a drawing
change, so the screen is byte-for-byte the same on both sides.

Captured headless with the repository's own script, no window:

```
node scripts/capture/usage-page.mjs --out <dir> --prefix before|after \
  --modes one --langs en --widths 1280
```

`before/` comes from `origin/main`, `after/` from the change. Each pair is the
same page in the same skin at the same width, so the comparison is exact.

| before | after |
|---|---|
| `before/before-usage-one-en-dark-1280.png` | `after/after-usage-one-en-dark-1280.png` |
| `before/before-usage-one-en-light-1280.png` | `after/after-usage-one-en-light-1280.png` |

`before-neighbour-models-*` and `after-neighbour-models-*` are the neighbouring
Models page, shot by the same run as a control:

- `before/before-neighbour-models-en-dark-1280.png`
- `before/before-neighbour-models-en-light-1280.png`
- `after/after-neighbour-models-en-dark-1280.png`
- `after/after-neighbour-models-en-light-1280.png`

The read on return is covered by `src/components/PlanUsage.visibility.test.ts`,
which counts the requests the page sends.