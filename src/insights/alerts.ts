/** Pure alert evaluation. The sweep provides the freshly computed metric
 * value; this module answers "does it breach, and are we allowed to fire".
 * Passive metrics are rejected upstream at write time AND re-checked by the
 * sweep (defense in depth) via metricAlertable in validate.ts. */

export interface AlertLike {
  comparator: "gte" | "lte";
  /** numeric() columns arrive as strings from postgres. */
  threshold: string | number;
  cooldownHours: number;
  lastTriggeredAt: Date | null;
  enabled: boolean;
}

export function breaches(value: number | null, alert: Pick<AlertLike, "comparator" | "threshold">): boolean {
  if (value === null || Number.isNaN(value)) return false; // no data ≠ a breach
  const threshold = Number(alert.threshold);
  if (Number.isNaN(threshold)) return false;
  return alert.comparator === "gte" ? value >= threshold : value <= threshold;
}

export function inCooldown(alert: Pick<AlertLike, "cooldownHours" | "lastTriggeredAt">, now: Date): boolean {
  if (!alert.lastTriggeredAt) return false;
  return now.getTime() - alert.lastTriggeredAt.getTime() < alert.cooldownHours * 3_600_000;
}

export function shouldTrigger(value: number | null, alert: AlertLike, now: Date): boolean {
  return alert.enabled && !inCooldown(alert, now) && breaches(value, alert);
}
