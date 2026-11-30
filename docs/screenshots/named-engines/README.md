# Named engines captures (#5700)

Visual proof for the branch `feat/named-engines-catalogue` (issue #5700), kept
off the product branch as `docs/pr-assets.md` asks. Every frame comes from
`scripts/verify/dev/verify-engines-ui.ts` driven by a headless browser (Chrome
channel, the preview's own port, never 5173, no window): synthetic engine
statuses, no real account, and no install or sign-in request leaves the preview.
"Before" is `origin/main` with the change stashed, "after" is the same preview
with the change applied.

This folder is `docs/screenshots/named-engines`, and it holds:

| File | What it shows |
| --- | --- |
| `add-provider-before-dark.png` | Settings > Providers > Add a provider on `origin/main`: no Command Code row, no Kiro row |
| `add-provider-after-dark.png` | the same sheet with the change: Command Code and Kiro are offered as engines |
| `add-provider-before-light.png` | the same sheet in the light skin on `origin/main` |
| `add-provider-after-light.png` | the same sheet in the light skin with the change |
| `mistral-provider-before-dark.png` | the Mistral provider page on `origin/main`: the Mistral API only |
| `mistral-provider-after-dark.png` | the same page with the change: Mistral Vibe is listed under its provider |

Mistral Vibe is offered under the provider row it shares with the Mistral API,
which is why its name appears on that page and not as its own row in the sheet.
The provider list itself is byte-identical before and after: nothing was moved or
removed, these three engines were added.
