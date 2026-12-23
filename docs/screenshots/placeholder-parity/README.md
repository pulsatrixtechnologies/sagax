# Empty composer by preset

Each row compares the same empty chat composer before and after the change.
The headless interface gallery used synthetic data, English, a 1440 by 900
viewport and a 2x pixel scale. The capture used each preset's own skin
(including Pulsatrix Light for Sagax) and cropped to the composer box.

The [design notes](../../design/ux-reference-grokbot-cursor.md#shell-by-window-width-4093-measured-2026-11-12)
measure the reference app's prompt at 40% of the skin ink in light mode and 38% in
dark mode. These match the shared values before #8482. That shared history
does not establish what Claude, Claude Duet or Dots use. Their prompts
keep the same 63% light and 55% dark as Sagax.

| Preset | Mode | Before | After |
| --- | --- | --- | --- |
| Sagax | light | ![Before](before/chat-sagax-light-en.png) | ![After](after/chat-sagax-light-en.png) |
| Sagax | dark | ![Before](before/chat-sagax-dark-en.png) | ![After](after/chat-sagax-dark-en.png) |
| Reference | light | ![Before](before/chat-grok-light-en.png) | ![After](after/chat-grok-light-en.png) |
| Reference | dark | ![Before](before/chat-grok-dark-en.png) | ![After](after/chat-grok-dark-en.png) |
| Claude | light | ![Before](before/chat-claude-light-en.png) | ![After](after/chat-claude-light-en.png) |
| Claude | dark | ![Before](before/chat-claude-dark-en.png) | ![After](after/chat-claude-dark-en.png) |
| Claude Duet | light | ![Before](before/chat-duet-light-en.png) | ![After](after/chat-duet-light-en.png) |
| Claude Duet | dark | ![Before](before/chat-duet-dark-en.png) | ![After](after/chat-duet-dark-en.png) |
| Dots | light | ![Before](before/chat-dots-light-en.png) | ![After](after/chat-dots-light-en.png) |
| Dots | dark | ![Before](before/chat-dots-dark-en.png) | ![After](after/chat-dots-dark-en.png) |
