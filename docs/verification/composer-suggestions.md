# Follow-up suggestions in the message box

M-20261216-012, lot L2b. One personal switch, off by default: "Show follow-up
suggestions in the message box" (Settings > Appearance > Conversations). Off,
nothing changes: the chips stay under the reply and Tab sends the first, as
today. On (D-20261216-035, D-20261216-036), the chips leave the conversation
and the empty box shows the first suggestion in grey with the "1/3" counter
and the arrows; Tab or a click puts it in the box as the person's draft,
caret at the end, never sends; Enter sends. The Appearance row shows only
once the behaviour is delivered: `src/lib/personalize-preferences.ts` carries
`wired: true` for this entry.

`src/components/Composer.tsx-parts/ComposerSuggestion.tsx` draws the
suggestion and registers the fill and the hide for `useComposerKeyDown`; the
conversation (`ChatViewShell`), the room (`GroupRoomTranscriptPane`) and the
box read the same messages and the same unavailability
(`followUpBoxChoices`, `followUpUnavailable` in `src/lib/follow-up-composer.tsx`).
The chips in `WidgetSuggestions` leave the conversation while the switch is on.

## The captures

Headless, the real ChatView (`src/gallery/composer-suggestions.tsx`), in the
light and the dark skin, French and English, beside the chosen reference
mockup (E3 A, D-20261216-035). The scene's `?off=1` draws today's chips.

| Reference mockup, light | In the box, light (switch on) |
| --- | --- |
| ![Reference mockup, light, English](assets/composer-suggestions/reference-mockup-light-en.png) | ![Suggestion in the box, light, English](assets/composer-suggestions/suggestion-in-box-after-light-en.png) |
| ![Reference mockup, light, French](assets/composer-suggestions/reference-mockup-light-fr.png) | ![Suggestion in the box, light, French](assets/composer-suggestions/suggestion-in-box-after-light-fr.png) |

| Reference mockup, dark | In the box, dark (switch on) |
| --- | --- |
| ![Reference mockup, dark, English](assets/composer-suggestions/reference-mockup-dark-en.png) | ![Suggestion in the box, dark, English](assets/composer-suggestions/suggestion-in-box-after-dark-en.png) |
| ![Reference mockup, dark, French](assets/composer-suggestions/reference-mockup-dark-fr.png) | ![Suggestion in the box, dark, French](assets/composer-suggestions/suggestion-in-box-after-dark-fr.png) |

Switch off, the conversation keeps today's chips and placeholder:

| Before, light | Before, dark |
| --- | --- |
| ![Chips under the reply, light, English](assets/composer-suggestions/suggestion-in-box-before-light-en.png) | ![Chips under the reply, dark, English](assets/composer-suggestions/suggestion-in-box-before-dark-en.png) |

The captures come from the scene with
`node scripts/capture/composer-suggestions.mjs --out docs/verification/assets/composer-suggestions --port 5417`.
The scenes are fixtures with a synthetic view, so the captures qualify the
drawn box and chips, not a live screen capture session.

## Checks

```sh
pnpm exec vitest run src/components/Composer.tsx-parts/ComposerSuggestion.dom.test.ts \
  src/components/Composer.tsx-parts/useComposerKeyDown.dom.test.ts \
  src/lib/follow-up-composer.test.ts src/components/ChatView.tsx-parts/MessagesListItem.test.ts
```

The component tests cover the switch off (chips stay, nothing in the box),
on (no chips in the conversation, the grey suggestion with its counter, the
arrows stepping and stopping, the click and Tab filling without sending, a
typed letter hiding it and emptying the box bringing it back, an approval
hiding it, nothing after the person's own message, Escape hiding it for that
reply and a newer reply showing again). The keydown tests cover Escape: a
shown suggestion hides instead of stopping the turn; a box that shows none
keeps Escape's old jobs.