# Approval scroll, issue 8500

Headless Chrome, viewport 1440x900, French UI. Each shot is the same pending approval after the thread is scrolled up, with the review pill visible.

- `known-*`: the asking bot is in the store. Always allow stays visible. The default layout (`sagax`) matches before and after.
- `missing-*`: the asking bot is not in the store. Before the fix the middle action is absent. After the fix `Toujours permettre` is visible, with Refuse and Allow once.

Layouts: sagax (default), claude, grok, dots, duet. Light skin daylight, dark skin pulsatrix.

Not a contrast change. No color token was added.
