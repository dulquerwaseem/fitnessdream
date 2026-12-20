import { Link, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import {
  LayoutDashboard,
  Users,
  UserCog,
  ReceiptIndianRupee,
  Dumbbell,
  Settings,
  Sparkles,
  Fingerprint,
} from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription,
} from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";

const items = [
  { title: "Dashboard", url: "/dashboard", icon: LayoutDashboard },
  { title: "Leads", url: "/leads", icon: Sparkles },
  { title: "Members", url: "/members", icon: Users },
  { title: "Staff", url: "/staff", icon: UserCog },
  { title: "Billing", url: "/billing", icon: ReceiptIndianRupee },
  { title: "Personal Training", url: "/pt", icon: Dumbbell },
  { title: "Biometric Devices", url: "/biometric-devices", icon: Fingerprint },
  { title: "Settings", url: "/settings", icon: Settings },
];

function useFollowUpDueCount() {
  const { data } = useQuery({
    queryKey: ["leads-due-count"],
    queryFn: async () => {
      const [stagesRes, leadsRes] = await Promise.all([
        supabase.from("lead_stages").select("id, follow_up_days"),
        supabase.from("leads").select("id, stage_id, last_contacted_at, next_follow_up_at, created_at, converted_member_id").is("deleted_at", null),
      ]);
      const stages = stagesRes.data ?? [];
      const leads = leadsRes.data ?? [];
      const now = Date.now();
      return leads.filter(l => {
        if (l.converted_member_id) return false;
        if (l.next_follow_up_at && new Date(l.next_follow_up_at).getTime() <= now) return true;
        const stage = stages.find(s => s.id === l.stage_id);
        if (!stage?.follow_up_days) return false;
        const anchor = l.last_contacted_at ?? l.created_at;
        return now - new Date(anchor).getTime() > stage.follow_up_days * 86400000;
      }).length;
    },
    refetchInterval: 60000,
  });
  return data ?? 0;
}

function NavList({ dueCount, onNavigate }: { dueCount: number; onNavigate?: () => void }) {
  const currentPath = useRouterState({ select: (r) => r.location.pathname });
  const isActive = (url: string) => currentPath === url || currentPath.startsWith(url + "/");

  return (
    <ul className="flex flex-col gap-1">
      {items.map((item) => {
        const active = isActive(item.url);
        return (
          <li key={item.url}>
            <Link
              to={item.url}
              onClick={onNavigate}
              className={cn(
                "flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-medium transition-colors",
                active ? "bg-primary/10 text-primary" : "text-sidebar-foreground hover:bg-sidebar-accent/60",
              )}
            >
              <item.icon className="h-[18px] w-[18px] shrink-0" />
              <span className="flex-1 truncate">{item.title}</span>
              {item.url === "/leads" && dueCount > 0 ? (
                <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold">
                  {dueCount}
                </span>
              ) : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function AppSidebar({
  mobileOpen, onMobileOpenChange,
}: { mobileOpen: boolean; onMobileOpenChange: (open: boolean) => void }) {
  const dueCount = useFollowUpDueCount();
  const isMobile = useIsMobile();

  if (isMobile) {
    return (
      <Sheet open={mobileOpen} onOpenChange={onMobileOpenChange}>
        <SheetContent side="left" className="w-72 p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>Navigation</SheetTitle>
            <SheetDescription>Fitness Dream navigation menu</SheetDescription>
          </SheetHeader>
          <div className="flex h-full flex-col p-4">
            <Link to="/dashboard" className="flex items-center gap-2 px-2 py-2 mb-2" onClick={() => onMobileOpenChange(false)}>
              <BrandLogo className="h-8 w-8 shrink-0" />
              <span className="font-display font-bold text-sm tracking-tight">Fitness Dream</span>
            </Link>
            <NavList dueCount={dueCount} onNavigate={() => onMobileOpenChange(false)} />
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <nav className="hidden md:flex w-[232px] shrink-0 flex-col gap-1 rounded-3xl bg-sidebar border border-sidebar-border p-4 shadow-[0_4px_16px_-6px_oklch(0_0_0/0.10),0_2px_4px_-2px_oklch(0_0_0/0.06)]">
      <Link to="/dashboard" className="flex items-center gap-2 px-2 py-2 mb-2">
        <BrandLogo className="h-8 w-8 shrink-0" />
        <span className="font-display font-bold text-sm tracking-tight truncate">Fitness Dream</span>
      </Link>
      <NavList dueCount={dueCount} />
    </nav>
  );
}
