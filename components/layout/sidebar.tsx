"use client";

import {
  FileTextIcon,
  HistoryIcon,
  LayoutDashboardIcon,
  LibraryIcon,
  ListChecksIcon,
  LogOutIcon,
  MenuIcon,
  MessageSquarePlusIcon,
  SettingsIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Logo } from "@/components/logo";
import { Button, buttonVariants } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { api, errorMessage, goToLogin } from "@/lib/api";
import { isPending, useConversations, useDocuments, useMe } from "@/lib/queries";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboardIcon },
  { href: "/knowledge-bases", label: "Knowledge bases", icon: LibraryIcon },
  { href: "/documents", label: "Documents", icon: FileTextIcon },
  { href: "/processing", label: "Processing", icon: ListChecksIcon },
  { href: "/history", label: "History", icon: HistoryIcon },
  { href: "/settings", label: "Settings", icon: SettingsIcon },
];

export function Sidebar() {
  return (
    <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 border-r bg-sidebar text-sidebar-foreground md:block">
      <SidebarContent />
    </aside>
  );
}

export function MobileNav() {
  const [open, setOpen] = useState(false);
  return (
    <div className="sticky top-0 z-10 flex h-14 items-center gap-2 border-b bg-background px-2 md:hidden">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger render={<Button variant="ghost" size="icon" aria-label="Open menu" />}>
          <MenuIcon />
        </SheetTrigger>
        <SheetContent side="left" className="w-72 bg-sidebar p-0 text-sidebar-foreground">
          <SheetTitle className="sr-only">Menu</SheetTitle>
          <SidebarContent onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
      <Logo />
    </div>
  );
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname() ?? "";
  const me = useMe();
  const pending = useDocuments().data?.filter(isPending).length ?? 0;
  const recent = useConversations().data?.slice(0, 8) ?? [];
  const row = (active: boolean) =>
    cn(
      "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring",
      active && "bg-sidebar-accent font-medium",
    );

  async function signOut() {
    try {
      await api("/auth/logout", { method: "POST" });
      goToLogin();
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <div className="flex h-full flex-col gap-4 p-3">
      <Logo className="px-2 pt-2" />
      <Link href="/chat" onClick={onNavigate} className={cn(buttonVariants(), "w-full")}>
        <MessageSquarePlusIcon /> New question
      </Link>
      <nav aria-label="Main" className="space-y-0.5">
        {LINKS.map(({ href, label, icon: Icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link key={href} href={href} onClick={onNavigate} aria-current={active ? "page" : undefined} className={row(active)}>
              <Icon className="size-4 opacity-70" aria-hidden />
              {label}
              {href === "/processing" && pending > 0 && (
                <span className="ml-auto rounded-full bg-highlight px-1.5 text-xs font-medium text-highlight-foreground tabular-nums">
                  {pending}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {recent.length > 0 && <p className="px-2.5 pb-1 text-xs text-muted-foreground">Recent conversations</p>}
        {recent.map((c) => {
          const active = pathname === `/chat/${c.id}`;
          return (
            <Link key={c.id} href={`/chat/${c.id}`} onClick={onNavigate} aria-current={active ? "page" : undefined} className={row(active)}>
              <span className="truncate">{c.title}</span>
            </Link>
          );
        })}
      </div>
      <div className="flex items-center gap-2 border-t pt-3">
        <div className="min-w-0 flex-1 px-2">
          <p className="truncate text-sm font-medium">{me.data?.name}</p>
          <p className="truncate text-xs text-muted-foreground">{me.data?.email}</p>
        </div>
        <Button variant="ghost" size="icon" aria-label="Sign out" onClick={signOut}>
          <LogOutIcon />
        </Button>
      </div>
    </div>
  );
}
