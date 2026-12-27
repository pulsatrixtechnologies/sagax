# Video players and message tools of the conversation

Before is `origin/main`, after is this change (#10166, #10177). French, headless
Chrome, the real conversation on synthetic data. The 390 and 768 px captures
are a touch screen; `mouse768` is the same width with a mouse. Made with
`node scripts/capture/chat-video-tools.mjs --out DIR`.

- Expired link: the main button was black on black: `390-claude-light-expired-before.webp`, `390-claude-light-expired-after.webp`.
- Expired link in dark mode: the light halo is gone: `390-dots-dark-expired-before.webp`, `390-dots-dark-expired-after.webp`.
- Live player: halo gone, the title is readable beside the badge: `390-claude-dark-live-before.webp`, `390-claude-dark-live-after.webp`.
- Live player: the same title, in light mode: `390-grok-light-live-before.webp`, `390-grok-light-live-after.webp`.
- Direct video: halo gone, 44 px controls: `390-dots-dark-video-before.webp`, `390-dots-dark-video-after.webp`.
- Diagram and table tools: 44 px targets, column titles over their values: `390-dots-dark-table-before.webp`, `390-dots-dark-table-after.webp`.
- Voice note: the player stays inside its bubble; the message actions stand under it: `768-dots-dark-voice-before.webp`, `768-dots-dark-voice-after.webp`.
- YouTube card: the title and the transcript button are whole: `768-dots-light-youtube-before.webp`, `768-dots-light-youtube-after.webp`.
- Wide message on a touch screen: the more button is back in the window: `768-sagax-light-table-before.webp`, `768-sagax-light-table-after.webp`.
- The same width with a mouse: the more button is back in the window: `mouse768-dots-dark-table-before.webp`, `mouse768-dots-dark-table-after.webp`.
- Desktop, expired link in dark mode: `1440-sagax-dark-expired-before.webp`, `1440-sagax-dark-expired-after.webp`.
- Desktop, live player: unchanged in light mode: `1440-sagax-light-live-before.webp`, `1440-sagax-light-live-after.webp`.
- Desktop, YouTube card in dark mode: halo gone: `1440-dots-dark-youtube-before.webp`, `1440-dots-dark-youtube-after.webp`.
- Customize: the message actions, the time and the transcript button can be moved or hidden: `1440-sagax-light-customize-before.webp`, `1440-sagax-light-customize-after.webp`.
- The same on a phone: `390-sagax-light-customize-before.webp`, `390-sagax-light-customize-after.webp`.
- Customize, the player's tools on a phone: `390-sagax-light-customize-video-after.webp`.
- Customize, the player's tools on a narrow card: `768-dots-light-customize-video-after.webp`.
- Customize, the player's tools on a desktop: `1440-sagax-dark-customize-video-after.webp`.
- YouTube card on a phone: unchanged player, 44 px actions: `390-sagax-light-youtube-before.webp`, `390-sagax-light-youtube-after.webp`.
