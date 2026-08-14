"use client";
/** Schedules + alerts management. Owner-only mutations (the API enforces
 * it; the UI says so). Delivery is link-only and respects the instance
 * sending switch — the activity feed always gets the event regardless. */
import { useEffect, useState } from "react";

interface Schedule {
  id: string;
  targetId: string;
  cadence: string;
  hourLocal: number;
  weekday: number | null;
  dayOfMonth: number | null;
  recipients: string[];
  enabled: boolean;
  lastRunAt: string | null;
  nextRunAt: string;
}
interface Alert {
  id: string;
  name: string;
  metricKey: string;
  comparator: string;
  threshold: string;
  cooldownHours: number;
  enabled: boolean;
  lastValue: string | null;
  lastTriggeredAt: string | null;
}
interface ReportOption {
  id: string;
  name: string;
}
interface MetricOption {
  key: string;
  label: string;
  alertable: boolean;
  format: string;
}

const inputCls =
  "rounded-md border border-edge bg-raised px-2 py-1.5 text-sm text-ink focus:outline-none";

export function ScheduledManager({ isOwner }: { isOwner: boolean }) {
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [reports, setReports] = useState<ReportOption[]>([]);
  const [metrics, setMetrics] = useState<MetricOption[]>([]);
  const [error, setError] = useState<string | null>(null);

  const [newSchedule, setNewSchedule] = useState({ targetId: "", cadence: "weekly", hourLocal: 8, weekday: 1, dayOfMonth: 1, recipients: "" });
  const [newAlert, setNewAlert] = useState({ name: "", metricKey: "bounce_rate", comparator: "gte", threshold: "0.05", windowPeriod: "last_7d", notifyEmails: "" });

  async function refresh() {
    const [s, a, r, c] = await Promise.all([
      fetch("/api/insights/subscriptions").then((x) => x.json()),
      fetch("/api/insights/alerts").then((x) => x.json()),
      fetch("/api/insights/reports").then((x) => x.json()),
      fetch("/api/insights/catalog").then((x) => x.json()),
    ]);
    setSchedules(s.schedules ?? []);
    setAlerts(a.alerts ?? []);
    setReports((r.reports ?? []).map((x: { id: string; name: string }) => ({ id: x.id, name: x.name })));
    setMetrics((c.metrics ?? []).filter((m: MetricOption) => m.alertable));
  }
  useEffect(() => {
    refresh().catch(() => setError("Couldn't load — reload the page."));
  }, []);

  async function post(url: string, body: unknown, method = "POST") {
    setError(null);
    const res = await fetch(url, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
      const b = await res.json().catch(() => ({}));
      setError(b.detail ?? b.error ?? "Request failed (owner only?)");
      return false;
    }
    await refresh();
    return true;
  }

  const emails = (raw: string) =>
    raw
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);

  return (
    <div className="flex flex-col gap-8">
      {error && (
        <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      <section>
        <h2 className="mb-2 text-lg font-medium">Scheduled reports</h2>
        <p className="mb-3 text-sm text-muted">
          Runs the report on a cadence, keeps the CSV for 7 days, posts to the activity feed, and
          emails a link to workspace members (only when instance sending is armed).
        </p>
        <div className="overflow-x-auto rounded-xl border border-edge bg-surface">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="bg-raised/40 text-left text-muted">
              <tr>
                <th className="px-3 py-2">Report</th>
                <th className="px-3 py-2">Cadence</th>
                <th className="px-3 py-2">Recipients</th>
                <th className="px-3 py-2">Next run</th>
                <th className="px-3 py-2">Status</th>
                {isOwner && <th className="px-3 py-2">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {schedules.map((s) => (
                <tr key={s.id} className="border-t border-edge/50">
                  <td className="px-3 py-2">{reports.find((r) => r.id === s.targetId)?.name ?? s.targetId.slice(0, 8)}</td>
                  <td className="px-3 py-2">
                    {s.cadence} @ {s.hourLocal}:00
                    {s.cadence === "weekly" ? ` (day ${s.weekday})` : s.cadence === "monthly" ? ` (the ${s.dayOfMonth})` : ""}
                  </td>
                  <td className="px-3 py-2 text-xs text-muted">{s.recipients.join(", ") || "activity feed only"}</td>
                  <td className="px-3 py-2 text-muted">{new Date(s.nextRunAt).toLocaleString()}</td>
                  <td className="px-3 py-2">{s.enabled ? <span className="text-teal">on</span> : <span className="text-muted">off</span>}</td>
                  {isOwner && (
                    <td className="px-3 py-2">
                      <span className="flex gap-1">
                        <button
                          className="rounded-md border border-edge px-2 py-1 text-xs hover:bg-raised"
                          onClick={() => post(`/api/insights/subscriptions/${s.id}`, { enabled: !s.enabled }, "PATCH")}
                        >
                          {s.enabled ? "Pause" : "Resume"}
                        </button>
                        <button
                          className="rounded-md border border-edge px-2 py-1 text-xs hover:bg-raised"
                          onClick={() => post(`/api/insights/subscriptions/${s.id}`, undefined, "DELETE")}
                        >
                          Delete
                        </button>
                      </span>
                    </td>
                  )}
                </tr>
              ))}
              {schedules.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-muted/70">
                    No schedules yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {isOwner && (
          <form
            className="mt-3 flex flex-wrap items-end gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newSchedule.targetId) return;
              const ok = await post("/api/insights/subscriptions", {
                targetKind: "report",
                targetId: newSchedule.targetId,
                cadence: newSchedule.cadence,
                hourLocal: Number(newSchedule.hourLocal),
                ...(newSchedule.cadence === "weekly" ? { weekday: Number(newSchedule.weekday) } : {}),
                ...(newSchedule.cadence === "monthly" ? { dayOfMonth: Number(newSchedule.dayOfMonth) } : {}),
                recipients: emails(newSchedule.recipients),
              });
              if (ok) setNewSchedule({ ...newSchedule, recipients: "" });
            }}
          >
            <label className="flex flex-col text-xs text-muted">
              Report
              <select className={inputCls} value={newSchedule.targetId} onChange={(e) => setNewSchedule({ ...newSchedule, targetId: e.target.value })}>
                <option value="">choose…</option>
                {reports.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col text-xs text-muted">
              Cadence
              <select className={inputCls} value={newSchedule.cadence} onChange={(e) => setNewSchedule({ ...newSchedule, cadence: e.target.value })}>
                <option value="daily">daily</option>
                <option value="weekly">weekly</option>
                <option value="monthly">monthly</option>
              </select>
            </label>
            <label className="flex flex-col text-xs text-muted">
              Hour (local)
              <input type="number" min={0} max={23} className={`${inputCls} w-20`} value={newSchedule.hourLocal} onChange={(e) => setNewSchedule({ ...newSchedule, hourLocal: Number(e.target.value) })} />
            </label>
            {newSchedule.cadence === "weekly" && (
              <label className="flex flex-col text-xs text-muted">
                Weekday (1=Mon)
                <input type="number" min={1} max={7} className={`${inputCls} w-20`} value={newSchedule.weekday} onChange={(e) => setNewSchedule({ ...newSchedule, weekday: Number(e.target.value) })} />
              </label>
            )}
            {newSchedule.cadence === "monthly" && (
              <label className="flex flex-col text-xs text-muted">
                Day of month
                <input type="number" min={1} max={28} className={`${inputCls} w-20`} value={newSchedule.dayOfMonth} onChange={(e) => setNewSchedule({ ...newSchedule, dayOfMonth: Number(e.target.value) })} />
              </label>
            )}
            <label className="flex grow flex-col text-xs text-muted">
              Recipients (member emails, comma-separated; blank = feed only)
              <input className={inputCls} value={newSchedule.recipients} onChange={(e) => setNewSchedule({ ...newSchedule, recipients: e.target.value })} />
            </label>
            <button type="submit" className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-white">
              Add schedule
            </button>
          </form>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-lg font-medium">Threshold alerts</h2>
        <p className="mb-3 text-sm text-muted">
          Evaluated hourly. Passive metrics (opens) can never drive an alert. Cooldown stops
          re-fires; every trigger lands in the activity feed and the audit log.
        </p>
        <div className="overflow-x-auto rounded-xl border border-edge bg-surface">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="bg-raised/40 text-left text-muted">
              <tr>
                <th className="px-3 py-2">Alert</th>
                <th className="px-3 py-2">Condition</th>
                <th className="px-3 py-2">Last value</th>
                <th className="px-3 py-2">Last fired</th>
                <th className="px-3 py-2">Status</th>
                {isOwner && <th className="px-3 py-2">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {alerts.map((a) => (
                <tr key={a.id} className="border-t border-edge/50">
                  <td className="px-3 py-2 font-medium">{a.name}</td>
                  <td className="px-3 py-2 text-xs">
                    {a.metricKey} {a.comparator === "gte" ? "≥" : "≤"} {Number(a.threshold)}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{a.lastValue !== null ? Number(a.lastValue).toFixed(3) : "—"}</td>
                  <td className="px-3 py-2 text-muted">{a.lastTriggeredAt ? new Date(a.lastTriggeredAt).toLocaleString() : "never"}</td>
                  <td className="px-3 py-2">{a.enabled ? <span className="text-teal">on</span> : <span className="text-muted">off</span>}</td>
                  {isOwner && (
                    <td className="px-3 py-2">
                      <span className="flex gap-1">
                        <button className="rounded-md border border-edge px-2 py-1 text-xs hover:bg-raised" onClick={() => post(`/api/insights/alerts/${a.id}`, { enabled: !a.enabled }, "PATCH")}>
                          {a.enabled ? "Pause" : "Resume"}
                        </button>
                        <button className="rounded-md border border-edge px-2 py-1 text-xs hover:bg-raised" onClick={() => post(`/api/insights/alerts/${a.id}`, undefined, "DELETE")}>
                          Delete
                        </button>
                      </span>
                    </td>
                  )}
                </tr>
              ))}
              {alerts.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-muted/70">
                    No alerts yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {isOwner && (
          <form
            className="mt-3 flex flex-wrap items-end gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newAlert.name.trim()) return;
              const ok = await post("/api/insights/alerts", {
                name: newAlert.name.trim(),
                metricKey: newAlert.metricKey,
                comparator: newAlert.comparator,
                threshold: Number(newAlert.threshold),
                windowPeriod: newAlert.windowPeriod,
                notifyEmails: emails(newAlert.notifyEmails),
              });
              if (ok) setNewAlert({ ...newAlert, name: "", notifyEmails: "" });
            }}
          >
            <label className="flex flex-col text-xs text-muted">
              Name
              <input className={inputCls} value={newAlert.name} onChange={(e) => setNewAlert({ ...newAlert, name: e.target.value })} placeholder="Bounce rate too high" />
            </label>
            <label className="flex flex-col text-xs text-muted">
              Metric
              <select className={inputCls} value={newAlert.metricKey} onChange={(e) => setNewAlert({ ...newAlert, metricKey: e.target.value })}>
                {metrics.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col text-xs text-muted">
              Fires when
              <select className={inputCls} value={newAlert.comparator} onChange={(e) => setNewAlert({ ...newAlert, comparator: e.target.value })}>
                <option value="gte">≥</option>
                <option value="lte">≤</option>
              </select>
            </label>
            <label className="flex flex-col text-xs text-muted">
              Threshold (rates are 0–1)
              <input className={`${inputCls} w-28`} value={newAlert.threshold} onChange={(e) => setNewAlert({ ...newAlert, threshold: e.target.value })} />
            </label>
            <label className="flex flex-col text-xs text-muted">
              Window
              <select className={inputCls} value={newAlert.windowPeriod} onChange={(e) => setNewAlert({ ...newAlert, windowPeriod: e.target.value })}>
                <option value="last_7d">last 7 days</option>
                <option value="last_14d">last 14 days</option>
                <option value="last_30d">last 30 days</option>
              </select>
            </label>
            <label className="flex grow flex-col text-xs text-muted">
              Notify (member emails; blank = feed only)
              <input className={inputCls} value={newAlert.notifyEmails} onChange={(e) => setNewAlert({ ...newAlert, notifyEmails: e.target.value })} />
            </label>
            <button type="submit" className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-white">
              Add alert
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
