import type { DailyUsage } from "@/lib/types";

export type Grouping = "day" | "week" | "month";

export interface Point {
  key: string;
  label: string;
  succeeded: number;
  failed: number;
  averageMs: number | null;
}

const DAY_MS = 86_400_000;
const utc = (date: Date, options: Intl.DateTimeFormatOptions) => date.toLocaleDateString(undefined, { ...options, timeZone: "UTC" });

/** Fills days without requests, and adds days up to weeks (from Monday) or months. Everything in UTC, like the limits. */
export function groupUsage(daily: DailyUsage[], since: string, days: number, by: Grouping): Point[] {
  const byDate = new Map(daily.map((d) => [d.date, d]));
  const groups = new Map<string, Point & { totalMs: number }>();
  for (let i = 0; i < days; i++) {
    const day = new Date(new Date(`${since}T00:00:00Z`).getTime() + i * DAY_MS);
    const date = day.toISOString().slice(0, 10);
    const monday = new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY_MS);
    const [key, label] =
      by === "month" ? [date.slice(0, 7), utc(day, { month: "long", year: "numeric" })]
      : by === "week" ? [monday.toISOString().slice(0, 10), `Week of ${utc(monday, { day: "numeric", month: "short" })}`]
      : [date, utc(day, { day: "numeric", month: "short" })];
    const group = groups.get(key) ?? { key, label, succeeded: 0, failed: 0, totalMs: 0, averageMs: null };
    const usage = byDate.get(date);
    if (usage) {
      group.succeeded += usage.succeeded;
      group.failed += usage.failed;
      group.totalMs += usage.totalMs;
      group.averageMs = group.succeeded ? Math.round(group.totalMs / group.succeeded) : null;
    }
    groups.set(key, group);
  }
  return [...groups.values()];
}
