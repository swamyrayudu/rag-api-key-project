import * as React from "react"
import { cn } from "cn"

function Table({ className, ...props }: React.ComponentProps<"table">) {
  return (
    <div className="w-full overflow-x-auto rounded-xl border bg-card">
      <table className={cn("w-full text-left text-sm", className)} {...props} />
    </div>
  )
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th scope="col" className={cn("border-b px-4 py-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground", className)} {...props} />
  )
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return <tr className={cn("border-b last:border-0", className)} {...props} />
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return <td className={cn("px-4 py-3 align-top", className)} {...props} />
}

export { Table, TableHead, TableRow, TableCell }
