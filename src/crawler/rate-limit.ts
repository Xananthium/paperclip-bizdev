/** Per-domain politeness gate, shared across the worker's concurrency pool:
 * consecutive fetches to one domain wait crawlDelayMs (+ jitter) apart,
 * regardless of which job requested them. */
const lastFetchAt = new Map<string, number>();
const waiting = new Map<string, Promise<void>>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function acquireDomainSlot(
  domain: string,
  crawlDelayMs: number,
): Promise<void> {
  // Serialize per-domain acquisitions so parallel jobs queue up politely.
  const prev = waiting.get(domain) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => (release = resolve));
  waiting.set(domain, prev.then(() => current));

  await prev;
  const last = lastFetchAt.get(domain) ?? 0;
  const jitter = Math.floor(Math.random() * 500);
  const waitMs = Math.max(0, last + crawlDelayMs + jitter - Date.now());
  if (waitMs > 0) await sleep(waitMs);
  lastFetchAt.set(domain, Date.now());
  release();
}
