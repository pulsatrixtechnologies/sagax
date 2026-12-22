# Activity row opens what it is about (#9867)

Clicking a row in the Activity panel now opens its target: a file activity
(a Write or Edit that named its files) opens that file with this computer's
default app; a row about an ongoing conversation opens that conversation.

The change is interaction-only, so the screen looks the same before and
after: `chat-before.png` (main) and `chat-after.png` (this change) show the
chat layout captured headless with the repository's own capture script. Both
gestures are covered by `src/components/ActivityPanel.jump.dom.test.ts`.