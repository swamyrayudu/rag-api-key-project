"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { AdminList } from "@/components/admin-list";
import { Status } from "@/components/developer/status";
import { Page } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TableCell, TableRow } from "@/components/ui/table";
import { useAdminList } from "@/lib/admin-queries";
import { formatDate, formatNumber } from "@/lib/format";

export function AdminUsersView() {
  const [text, setText] = useState("");
  const [{ search, page }, setShown] = useState({ search: "", page: 1 });
  const query = useAdminList("users", { page, search });

  function submit(event: FormEvent) {
    event.preventDefault();
    setShown({ search: text.trim(), page: 1 });
  }

  return (
    <Page title="Users">
      <form onSubmit={submit} role="search" className="mb-4 flex max-w-md gap-2">
        <Input type="search" aria-label="Name or email" placeholder="Name or email" value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" variant="outline">Search</Button>
      </form>
      <AdminList
        query={query}
        page={page}
        onPage={(p) => setShown({ search, page: p })}
        empty="No users found"
        columns={["User", "Plan", "Status", { label: "API keys", numeric: true }, { label: "Requests this month", numeric: true }, "Joined"]}
        row={(u) => (
          <TableRow key={u.id}>
            <TableCell>
              <Link href={`/admin/users/${u.id}`} className="font-medium underline-offset-4 hover:underline">{u.name}</Link>
              <span className="block text-muted-foreground">{u.email}</span>
            </TableCell>
            <TableCell>{u.planName}</TableCell>
            <TableCell>
              <Status tone={u.status === "active" ? "good" : "bad"}>{u.status === "active" ? "Active" : "Suspended"}</Status>
              {u.role === "admin" && <span className="block text-xs text-muted-foreground">Administrator</span>}
            </TableCell>
            <TableCell className="text-right tabular-nums">{formatNumber(u.apiKeyCount)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatNumber(u.requestsThisMonth)}</TableCell>
            <TableCell className="whitespace-nowrap">{formatDate(u.createdAt)}</TableCell>
          </TableRow>
        )}
      />
    </Page>
  );
}
