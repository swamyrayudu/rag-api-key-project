/** A quota period in UTC. "name" is part of the Redis key, so a new period starts at zero by itself. */
export interface Period {
  name: string;
  start: Date;
  end: Date;
}

const day = (date: Date) => date.toISOString().slice(0, 10);

/** Monday 00:00 UTC to the next Monday. */
export function weekOf(now: Date): Period {
  const daysSinceMonday = (now.getUTCDay() + 6) % 7;
  const [year, month, date] = [now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysSinceMonday];
  const start = new Date(Date.UTC(year, month, date));
  return { name: `w:${day(start)}`, start, end: new Date(Date.UTC(year, month, date + 7)) };
}

export function monthOf(now: Date): Period {
  const [year, month] = [now.getUTCFullYear(), now.getUTCMonth()];
  const start = new Date(Date.UTC(year, month, 1));
  return { name: `m:${day(start)}`, start, end: new Date(Date.UTC(year, month + 1, 1)) };
}
