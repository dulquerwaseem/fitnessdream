import { Link, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import {
  LayoutDashboard,
  Users,
  UserCog,
  Receipt,
  Dumbbell,
  Settings,
  Sparkles,
  Fingerprint,
  Pin,
} from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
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
  { title: "Billing", url: "/billing", icon: Receipt },
  { title: "Personal Training", url: "/pt", icon: Dumbbell },
  { title: "Biometric Devices", url: "/biometric-devices", icon: Fingerprint },
  { title: "Settings", url: "/settings", icon: Settings },
];

// A short "intent" delay before the hover-expand opens, so the panel doesn't
// pop out just because the cursor passed over the rail on its way elsewhere.
const HOVER_DELAY_MS = 80;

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

function NavIcon({ active, dueCount, Icon }: { active: boolean; dueCount: number; Icon: React.ComponentType<{ className?: string }> }) {
  return (
    <span className="relative shrink-0">
      <span
        className={cn(
          "flex h-10 w-10 items-center justify-center rounded-full transition-colors duration-150",
          active ? "bg-primary text-primary-foreground" : "text-sidebar-foreground/65 group-hover/item:text-sidebar-foreground group-hover/item:bg-sidebar-accent",
        )}
      >
        <Icon className="h-[18px] w-[18px]" />
      </span>
      {dueCount > 0 ? (
        <span className="absolute -top-0.5 -right-0.5 inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full bg-destructive text-destructive-foreground text-[9px] font-bold">
          {dueCount}
        </span>
      ) : null}
    </span>
  );
}

export function AppSidebar({
  mobileOpen, onMobileOpenChange,
}: { mobileOpen: boolean; onMobileOpenChange: (open: boolean) => void }) {
  const currentPath = useRouterState({ select: (r) => r.location.pathname });
  const isActive = (url: string) => currentPath === url || currentPath.startsWith(url + "/");
  const dueCount = useFollowUpDueCount();
  const isMobile = useIsMobile();

  const [pinned, setPinned] = useState(false);
  const [hovering, setHovering] = useState(false);
  const hoverTimer = useRef<number | undefined>(undefined);
  const expanded = pinned || hovering;

  const openWithIntent = () => {
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setHovering(true), HOVER_DELAY_MS);
  };
  const closeHover = () => {
    window.clearTimeout(hoverTimer.current);
    setHovering(false);
  };
  // Clicking a nav item always collapses back to the icon rail, whether it
  // got expanded by hover or by the pin toggle.
  const collapseAll = () => {
    window.clearTimeout(hoverTimer.current);
    setHovering(false);
    setPinned(false);
  };
  const onBlurCapture = (e: React.FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) closeHover();
  };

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
            <ul className="flex flex-col gap-1">
              {items.map((item) => {
                const active = isActive(item.url);
                return (
                  <li key={item.url}>
                    <Link
                      to={item.url}
                      onClick={() => onMobileOpenChange(false)}
                      className={cn(
                        "group/item flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-medium",
                        active ? "text-primary" : "text-foreground",
                      )}
                    >
                      <NavIcon active={active} dueCount={item.url === "/leads" ? dueCount : 0} Icon={item.icon} />
                      <span className="flex-1 truncate">{item.title}</span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  return (
    <TooltipProvider delayDuration={200}>
      <div
        className="relative hidden lg:block"
        onMouseEnter={openWithIntent}
        onMouseLeave={closeHover}
        onFocus={() => setHovering(true)}
        onBlurCapture={onBlurCapture}
      >
        {/* Rail: fixed 72px, always in flow — main content's layout never
            shifts regardless of hover/pin state. */}
        <nav className="flex h-full w-[72px] flex-col items-center gap-1 rounded-3xl bg-sidebar py-4 shadow-[0_2px_8px_-4px_oklch(0_0_0/0.06),0_1px_2px_-1px_oklch(0_0_0/0.04)]">
          <Link to="/dashboard" className="mb-3 flex h-10 w-10 items-center justify-center">
            <BrandLogo className="h-8 w-8 shrink-0" />
          </Link>
          <ul className="flex flex-1 flex-col gap-1">
            {items.map((item) => {
              const active = isActive(item.url);
              return (
                <li key={item.url}>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Link to={item.url} onClick={collapseAll} className="group/item flex h-10 w-10 items-center justify-center" aria-label={item.title}>
                        <NavIcon active={active} dueCount={item.url === "/leads" ? dueCount : 0} Icon={item.icon} />
                      </Link>
                    </TooltipTrigger>
                    <TooltipContent side="right">{item.title}</TooltipContent>
                  </Tooltip>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Hover/pin overlay: fixed width at all times (never animates the
            `width` property), revealed purely via opacity + transform so it
            never reflows the rail or the page content beside it. */}
        <div
          className={cn(
            "absolute left-0 top-0 z-50 flex h-full w-60 flex-col gap-1 rounded-3xl bg-sidebar p-4 shadow-xl transition-[opacity,transform] duration-200 ease-[var(--ease-ios)]",
            expanded ? "opacity-100 translate-x-0 pointer-events-auto" : "opacity-0 -translate-x-2 pointer-events-none",
          )}
        >
          <div className="flex items-center gap-2 px-1 py-2 mb-2">
            <Link to="/dashboard" className="flex flex-1 items-center gap-2 min-w-0" onClick={collapseAll}>
              <BrandLogo className="h-8 w-8 shrink-0" />
              <span className="font-display font-bold text-sm tracking-tight truncate">Fitness Dream</span>
            </Link>
            <button
              type="button"
              onClick={() => setPinned((p) => !p)}
              aria-pressed={pinned}
              aria-label={pinned ? "Unpin sidebar" : "Pin sidebar open"}
              className={cn(
                "flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors",
                pinned ? "bg-primary/10 text-primary" : "text-sidebar-foreground/50 hover:bg-sidebar-accent hover:text-sidebar-foreground",
              )}
            >
              <Pin className="h-4 w-4" fill={pinned ? "currentColor" : "none"} />
            </button>
          </div>
          <ul className="flex flex-1 flex-col gap-1">
            {items.map((item) => {
              const active = isActive(item.url);
              return (
                <li key={item.url}>
                  <Link
                    to={item.url}
                    onClick={collapseAll}
                    className={cn(
                      "group/item flex items-center gap-3 rounded-2xl px-1 py-2 text-sm font-medium transition-colors",
                      active ? "text-primary" : "text-sidebar-foreground",
                    )}
                  >
                    <NavIcon active={active} dueCount={item.url === "/leads" ? dueCount : 0} Icon={item.icon} />
                    <span className="flex-1 truncate">{item.title}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    </TooltipProvider>
  );
}
