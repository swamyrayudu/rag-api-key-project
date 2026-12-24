"use client";

import type { ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Point } from "@/components/developer/usage-grouping";
import { formatNumber } from "@/lib/format";

const axis = { tick: { fill: "var(--muted-foreground)", fontSize: 12 }, tickLine: false } as const;
const compact = (n: number) => (n >= 10_000 ? `${n / 1000}K` : formatNumber(n));

export function RequestsChart({ points }: { points: Point[] }) {
  return (
    <figure>
      <div className="h-64" role="img" aria-label="Requests over time. The table below the charts has the same numbers.">
        <ResponsiveContainer>
          <BarChart data={points} margin={{ top: 8, right: 0, bottom: 0, left: 0 }} accessibilityLayer>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="label" {...axis} axisLine={{ stroke: "var(--border)" }} minTickGap={24} />
            <YAxis {...axis} axisLine={false} allowDecimals={false} width={44} tickFormatter={compact} />
            <Tooltip cursor={{ fill: "var(--accent)", opacity: 0.6 }} content={<ChartTooltip />} />
            {/* The stroke in the card's colour leaves a small gap between the two parts. */}
            <Bar dataKey="succeeded" name="Succeeded" stackId="r" fill="var(--succeeded)" stroke="var(--card)" strokeWidth={1} maxBarSize={24} radius={[2, 2, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="failed" name="Failed" stackId="r" fill="var(--failed)" stroke="var(--card)" strokeWidth={1} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <figcaption className="mt-3 flex gap-5 text-sm text-muted-foreground">
        <LegendItem className="bg-succeeded">Succeeded</LegendItem>
        <LegendItem className="bg-failed">Failed</LegendItem>
      </figcaption>
    </figure>
  );
}

const LegendItem = ({ className, children }: { className: string; children: ReactNode }) => (
  <span className="flex items-center gap-2"><span className={`size-2.5 rounded-xs ${className}`} aria-hidden />{children}</span>
);

export function DurationChart({ points }: { points: Point[] }) {
  return (
    <div className="h-56" role="img" aria-label="Average response time. The table below the charts has the same numbers.">
      <ResponsiveContainer>
        <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} accessibilityLayer>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey="label" {...axis} axisLine={{ stroke: "var(--border)" }} minTickGap={24} />
          <YAxis {...axis} axisLine={false} niceTicks="snap125" width={56} tickFormatter={(ms: number) => `${formatNumber(ms / 1000)} s`} />
          <Tooltip cursor={{ stroke: "var(--muted-foreground)" }} content={<ChartTooltip unit=" ms" />} />
          <Line
            dataKey="averageMs" name="Average" type="linear" connectNulls stroke="var(--succeeded)" strokeWidth={2} isAnimationActive={false}
            dot={{ r: 2.5, fill: "var(--succeeded)", strokeWidth: 0 }} activeDot={{ r: 5, stroke: "var(--card)", strokeWidth: 2 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function ChartTooltip({ active, label, payload, unit = "" }: {
  active?: boolean;
  label?: string;
  payload?: { name?: string; value?: number; color?: string; fill?: string; dataKey?: string }[];
  unit?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border bg-popover px-3 py-2 text-sm text-popover-foreground shadow-md">
      <p className="mb-1 text-muted-foreground">{label}</p>
      {payload.map((p) => (
        <p key={p.name} className="flex items-center gap-2">
          <span className="h-0.5 w-3" style={{ background: p.dataKey === "failed" ? "var(--failed)" : "var(--succeeded)" }} aria-hidden />
          <span className="font-semibold">{formatNumber(p.value ?? 0)}{unit}</span>
          <span className="text-muted-foreground">{p.name}</span>
        </p>
      ))}
    </div>
  );
}
