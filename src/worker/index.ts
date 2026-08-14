import "../env";
/** The Paperclip worker: long-lived process that drains the Postgres job
 * queue with a small concurrency pool (crawl politeness is additionally
 * enforced per-domain inside the crawler), reaps stale locks, and runs the
 * reply poller on an interval. */
import { claimJob, completeJob, failJob, reapStaleJobs } from "./queue";
import { pollRepliesOnce } from "./reply-poller";
import { stepHandlers } from "@/pipeline/steps";
import { ensureInsightsChains } from "@/pipeline/steps/insights-rollup";

const POOL_SIZE = 4;
const IDLE_WAIT_MS = 2000;
const REAP_INTERVAL_MS = 60_000;
const POLL_INTERVAL_MS = 5 * 60_000;

let shuttingDown = false;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function workerLoop(slot: number): Promise<void> {
  while (!shuttingDown) {
    const job = await claimJob();
    if (!job) {
      await sleep(IDLE_WAIT_MS + Math.random() * 500);
      continue;
    }
    const handler = stepHandlers[job.type];
    if (!handler) {
      await failJob(job, new Error(`no handler for job type ${job.type}`));
      continue;
    }
    const started = Date.now();
    try {
      await handler(job);
      await completeJob(job.id);
      console.log(
        `[worker:${slot}] ${job.type} done in ${Math.round((Date.now() - started) / 1000)}s`,
      );
    } catch (err) {
      console.error(`[worker:${slot}] ${job.type} failed:`, err);
      await failJob(job, err);
    }
  }
}

async function main() {
  console.log(`[worker] starting pool of ${POOL_SIZE}`);

  // One pending rollup link per insights-enabled tenant (idempotent —
  // dedupe swallows duplicates). Soft-fail: a broken boot hook must not
  // stop the whole worker.
  ensureInsightsChains().catch((err) =>
    console.error("[worker] ensureInsightsChains failed:", err),
  );

  const reapTimer = setInterval(() => {
    reapStaleJobs()
      .then((n) => n > 0 && console.log(`[worker] reaped ${n} stale jobs`))
      .catch((err) => console.error("[worker] reap failed:", err));
  }, REAP_INTERVAL_MS);

  const pollTimer = setInterval(() => {
    pollRepliesOnce().catch((err) =>
      console.error("[worker] reply poll failed:", err),
    );
  }, POLL_INTERVAL_MS);
  // One poll shortly after boot so a restart doesn't delay reply detection.
  setTimeout(() => {
    pollRepliesOnce().catch(() => {});
  }, 10_000);

  const stop = () => {
    console.log("[worker] shutting down…");
    shuttingDown = true;
    clearInterval(reapTimer);
    clearInterval(pollTimer);
    setTimeout(() => process.exit(0), 3000);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  await Promise.all(
    Array.from({ length: POOL_SIZE }, (_, i) => workerLoop(i + 1)),
  );
}

main().catch((err) => {
  console.error("[worker] fatal:", err);
  process.exit(1);
});
