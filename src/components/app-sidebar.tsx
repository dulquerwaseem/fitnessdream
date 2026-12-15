import { Link, useRouterState } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useLayoutEffect, useRef, useState } from "react";
import {
  LayoutDashboard,
  Users,
  UserCog,
  Receipt,
  Dumbbell,
  Settings,
  Sparkles,
  Fingerprint,
} from "lucide-react";
import { BrandLogo } from "@/components/brand-logo";

import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { supabase } from "@/integrations/supabase/client";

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

/**
 * Measures the active menu item's offset within the menu list so a single
 * floating pill can slide (transform-only) to its position. Falls back to
 * `null` — meaning "no pill, use each item's own plain active background
 * instead" — on mobile, before the first successful measurement, or if
 * anything about the measurement looks invalid. The per-item static
 * active style in sidebar.tsx is never removed, only visually suppressed
 * once the pill has a confirmed position, so there's never a frame where
 * neither is showing.
 */
function useActivePillRect(
  menuRef: React.RefObject<HTMLUListElement | null>,
  itemRefs: React.RefObject<Map<string, HTMLLIElement> | null>,
  activeUrl: string | null,
) {
  const [rect, setRect] = useState<{ top: number; height: number } | null>(null);
  const { isMobile, state } = useSidebar();

  useLayoutEffect(() => {
    if (isMobile || !activeUrl) {
      setRect(null);
      return;
    }
    const measure = () => {
      const el = itemRefs.current?.get(activeUrl);
      if (!el) {
        setRect(null);
        return;
      }
      const top = el.offsetTop;
      const height = el.offsetHeight;
      if (!Number.isFinite(top) || !Number.isFinite(height) || height <= 0) {
        setRect(null);
        return;
      }
      setRect({ top, height });
    };

    measure();
    const container = menuRef.current;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
    if (container && ro) ro.observe(container);
    window.addEventListener("resize", measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", measure);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeUrl, isMobile, state]);

  return rect;
}

export function AppSidebar() {
  const currentPath = useRouterState({ select: (r) => r.location.pathname });
  const isActive = (url: string) =>
    currentPath === url || currentPath.startsWith(url + "/");
  const dueCount = useFollowUpDueCount();
  const activeUrl = items.find((item) => isActive(item.url))?.url ?? null;

  const menuRef = useRef<HTMLUListElement>(null);
  const itemRefs = useRef(new Map<string, HTMLLIElement>());
  const pillRect = useActivePillRect(menuRef, itemRefs, activeUrl);

  return (
    <Sidebar collapsible="icon" variant="floating">
      <SidebarHeader className="border-b border-sidebar-border">
        <Link to="/dashboard" className="flex items-center gap-2 px-2 py-2 group">
          <BrandLogo className="h-8 w-8 shrink-0" />
          <div className="flex flex-col leading-tight group-data-[collapsible=icon]:hidden">
            <span className="font-display font-bold text-sm tracking-tight">Fitness Dream</span>
          </div>
        </Link>

      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Manage</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu ref={menuRef} className="relative">
              {pillRect ? (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 rounded-lg bg-primary/10 ring-1 ring-primary/15 transition-transform duration-200 ease-[var(--ease-ios)]"
                  style={{ height: pillRect.height, transform: `translateY(${pillRect.top}px)` }}
                />
              ) : null}
              {items.map((item) => (
                <SidebarMenuItem
                  key={item.url}
                  ref={(el) => {
                    if (el) itemRefs.current.set(item.url, el);
                    else itemRefs.current.delete(item.url);
                  }}
                >
                  <SidebarMenuButton
                    asChild
                    isActive={isActive(item.url)}
                    tooltip={item.title}
                    className={pillRect ? "data-[active=true]:bg-transparent data-[active=true]:shadow-none" : undefined}
                  >
                    <Link to={item.url} className="flex items-center gap-2">
                      <item.icon className="h-4 w-4" />
                      <span className="flex-1">{item.title}</span>
                      {item.url === "/leads" && dueCount > 0 && (
                        <span className="ml-auto inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold group-data-[collapsible=icon]:hidden">
                          {dueCount}
                        </span>
                      )}
                    </Link>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}
