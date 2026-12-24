# Block tools on a touch screen (#10175, PR #10541)

Before/after screens of the code and table tools of a chat block on a touch
screen, captured headless with `scripts/capture/block-tools-touch-10175.mjs`
at 390 px and 1440 px, four layouts (sagax, claude, grok, dots), light and
dark. `before/` is the PR branch with `src/styles.css` reset to `origin/main`;
`after/` is the PR branch as-is. Only the grok layout reveals block tools, so
its shots carry the change; the others show the same conversation without the
tools row.

Each folder's `capture.json` is the machine reading: `toolsOpacity` is 0 with
main's CSS and 1 with the fix, at both widths.