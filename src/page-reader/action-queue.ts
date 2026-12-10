import type { PageActionResult } from "../../shared/page-actions";

function waitForNetwork(delay: number): Promise<void> {
  return new Promise((resolve) => {
    const ready = () => {
      window.removeEventListener("online", ready);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(ready, delay);
    window.addEventListener("online", ready, { once: true });
  });
}

/** A broker retries only the exact intention it took from a person's click.
 * HTTP refusals are final. Retrying a dropped response uses the same key. */
export async function sendPageAction(
  send: () => Promise<PageActionResult>,
  active: () => boolean,
  closed: PageActionResult,
): Promise<PageActionResult> {
  let delay = 1_000;
  while (active()) {
    if (!navigator.onLine) {
      await waitForNetwork(delay);
      continue;
    }
    try {
      const result = await send();
      if (result.state !== "pending") return result;
    } catch (cause) {
      if ((cause as { status?: number })?.status || !(cause instanceof TypeError)) throw cause;
    }
    await waitForNetwork(delay);
    delay = Math.min(delay * 2, 10_000);
  }
  return closed;
}
