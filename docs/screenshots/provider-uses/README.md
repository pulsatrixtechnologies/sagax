# Provider uses (#5947, part of #5742)

Settings > Providers in French, headless Chrome, with a demo computer that
announces a chat model (Demo Flash), an image model (Demo Image) and a voice
model (Demo Voice): gallery `src/gallery/settings-pages.html` with
`providers=1&computer=media`, `scripts/capture/settings-pages.mjs --lang fr
--sections providers`.

- `providers-computer-before-{dark,light}.png`: main, the line says the models only.
- `providers-computer-after-{dark,light}.png`: the line also says what the
  computer offers, « Images · Voix · Écoute ».
  Shot again after the review: the line now reads `uses` off the served
  provider list (GET /api/me/providers/catalog), same words.
- `providers-advanced-xai-{before,after}-{dark,light}.png` (review of #5948):
  the SpaceXSI page, Advanced opened, gallery `providers=1&subPage=providers.provider:xai`.
  Before (main): the Grok sign-in says who pays only. After: it also says what
  it does besides chat, read off the served list, « Images · Voix · Écoute ·
  Appels » (calls are xAI's alone until the calls lot).
