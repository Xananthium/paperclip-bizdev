"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";

interface ActivityEvent {
  id: string;
  type: string;
  message: string;
  meta: Record<string, unknown>;
  schoolId: string | null;
  leadId: string | null;
  schoolName: string | null;
  createdAt: string;
}

const TYPE_STYLE: Record<string, { icon: string; color: string }> = {
  pipeline_kicked: { icon: "🏁", color: "text-primary-hi" },
  feed_swept: { icon: "📡", color: "text-primary-hi" },
  crawl_started: { icon: "🛰", color: "text-primary-hi" },
  page_fetched: { icon: "·", color: "text-muted" },
  crawl_finished: { icon: "✓", color: "text-teal" },
  crawl_failed: { icon: "✕", color: "text-danger" },
  signal_detected: { icon: "⚡", color: "text-teal" },
  contact_found: { icon: "👤", color: "text-amber" },
  needle_decision: { icon: "🧭", color: "text-magenta" },
  lead_scored: { icon: "▮", color: "text-amber" },
  summary_built: { icon: "≡", color: "text-muted" },
  draft_created: { icon: "✉", color: "text-magenta" },
  email_sent: { icon: "➤", color: "text-teal" },
  email_opened: { icon: "👁", color: "text-teal" },
  email_replied: { icon: "↩", color: "text-teal" },
  unsubscribed: { icon: "⛔", color: "text-danger" },
  insight_report_ready: { icon: "📊", color: "text-primary-hi" },
  insight_alert_triggered: { icon: "🔔", color: "text-amber" },
};

export function ActivityFeed({
  schoolId,
  compact = false,
  accountNoun = "school",
}: {
  schoolId?: string;
  compact?: boolean;
  /** Lowercase singular for the empty state ("school", "client"). */
  accountNoun?: string;
}) {
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [paused, setPaused] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const lastIdRef = useRef<string | null>(null);
  const seenRef = useRef<Set<string>>(new Set());
  const inFlightRef = useRef(false);
  const boxRef = useRef<HTMLDivElement>(null);

  const poll = useCallback(async () => {
    // Guard against overlapping polls (StrictMode double-effects, slow
    // networks) — without this the feed shows duplicate rows.
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const params = new URLSearchParams();
    if (lastIdRef.current) params.set("after", lastIdRef.current);
    if (schoolId) params.set("schoolId", schoolId);
    try {
      const res = await fetch(`/api/activity?${params}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as { events: ActivityEvent[] };
      const fresh = data.events.filter((e) => !seenRef.current.has(e.id));
      if (fresh.length > 0) {
        for (const e of fresh) seenRef.current.add(e.id);
        lastIdRef.current = fresh[fresh.length - 1].id;
        setEvents((prev) => [...prev, ...fresh].slice(-300));
        // pin to bottom like a terminal
        requestAnimationFrame(() => {
          boxRef.current?.scrollTo({ top: boxRef.current.scrollHeight });
        });
      }
      setLoaded(true);
    } catch {
      // transient network errors — next tick retries
    } finally {
      inFlightRef.current = false;
    }
  }, [schoolId]);

  useEffect(() => {
    poll();
    const timer = setInterval(() => {
      if (!paused) poll();
    }, 2000);
    return () => clearInterval(timer);
  }, [poll, paused]);

  return (
    <div className="overflow-hidden rounded-xl border border-edge bg-surface">
      <div className="speedline flex items-center justify-between border-b border-edge px-4 py-2">
        <div className="flex items-center gap-2 text-sm">
          <span className="live-dot inline-block h-2 w-2 rounded-full bg-teal" />
          <span className="font-medium">Live activity</span>
        </div>
        <button
          onClick={() => setPaused((p) => !p)}
          className="rounded-md border border-edge px-2 py-0.5 text-xs text-muted hover:bg-raised"
        >
          {paused ? "▶ Resume" : "⏸ Pause"}
        </button>
      </div>
      <div
        ref={boxRef}
        className={`${compact ? "max-h-64" : "max-h-[32rem]"} space-y-0.5 overflow-y-auto p-3 font-mono text-[13px] leading-6`}
      >
        {events.map((e) => {
          const style = TYPE_STYLE[e.type] ?? { icon: "·", color: "text-muted" };
          return (
            <div key={e.id} className="feed-in flex gap-2">
              {/* wide enough for "06:00 AM" in 13px mono — w-14 wrapped the
                  meridiem onto its own line */}
              <span className="w-[4.6rem] shrink-0 whitespace-nowrap text-muted/70">
                {new Date(e.createdAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
              <span className={`w-4 shrink-0 text-center ${style.color}`}>{style.icon}</span>
              <span className="min-w-0 flex-1 text-ink/85">
                {e.message}
                {e.type === "needle_decision" && (
                  <span
                    className={`ml-2 rounded px-1.5 py-0.5 text-[10px] uppercase tracking-wide ${
                      (e.meta as { viaAI?: boolean }).viaAI
                        ? "bg-magenta/15 text-magenta"
                        : "bg-raised text-muted"
                    }`}
                  >
                    {(e.meta as { viaAI?: boolean }).viaAI ? "via AI" : "fallback"}
                  </span>
                )}
                {!schoolId && e.leadId && (
                  <Link href={`/leads/${e.leadId}`} className="ml-2 text-primary-hi hover:underline">
                    open
                  </Link>
                )}
              </span>
            </div>
          );
        })}
        {loaded && events.length === 0 && (
          <p className="py-8 text-center text-muted/70">
            Quiet out there. Research a {accountNoun} to see the engine work.
          </p>
        )}
      </div>
    </div>
  );
}
