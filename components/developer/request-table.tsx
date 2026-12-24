import { Status } from "@/components/developer/status";
import { Table, TableCell, TableHead, TableRow } from "@/components/ui/table";
import { formatDateTime, formatNumber } from "@/lib/format";
import type { RequestLog } from "@/lib/types";

export function RequestTable({ logs }: { logs: RequestLog[] }) {
  return (
    <Table>
      <thead>
        <tr>
          <TableHead>Time</TableHead>
          <TableHead>Result</TableHead>
          <TableHead>API key</TableHead>
          <TableHead className="text-right">Duration</TableHead>
          <TableHead>Request ID</TableHead>
        </tr>
      </thead>
      <tbody>
        {logs.map((log) => (
          <TableRow key={log.id}>
            <TableCell className="whitespace-nowrap">{formatDateTime(log.createdAt)}</TableCell>
            <TableCell>
              <Status tone={log.status === "success" ? "good" : "bad"}>{`${log.statusCode}${log.errorCode ? ` ${log.errorCode}` : " OK"}`}</Status>
            </TableCell>
            <TableCell className="max-w-48 truncate">{log.apiKeyName ?? "Deleted key"}</TableCell>
            <TableCell className="text-right whitespace-nowrap tabular-nums">{formatNumber(log.latencyMs)} ms</TableCell>
            <TableCell className="font-mono text-xs whitespace-nowrap text-muted-foreground">{log.requestId}</TableCell>
          </TableRow>
        ))}
      </tbody>
    </Table>
  );
}
