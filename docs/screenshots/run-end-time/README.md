# Run end time (#9862)

The time a bot run finished, once per run, in the person's local time. Before: a
message bar shows its own time only on hover or on a touch screen, and nothing
marks when a run ended. After: the message that closes a settled run keeps its
bar in sight, so its time reads as the run's end time, and a run that ends on a
step or a card shows the time under that row, hidden and moved with its
customize zone. One time per run ("7:34 AM" under the first run, "7:47 AM"
under the second), desktop and mobile.

Captured headless (Playwright, Chrome) from the turn-fold gallery scene.