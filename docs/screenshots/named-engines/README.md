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

The six frames above are the first version of the branch, where Mistral Vibe
joined the Mistral provider. The independent review of #5773 showed that this
moved Mistral from *Paste a key* to *Sign in with your account* and opened its
page on "Set up Mistral Vibe". The review fixes make Mistral Vibe a provider of
its own and keep Mistral a key one step away. "Before" below is the branch as
reviewed, "after" is the branch with the fixes, from the same preview:

| File | What it shows |
| --- | --- |
| `review-add-provider-before-dark.png`, `-light.png` | Add a provider as reviewed: Mistral among the sign-ins, Kiro and Command Code with the key glyph |
| `review-add-provider-after-dark.png`, `-light.png` | with the fixes: Mistral Vibe, Kiro (KI) and Command Code (CC) among the sign-ins, Mistral under Paste a key |
| `review-mistral-provider-before-dark.png`, `-light.png` | Mistral picked in that sheet, as reviewed: its page opens on Set up Mistral Vibe, the key below |
| `review-mistral-provider-after-dark.png`, `-light.png` | Mistral picked with the fixes: the key field, one step |
