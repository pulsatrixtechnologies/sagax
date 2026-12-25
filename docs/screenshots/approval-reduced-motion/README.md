# An approval that has just arrived, with reduced motion (#9984)

The real app on the verification server, a short conversation, synthetic data,
French. The person sends, the bot asks for an approval, 3 seconds later:
before (`origin/main`) the card is held over the message bar, over an empty
conversation in a small window; after, it is answered in the thread, where it already was with
motion allowed. Taken by `scripts/capture/approval-arrival.ts`.

Images, all with reduced motion except `motion`:

- 1200 x 750: `before-light-1200.png`, `after-light-1200.png`, `before-dark-1200.png`, `after-dark-1200.png`
- 1440 x 900: `before-light-1440.png`, `after-light-1440.png`, `before-dark-1440.png`, `after-dark-1440.png`
- 390 x 844: `before-light-390.png`, `after-light-390.png`, `before-dark-390.png`, `after-dark-390.png`
- the other layouts: `before-grok-1200.png`, `after-grok-1200.png`, `before-claude-1200.png`, `after-claude-1200.png`, `before-dots-1200.png`, `after-dots-1200.png`
- motion allowed, unchanged: `before-motion-1200.png`, `after-motion-1200.png`, and the Grok layout, where the card already stood in the thread: `after-motion-grok-1200.png`
