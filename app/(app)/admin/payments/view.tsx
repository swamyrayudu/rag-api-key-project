"use client";

import Link from "next/link";
import { useState } from "react";
import { AdminList } from "@/components/admin-list";
import { PaymentStatus } from "@/components/developer/status";
import { OptionSelect } from "@/components/option-select";
import { Page } from "@/components/page";
import { TableCell, TableRow } from "@/components/ui/table";
import { useAdminList } from "@/lib/admin-queries";
import { formatDateTime, formatMoney } from "@/lib/format";

const ALL = "all";
const OPTIONS = [
  { value: ALL, label: "All payments" },
  { value: "captured", label: "Paid" },
  { value: "failed", label: "Failed" },
];

export function AdminPaymentsView() {
  const [{ status, page }, setShown] = useState({ status: ALL, page: 1 });
  const query = useAdminList("payments", { page, status: status === ALL ? undefined : status });
  return (
    <Page title="Payments">
      <div className="mb-4"><OptionSelect label="Status" options={OPTIONS} value={status} onChange={(s) => setShown({ status: s, page: 1 })} /></div>
      <AdminList
        query={query}
        page={page}
        onPage={(p) => setShown({ status, page: p })}
        empty="No payments"
        columns={["Date", "User", { label: "Amount", numeric: true }, "Status", "Payment", "Invoice"]}
        row={(p) => (
          <TableRow key={p.id}>
            <TableCell className="whitespace-nowrap">{formatDateTime(p.createdAt)}</TableCell>
            <TableCell>
              {p.userId ? <Link href={`/admin/users/${p.userId}`} className="underline-offset-4 hover:underline">{p.email}</Link> : "Deleted account"}
              {p.mode === "test" && <span className="block text-xs text-muted-foreground">Test</span>}
            </TableCell>
            <TableCell className="text-right tabular-nums">{formatMoney(p.amount, p.currency)}</TableCell>
            <TableCell>
              <PaymentStatus status={p.status} />
              {p.failureReason && <span className="block text-xs text-muted-foreground">{p.failureReason}</span>}
            </TableCell>
            <TableCell className="font-mono text-xs">{p.razorpayPaymentId}</TableCell>
            <TableCell className="font-mono text-xs">{p.razorpayInvoiceId ?? "–"}</TableCell>
          </TableRow>
        )}
      />
    </Page>
  );
}
