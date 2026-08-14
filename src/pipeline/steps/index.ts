import type { JobType } from "@/db/schema";
import type { Job } from "@/worker/queue";
import { discoverSchools } from "./discover-schools";
import { dailyDiscoveryStep } from "./daily-discovery";
import { crawlSiteStep } from "./crawl-site";
import { detectSignalsStep } from "./detect-signals";
import { discoverContactsStep } from "./discover-contacts";
import { scoreLeadStep } from "./score-lead";
import { buildSummaryStep } from "./build-summary";
import { draftEmailStep } from "./draft-email";
import { sendEmailStep } from "./send-email";
import { trackFollowupStep } from "./track-followup";
import { protectionSweepStep } from "./protection-sweep";
import { eventRescoreStep } from "./event-rescore";
import { refreshResearchStep } from "./refresh-research";
import { insightsRollupStep } from "./insights-rollup";
import { insightsExportStep } from "./insights-export";
import { insightsDispatchStep } from "./insights-dispatch";

// Partial: src/worker/index.ts already null-checks the lookup and fails the
// job with "no handler for job type" when one is missing, so a JobType with
// no wired-up step is a safe, already-anticipated case.
export const stepHandlers: Partial<Record<JobType, (job: Job) => Promise<void>>> = {
  discover_schools: discoverSchools,
  daily_discovery: dailyDiscoveryStep,
  crawl_site: crawlSiteStep,
  detect_signals: detectSignalsStep,
  discover_contacts: discoverContactsStep,
  score_lead: scoreLeadStep,
  build_summary: buildSummaryStep,
  draft_email: draftEmailStep,
  send_email: sendEmailStep,
  track_followup: trackFollowupStep,
  protection_sweep: protectionSweepStep,
  event_rescore: eventRescoreStep,
  refresh_research: refreshResearchStep,
  insights_rollup: insightsRollupStep,
  insights_export: insightsExportStep,
  insights_schedule_dispatch: insightsDispatchStep,
};
