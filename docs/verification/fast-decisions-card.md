# The Fast decisions card: the name once, the Coming soon rows on the rules

#8178: the card said its name twice in a row, once as the heading above the
card and once as the master row's label, and its three "Coming soon" rows
drew outside the rules (no hairline between them, wider spacing than the rows
beside them). The heading names the card; the row names the switch, and the
switch keeps the name for screen readers. The Coming soon rows are rows of
the card now, like the job switches beside them.

Reproduce (headless, no window opens; `--tag before` to shoot the card as it
was on `main` before the fix):

```sh
node scripts/capture/fast-decisions-card.mjs
```

The captures, light and dark, before and after, beside the neighbouring
card:

[before, light](assets/fast-decisions-card/fast-decisions-before-light.png),
[before, dark](assets/fast-decisions-card/fast-decisions-before-dark.png),
[after, light](assets/fast-decisions-card/fast-decisions-after-light.png),
[after, dark](assets/fast-decisions-card/fast-decisions-after-dark.png).

Tests: `src/components/DecisionModelSettings.test.ts` (the two #8178 cases).

## The iPad card

The iPad card (`DesktopDecisionModelSettings` in
`ios/App/Desktop/DesktopSettingsSections.swift`) drew the same rows outside
the rules: their own top hairline (`theme.hairline` at 0.4) and
`.padding(.vertical, 8)`, while the job rows above them draw no rule and
`.padding(.bottom, 8)`. The Coming soon rows now carry the job rows' rules
and spacing, like the web card; the badge and the dimming stay.

Test: `ios/Tests/CompanionCoreTests/FastDecisionsCardIPadTests.swift` (the
Coming soon rows share the job rows' rules and spacing, read from the view
source). A pixel capture of the iPad card needs the simulator (the parity UI
tests are the path for one); the gate runs the suites above, not the
simulator, so no iPad capture is attached here.