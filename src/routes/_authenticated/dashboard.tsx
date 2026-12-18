import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { fmtCurrency, fmtDate, initials, localISO } from "@/lib/format";
import { openWhatsApp, renderTemplate } from "@/lib/phone";
import { useSession } from "@/hooks/use-session";
import { CountUp } from "@/components/count-up";
import {
  AlertTriangle, UserPlus, ArrowRight, ReceiptIndianRupee, MessageCircle,
  Bell, Dumbbell, Snowflake, TrendingUp, Users,
} from "lucide-react";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard — Fitness Dream" },
      { name: "description", content: "Live gym metrics: active members, revenue, attendance, dues." },
    ],
  }),
  component: DashboardPage,
});

function useDashboard() {
  return useQuery({
    queryKey: ["dashboard-ops"],
    queryFn: async () => {
      const now = new Date();
      const monthStartTs = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
      const today = localISO(now);
      const in7 = localISO(new Date(now.getTime() + 7 * 86400000));
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
      const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toISOString();

      const [members, expiring, joins, frozen, ptToday, duePayments, stagesRes, leadsRes] = await Promise.all([
        supabase.from("members").select("id", { count: "exact", head: true }).is("deleted_at", null).is("frozen_at", null).gte("expiry_date", today),
        supabase.from("members").select("id, full_name, expiry_date, phone, frozen_at").is("deleted_at", null).is("frozen_at", null).gte("expiry_date", today).lte("expiry_date", in7).order("expiry_date"),
        supabase.from("members").select("id", { count: "exact", head: true }).is("deleted_at", null).gte("created_at", monthStartTs),
        supabase.from("members").select("id", { count: "exact", head: true }).is("deleted_at", null).not("frozen_at", "is", null),
        supabase.from("pt_sessions").select("id", { count: "exact", head: true }).is("deleted_at", null).gte("scheduled_at", todayStart).lt("scheduled_at", todayEnd),
        supabase.from("invoices").select("id", { count: "exact", head: true }).is("deleted_at", null).neq("status", "paid").lte("issued_at", todayEnd),
        supabase.from("lead_stages").select("id, follow_up_days"),
        supabase.from("leads").select("id, stage_id, last_contacted_at, next_follow_up_at, created_at, converted_member_id").is("deleted_at", null),
      ]);

      const stages = stagesRes.data ?? [];
      const leads = leadsRes.data ?? [];
      const nowMs = Date.now();
      const followUpsDue = leads.filter(l => {
        if (l.converted_member_id) return false;
        if (l.next_follow_up_at && new Date(l.next_follow_up_at).getTime() <= nowMs) return true;
        const stage = stages.find(s => s.id === l.stage_id);
        if (!stage?.follow_up_days) return false;
        const anchor = l.last_contacted_at ?? l.created_at;
        return nowMs - new Date(anchor).getTime() > stage.follow_up_days * 86400000;
      }).length;

      return {
        activeCount: members.count ?? 0,
        expiringCount: (expiring.data ?? []).length,
        expiringList: (expiring.data ?? []).slice(0, 5),
        newJoins: joins.count ?? 0,
        frozenCount: frozen.count ?? 0,
        ptToday: ptToday.count ?? 0,
        duePayments: duePayments.count ?? 0,
        followUpsDue,
        in7,
      };
    },
  });
}

// Admin-only, exactly like Billing's own Revenue (MTD) tile — gated via
// `enabled` so the query never runs at all for non-admins, not just hidden
// in the UI. Kept separate from useDashboard() for that reason.
function useRevenueMTD(enabled: boolean) {
  return useQuery({
    queryKey: ["dashboard-revenue-mtd"],
    enabled,
    queryFn: async () => {
      const now = new Date();
      const monthStartTs = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
      const { data } = await supabase.from("payments").select("amount, paid_at").is("deleted_at", null).gte("paid_at", monthStartTs);
      return (data ?? []).reduce((s, r) => s + Number(r.amount), 0);
    },
  });
}

type DashboardData = NonNullable<ReturnType<typeof useDashboard>["data"]>;

function StatTile({
  title, value, icon: Icon, tone, to, search, index, format,
}: {
  title: string; value: number; icon: React.ComponentType<{ className?: string }>; tone: string;
  to: string; search?: Record<string, unknown>; index: number; format?: (n: number) => string;
}) {
  return (
    <Link to={to} search={search} className="block">
      <Card className="card-hover rounded-2xl h-[132px] animate-stagger" style={{ "--stagger": Math.min(index, 5) } as React.CSSProperties}>
        <CardContent className="p-4 h-full flex flex-col justify-between">
          <div className={`h-8 w-8 rounded-full flex items-center justify-center shrink-0 ${tone}`}>
            <Icon className="h-3.5 w-3.5" />
          </div>
          <div>
            <div className="text-xs text-muted-foreground truncate">{title}</div>
            <div className="text-xl font-display font-bold tracking-tight mt-0.5"><CountUp value={value} format={format} /></div>
          </div>
        </CardContent>
      </Card>
    </Link>
  );
}

function StatsGrid({ data, isAdmin, revenueMTD }: { data: DashboardData; isAdmin: boolean; revenueMTD: number }) {
  const tiles: Array<{
    title: string; value: number; icon: React.ComponentType<{ className?: string }>; tone: string;
    to: string; search?: Record<string, unknown>; format?: (n: number) => string;
  }> = [
    { title: "Active members", value: data.activeCount, icon: Users, tone: "bg-primary/10 text-primary", to: "/members", search: { status: "active" } },
    { title: "Expiring in 7d", value: data.expiringCount, icon: AlertTriangle, tone: "bg-warning/15 text-warning", to: "/members", search: { status: "expiring_soon" } },
    { title: "Follow-ups due", value: data.followUpsDue, icon: Bell, tone: "bg-destructive/10 text-destructive", to: "/leads", search: { due: true } },
    { title: "PT sessions today", value: data.ptToday, icon: Dumbbell, tone: "bg-chart-3/15 text-chart-3", to: "/pt", search: { today: true } },
    { title: "Frozen memberships", value: data.frozenCount, icon: Snowflake, tone: "bg-muted text-muted-foreground", to: "/members", search: { status: "frozen" } },
    { title: "New joins (MTD)", value: data.newJoins, icon: UserPlus, tone: "bg-success/15 text-success", to: "/members", search: { status: "new_mtd" } },
    { title: "Invoices pending", value: data.duePayments, icon: ReceiptIndianRupee, tone: "bg-warning/15 text-warning", to: "/billing", search: { pending: true } },
  ];
  if (isAdmin) {
    tiles.push({ title: "Revenue (MTD)", value: revenueMTD, icon: TrendingUp, tone: "bg-success/15 text-success", to: "/billing", format: fmtCurrency });
  }

  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 items-start">
      {tiles.map((t, i) => (
        <StatTile key={t.title} {...t} index={i} />
      ))}
    </div>
  );
}

function ExpiringListCard({ expiringList, expiringCount }: { expiringList: DashboardData["expiringList"]; expiringCount: number }) {
  return (
    <Card className="rounded-3xl animate-stagger flex flex-col" style={{ "--stagger": 1 } as React.CSSProperties}>
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">Expiring this week</CardTitle>
        {expiringCount > 0 ? <Badge variant="outline" className="bg-warning/15 text-warning border-warning/30">{expiringCount}</Badge> : null}
      </CardHeader>
      <CardContent className="p-0 flex-1 overflow-y-auto">
        {expiringList.length === 0 ? (
          <div className="p-6 text-center text-sm text-muted-foreground">Nobody expiring soon. Nice.</div>
        ) : (
          <div className="divide-y">
            {expiringList.filter(m => m.id).map((m) => (
              <ExpiringRow key={m.id!} m={{ id: m.id!, full_name: m.full_name, expiry_date: m.expiry_date, phone: m.phone }} />
            ))}
          </div>
        )}
      </CardContent>
      <div className="p-3 pt-0">
        <Button asChild variant="ghost" size="sm" className="w-full">
          <Link to="/members" search={{ status: "expiring_soon" }}>See all <ArrowRight className="h-3.5 w-3.5 ml-1" /></Link>
        </Button>
      </div>
    </Card>
  );
}

const sourceLabels: Record<string, string> = {
  walk_in: "Walk-in", phone_inquiry: "Phone Inquiry", referral: "Referral",
  instagram: "Instagram", google: "Google", whatsapp_inquiry: "WhatsApp", other: "Other",
};

function useLeadsWidget() {
  return useQuery({
    queryKey: ["leads-widget"],
    queryFn: async () => {
      const [stagesRes, leadsRes] = await Promise.all([
        supabase.from("lead_stages").select("*").order("order_index"),
        supabase.from("leads").select("id, stage_id, source, last_contacted_at, next_follow_up_at, created_at, converted_member_id, converted_at, full_name, phone").is("deleted_at", null),
      ]);
      const stages = stagesRes.data ?? [];
      const leads = leadsRes.data ?? [];
      const now = Date.now();
      const dueToday = leads.filter(l => {
        if (l.converted_member_id) return false;
        if (l.next_follow_up_at) {
          const t = new Date(l.next_follow_up_at).getTime();
          if (t <= now) return true;
        }
        const stage = stages.find(s => s.id === l.stage_id);
        if (!stage?.follow_up_days) return false;
        const anchor = l.last_contacted_at ?? l.created_at;
        return now - new Date(anchor).getTime() > stage.follow_up_days * 86400000;
      });
      const byStage = stages.map(s => ({
        id: s.id,
        name: s.name,
        count: leads.filter(l => l.stage_id === s.id).length,
        isConverted: s.is_converted,
      }));
      const converted = leads.filter(l => l.converted_member_id).length;
      const total = leads.length;
      const conversionRate = total > 0 ? Math.round((converted / total) * 100) : 0;
      return { byStage, dueToday, conversionRate, total, converted };
    },
  });
}

type LeadsWidgetData = NonNullable<ReturnType<typeof useLeadsWidget>["data"]>;

function LeadPipelineCard({ data }: { data: LeadsWidgetData }) {
  return (
    <Card className="rounded-3xl">
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle className="text-base font-display">Lead pipeline</CardTitle>
          <p className="text-xs text-muted-foreground mt-1">
            {data.total} total · {data.converted} converted · {data.conversionRate}% conversion rate
          </p>
        </div>
        <Button asChild variant="ghost" size="sm">
          <Link to="/leads">Open pipeline <ArrowRight className="h-3.5 w-3.5 ml-1" /></Link>
        </Button>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2">
          {data.byStage.map((s, i) => (
            <Link
              key={s.id}
              to="/leads"
              className="p-3 rounded-2xl border card-hover animate-stagger"
              style={{ "--stagger": Math.min(i, 5) } as React.CSSProperties}
            >
              <div className="text-xs text-muted-foreground">{s.name}</div>
              <div className="text-2xl font-display font-bold tabular-nums">{s.count}</div>
            </Link>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function FollowUpsCard({ data }: { data: LeadsWidgetData }) {
  const openWA = (e: React.MouseEvent, phone: string, name: string) => {
    e.preventDefault();
    e.stopPropagation();
    const msg = `Hi ${name.split(" ")[0]}, this is Fitness Dream — just following up on your inquiry. Let us know how we can help!`;
    openWhatsApp(phone, msg);
  };

  return (
    <Card className="rounded-3xl flex flex-col">
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <div>
          <CardTitle className="text-sm font-medium text-muted-foreground">Follow-ups due today</CardTitle>
          <p className="text-xs text-muted-foreground mt-1">Leads waiting on a reply.</p>
        </div>
        <Badge variant="outline" className="bg-destructive/10 text-destructive border-destructive/30">{data.dueToday.length}</Badge>
      </CardHeader>
      <CardContent className="p-0 flex-1">
        {data.dueToday.length === 0 ? (
          <div className="p-6 text-center text-sm text-muted-foreground">All caught up.</div>
        ) : (
          <div className="divide-y">
            {data.dueToday.slice(0, 5).map(l => {
              const anchor = l.last_contacted_at ?? l.created_at;
              const days = Math.max(0, Math.floor((Date.now() - new Date(anchor).getTime()) / 86400000));
              return (
                <div key={l.id} className="flex items-center justify-between p-3 gap-2 hover:bg-muted/40">
                  <Link to="/leads/$id" params={{ id: l.id }} className="min-w-0 flex-1">
                    <div className="font-medium text-sm truncate">{l.full_name}</div>
                    <div className="text-[11px] text-muted-foreground truncate">
                      {sourceLabels[l.source] ?? l.source} · {days === 0 ? "no contact yet" : `${days}d since contact`}
                    </div>
                  </Link>
                  <Button size="icon" variant="ghost" onClick={(e) => openWA(e, l.phone, l.full_name)} title="Send WhatsApp">
                    <MessageCircle className="h-4 w-4 text-success" />
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
      <div className="p-3 pt-0">
        <Button asChild variant="ghost" size="sm" className="w-full">
          <Link to="/leads">See all <ArrowRight className="h-3.5 w-3.5 ml-1" /></Link>
        </Button>
      </div>
    </Card>
  );
}

function DashboardPage() {
  const { data, isLoading } = useDashboard();
  const { isAdmin } = useSession();
  const { data: revenueMTD } = useRevenueMTD(isAdmin);
  const { data: leadsData } = useLeadsWidget();

  if (isLoading || !data) {
    return (
      <div className="flex flex-col gap-4 mt-4 lg:mt-5">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-[132px] rounded-2xl" />)}
        </div>
        <div className="flex flex-col lg:flex-row gap-4">
          <Skeleton className="h-56 rounded-3xl w-full lg:w-2/3" />
          <Skeleton className="h-56 rounded-3xl w-full lg:w-1/3" />
        </div>
      </div>
    );
  }

  return (
    <div className="mt-4 lg:mt-5">
      {/* Mobile: single column, DOM order = visual order. */}
      <div className="flex flex-col gap-4 lg:hidden">
        <StatsGrid data={data} isAdmin={isAdmin} revenueMTD={revenueMTD ?? 0} />
        <ExpiringListCard expiringList={data.expiringList} expiringCount={data.expiringCount} />
        {leadsData ? <FollowUpsCard data={leadsData} /> : null}
        {leadsData ? <LeadPipelineCard data={leadsData} /> : null}
      </div>

      {/* Desktop: two fully independent column stacks — never share a row's
          height, so one column can end shorter/taller than the other with
          no stretch-induced gaps. */}
      <div className="hidden lg:flex gap-4 items-start">
        <div className="flex flex-col gap-4 w-2/3">
          <StatsGrid data={data} isAdmin={isAdmin} revenueMTD={revenueMTD ?? 0} />
          {leadsData ? <LeadPipelineCard data={leadsData} /> : null}
        </div>
        <div className="flex flex-col gap-4 w-1/3">
          <ExpiringListCard expiringList={data.expiringList} expiringCount={data.expiringCount} />
          {leadsData ? <FollowUpsCard data={leadsData} /> : null}
        </div>
      </div>
    </div>
  );
}

function ExpiringRow({ m }: { m: { id: string; full_name: string | null; expiry_date: string | null; phone: string | null } }) {
  const { data: gym } = useQuery({
    queryKey: ["gym-settings"],
    queryFn: async () => (await supabase.from("gym_settings").select("*").maybeSingle()).data,
  });
  // Dynamic days-left calculation, computed fresh every render.
  let daysLeft = 0;
  if (m.expiry_date) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const exp = new Date(m.expiry_date); exp.setHours(0, 0, 0, 0);
    daysLeft = Math.round((exp.getTime() - today.getTime()) / 86400000);
  }
  const daysLabel = daysLeft === 0 ? "today" : daysLeft === 1 ? "1 day" : daysLeft > 0 ? `${daysLeft} days` : `${Math.abs(daysLeft)} day(s) ago`;
  const send = async () => {
    if (!m.phone) return;
    const templates = ((gym?.templates as Record<string, string>) ?? {});
    const key = daysLeft < 0 && templates["renewal_expired"] ? "renewal_expired" : "renewal";
    const tpl = templates[key] ?? "Hi {{name}}, your {{gym}} membership expires in {{days_left}} ({{expiry_date}}). Renew today to avoid a break in access.";
    const body = renderTemplate(tpl, {
      name: m.full_name ?? "",
      gym: gym?.name ?? "Fitness Dream",
      expiry_date: m.expiry_date ? fmtDate(m.expiry_date) : "",
      days_left: daysLabel,
      days_overdue: daysLeft < 0 ? String(Math.abs(daysLeft)) : "0",
      plan_type: "",
    });
    openWhatsApp(m.phone, body, gym?.whatsapp_country_code ?? "91");
    await supabase.from("messages_log").insert({
      member_id: m.id, channel: "whatsapp", template_key: key, body,
    });
  };
  return (
    <div className="flex items-center justify-between p-3 gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <Avatar className="h-8 w-8 shrink-0">
          <AvatarFallback className="text-[11px]">{initials(m.full_name)}</AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <Link to="/members/$id" params={{ id: m.id }} className="font-medium text-sm story-link truncate block">{m.full_name}</Link>
          <div className="text-[11px] text-muted-foreground truncate">
            {fmtDate(m.expiry_date)} · <span className={daysLeft < 0 ? "text-destructive" : "text-warning"}>{daysLeft < 0 ? `overdue ${daysLabel}` : daysLeft === 0 ? "Today" : `in ${daysLabel}`}</span>
          </div>
        </div>
      </div>
      <Button size="sm" variant="outline" onClick={send} className="shrink-0 gap-1" title="Send renewal reminder">
        <MessageCircle className="h-3.5 w-3.5" /> Remind
      </Button>
    </div>
  );
}
