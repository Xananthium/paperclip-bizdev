/** Pipeline state machine. Deterministic: each stage's completion enqueues
 * the next; guards stop the flow (low score, no sendable contact, missing
 * approval). AI never controls these transitions. */
import type { JobType } from "@/db/schema";

export const DEFAULT_NEXT: Record<JobType, JobType | null> = {
  discover_schools: "crawl_site",
  // No linear successor: the daily sweep fans out by enqueuing a crawl per
  // inserted school itself, and its only other "next" is its own reschedule.
  daily_discovery: null,
  crawl_site: "detect_signals",
  detect_signals: "discover_contacts",
  discover_contacts: "score_lead",
  score_lead: "build_summary",
  build_summary: "draft_email",
  // draft_email ends the automated flow: a human must approve in the UI
  // before send_email is ever enqueued.
  draft_email: null,
  send_email: "track_followup",
  track_followup: null,
};
