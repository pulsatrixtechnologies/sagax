# The waiting run row's server reason (#10599)

A routine run that waits on the person shows its reason after its state. Before
the fix, a known server state read in the server's English whatever the app's
language ("En attente : Waiting for your approval" in a French app); after, the
reason passes through `localizeServerLine`, so the row reads in the app's
language ("En attente : En attente de ton autorisation").

Headless captures of `src/gallery/waiting-run-line.html`, in French, the light
skin, at 390 and 1440 px (2x):

| | Before (English reason) | After (localized line) |
|---|---|---|
| 390 | `before-390-fr-light.png` | `after-390-fr-light.png` |
| 1440 | `before-1440-fr-light.png` | `after-1440-fr-light.png` |