"use client";

import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableCell, TableHead, TableRow } from "@/components/ui/table";
import { formatNumber } from "@/lib/format";
import { usePlans } from "@/lib/queries";

/** Read from the server, because administrators can change the limits at any time. */
export function PlanLimits() {
  const { data, error } = usePlans();
  if (error) return <p className="text-sm text-muted-foreground">The current limits could not be loaded. Your dashboard shows them too.</p>;
  if (!data) return <Skeleton className="h-32 w-full rounded-xl" />;
  return (
    <Table>
      <thead>
        <tr>
          <TableHead>Plan</TableHead>
          <TableHead className="text-right">Per minute</TableHead>
          <TableHead className="text-right">Per week</TableHead>
          <TableHead className="text-right">Per month</TableHead>
        </tr>
      </thead>
      <tbody>
        {data.map((p) => (
          <TableRow key={p.slug}>
            <TableCell>{p.name}</TableCell>
            {[p.limits.minute, p.limits.week, p.limits.month].map((n, i) => (
              <TableCell key={i} className="text-right tabular-nums">{formatNumber(n)}</TableCell>
            ))}
          </TableRow>
        ))}
      </tbody>
    </Table>
  );
}
