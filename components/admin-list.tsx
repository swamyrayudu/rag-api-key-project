"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { EmptyState, ListSkeleton, LoadError } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Table, TableHead } from "@/components/ui/table";
import { cn } from "@/lib/utils";

/** A table with "Newer" and "Older" buttons, shared by all admin lists. */
export function AdminList<T>({ query, page, onPage, columns, row, empty }: {
  query: UseQueryResult<{ items: T[]; hasMore: boolean }>;
  page: number;
  onPage: (page: number) => void;
  columns: (string | { label: string; numeric: true })[];
  row: (item: T) => ReactNode;
  empty: string;
}) {
  const { data, error, refetch, isPlaceholderData } = query;
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  if (!data) return <ListSkeleton rows={6} />;
  return (
    <div className={cn("space-y-4", isPlaceholderData && "opacity-60")}>
      {data.items.length === 0 ? (
        <EmptyState title={empty}>{page > 1 ? "There are no more entries." : "Entries appear here as soon as there are any."}</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              {columns.map((c) => {
                const label = typeof c === "string" ? c : c.label;
                return <TableHead key={label} className={typeof c === "string" ? undefined : "text-right"}>{label}</TableHead>;
              })}
            </tr>
          </thead>
          <tbody>{data.items.map(row)}</tbody>
        </Table>
      )}
      {(page > 1 || data.hasMore) && (
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          <Button variant="outline" size="sm" disabled={page === 1 || isPlaceholderData} onClick={() => onPage(page - 1)}>Newer</Button>
          Page {page}
          <Button variant="outline" size="sm" disabled={!data.hasMore || isPlaceholderData} onClick={() => onPage(page + 1)}>Older</Button>
        </div>
      )}
    </div>
  );
}
