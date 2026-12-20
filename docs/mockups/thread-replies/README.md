# Replies to a single result

Gallery study for [#8698](https://github.com/pulsatrixtechnologies/sagax/issues/8698). Compare the same sales correction in each row. Look for the inventory question between the result and its correction in Current. It belongs to the main conversation.

| View at 1440 x 900 | Light | Dark |
| --- | --- | --- |
| Current | ![Inline quote](current-1440-light.png) | ![Inline quote](current-1440-dark.png) |
| A. Focus on the result | ![Named reply view](a-1440-light.png) | ![Named reply view](a-1440-dark.png) |
| B. Keep context and controls | ![Context and model](b-1440-light.png) | ![Context and model](b-1440-dark.png) |
| C. Filter the chat | ![Minimal reply view](c-1440-light.png) | ![Minimal reply view](c-1440-dark.png) |

## Evidence and limits

The [public messaging guide](https://docs.grok.com/grok-bot/chat-and-collaboration#use-threads-and-reactions) describes feedback grouped around one result or approval request. This keeps the main conversation focused and preserves decision context. A reaction acknowledges the message. Write a reply to change instructions. Approval decisions stay on the approval card.

**Unverified** in the guide are the exact trigger, opening location, dimensions, header, order, reply count, composer controls and return path. The issue asks for Reply to open the related exchange. All three studies interpret that as a view inside the existing chat column. Each shows the original result, its reaction and four subsequent messages. The approval case would use the original approval card in the same position.

## Choices and work required

- **Current.** The shared Reply action sets a message reference. ChatView renders the quoted result with the correction in the main transcript. The inventory exchange remains between them.
- **A.** Closest to the documented focus on one result. A short topic and count orient the reader. Build a scoped message view, count and return action that restores the previous scroll position.
- **B.** Keep A's grouping and add direct access to the Sagax model picker with a separate preview of the latest main conversation update. Both additions are design choices. Wire the existing picker to the conversation and refresh the preview independently of replies.
- **C.** Keep the documented grouping with just a Replies label and a way back. Filter the existing message list around the selected result and reuse the composer. No generated title, counter or preview.

All three would need to associate follow-ups with the original message, route the draft to that context and keep those replies out of the main list. The gallery uses static fixtures to illustrate the open state. The Conversation link returns to the current baseline for comparison. No behavior or layout preset changes ship here.

## Reproduce

Run `node scripts/capture/thread-replies-mockups.mjs` from the repository root. The gallery mounts AppSidebar, LayoutFrame and ChatView with synthetic data and the reference light and dark skins. The script uses headless Chrome and records the eight results in `capture.json`.
