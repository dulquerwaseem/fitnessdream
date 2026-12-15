import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { fmtDate, initials, localISO } from "@/lib/format";
import { openWhatsApp, renderTemplate } from "@/lib/phone";
import { useSession } from "@/hooks/use-session";
import { CountUp } from "@/components/count-up";
import {
  Users, AlertTriangle, UserPlus, ArrowRight, Plus, Receipt, MessageCircle,
  Bell, Dumbbell, Snowflake,
} from "lucide-react";

function greetingPhrase() {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

// Separate from useDashboard's data query so a failed/empty profiles lookup
// never shows an error state — it just falls back to a plain greeting.
function useGreetingName() {
  const { user } = useSession();
  const { data } = useQuery({
    queryKey: ["dashboard-greeting-name", user?.id],
    enabled: !!user?.id,
    queryFn: async () => {
      const { data, error } = await supabase.from("profiles").select("full_name").eq("id", user!.id).maybeSingle();
      if (error || !data?.full_name) return null;
      return data.full_name.trim().split(/\s+/)[0] ?? null;
    },
  });
  return data ?? null;
}

function useRecentJoins() {
  return useQuery({
    queryKey: ["dashboard-recent-joins"],
    queryFn: async () =>
      (await supabase.from("members").select("id, full_name, photo_url").is("deleted_at", null).order("created_at", { ascending: false }).limit(5)).data ?? [],
  });
}

function DashboardHeader() {
  const firstName = useGreetingName();
  const { data: recentJoins } = useRecentJoins();

  return (
    <div className="flex flex-wrap items-start justify-between gap-4 pb-6 animate-fade-in">
      <div>
        <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-tight">
          {greetingPhrase()}
          {firstName ? <>, <span className="font-serif italic text-primary">{firstName}</span></> : null}
        </h1>
        <p className="text-sm text-muted-foreground mt-1">Live view of everything at your gym.</p>
      </div>
      <div className="flex items-center gap-3">
        {recentJoins && recentJoins.length > 0 ? (
          <div className="hidden sm:flex items-center -space-x-3" title="Recently joined members">
            {recentJoins.map((m) => (
              <Avatar key={m.id} className="h-9 w-9 border-2 border-background">
                {m.photo_url ? <img src={m.photo_url} alt={m.full_name ?? ""} /> : null}
                <AvatarFallback className="text-xs">{initials(m.full_name)}</AvatarFallback>
              </Avatar>
            ))}
          </div>
        ) : null}
        <Button asChild size="sm" variant="outline"><Link to="/billing/new"><Receipt className="h-4 w-4 mr-1" /> New invoice</Link></Button>
        <Button asChild size="sm" className="gradient-primary text-primary-foreground"><Link to="/members/new"><Plus className="h-4 w-4 mr-1" /> Add member</Link></Button>
      </div>
    </div>
  );
}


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


function StatCard({
  title, value, icon: Icon, tone, index = 0,
}: { title: string; value: number; icon: React.ComponentType<{ className?: string }>; tone: string; index?: number }) {
  return (
    <Card className="card-hover animate-stagger" style={{ "--stagger": Math.min(index, 5) } as React.CSSProperties}>
      <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
        <div className={`h-9 w-9 rounded-lg flex items-center justify-center ${tone}`}>
          <Icon className="h-4 w-4" />
        </div>
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-display font-bold tracking-tight"><CountUp value={value} /></div>
      </CardContent>
    </Card>
  );
}

function DashboardPage() {
  const { data, isLoading } = useDashboard();

  if (isLoading || !data) {
    return (
      <div>
        <DashboardHeader />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-28 rounded-xl" />)}
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 mt-4">
          {Array.from({ length: 2 }).map((_, i) => <Skeleton key={i} className="h-28 rounded-xl" />)}
        </div>
      </div>
    );
  }

  return (
    <div>
      <DashboardHeader />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <Link to="/members" search={{ status: "active" }} className="block">
          <StatCard index={0} title="Active members" value={data.activeCount} icon={Users} tone="bg-primary/10 text-primary" />
        </Link>
        <Link to="/members" search={{ status: "expiring_soon" }} className="block">
          <StatCard index={1} title="Expiring in 7d" value={data.expiringCount} icon={AlertTriangle} tone="bg-warning/15 text-warning" />
        </Link>
        <Link to="/leads" search={{ due: true }} className="block">
          <StatCard index={2} title="Follow-ups due" value={data.followUpsDue} icon={Bell} tone="bg-destructive/10 text-destructive" />
        </Link>
        <Link to="/pt" search={{ today: true }} className="block">
          <StatCard index={3} title="PT sessions today" value={data.ptToday} icon={Dumbbell} tone="bg-chart-3/15 text-chart-3" />
        </Link>
        <Link to="/members" search={{ status: "frozen" }} className="block">
          <StatCard index={4} title="Frozen memberships" value={data.frozenCount} icon={Snowflake} tone="bg-muted text-muted-foreground" />
        </Link>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 mt-4">
        <Link to="/members" search={{ status: "new_mtd" }} className="block">
          <StatCard index={5} title="New joins (MTD)" value={data.newJoins} icon={UserPlus} tone="bg-success/15 text-success" />
        </Link>
        <Link to="/billing" search={{ pending: true }} className="block">
          <StatCard index={6} title="Invoices pending" value={data.duePayments} icon={Receipt} tone="bg-warning/15 text-warning" />
        </Link>
      </div>


      <Card className="mt-6">
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base font-display">Expiring this week</CardTitle>
            <p className="text-xs text-muted-foreground mt-1">Reach out and renew.</p>
          </div>
          <Button asChild variant="ghost" size="sm">
            <Link to="/members" search={{ status: "expiring_soon" }}>See all <ArrowRight className="h-3.5 w-3.5 ml-1" /></Link>
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          {data.expiringList.length === 0 ? (
            <div className="p-8 text-center text-sm text-muted-foreground">Nobody expiring in the next 7 days. Nice.</div>
          ) : (
            <div className="divide-y">
              {data.expiringList.filter(m => m.id).map((m) => (
                <ExpiringRow key={m.id!} m={{ id: m.id!, full_name: m.full_name, expiry_date: m.expiry_date, phone: m.phone }} />
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <LeadsWidget />
    </div>
  );
}

const sourceLabels: Record<string, string> = {
  walk_in: "Walk-in", phone_inquiry: "Phone Inquiry", referral: "Referral",
  instagram: "Instagram", google: "Google", whatsapp_inquiry: "WhatsApp", other: "Other",
};

function LeadsWidget() {
  const { data } = useQuery({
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

  if (!data) return null;

  const openWA = (e: React.MouseEvent, phone: string, name: string) => {
    e.preventDefault();
    e.stopPropagation();
    const msg = `Hi ${name.split(" ")[0]}, this is Fitness Dream — just following up on your inquiry. Let us know how we can help!`;
    openWhatsApp(phone, msg);
  };

  return (
    <div className="grid gap-6 md:grid-cols-3 mt-6">
      <Card className="md:col-span-2">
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
                className="p-3 rounded-lg border card-hover animate-stagger"
                style={{ "--stagger": Math.min(i, 5) } as React.CSSProperties}
              >
                <div className="text-xs text-muted-foreground">{s.name}</div>
                <div className="text-2xl font-display font-bold tabular-nums">{s.count}</div>
              </Link>
            ))}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base font-display">Follow-ups due today</CardTitle>
            <p className="text-xs text-muted-foreground mt-1">Leads waiting on a reply.</p>
          </div>
          <Badge variant="outline" className="bg-destructive/10 text-destructive border-destructive/30">{data.dueToday.length}</Badge>
        </CardHeader>
        <CardContent className="p-0">
          {data.dueToday.length === 0 ? (
            <div className="p-6 text-center text-sm text-muted-foreground">All caught up.</div>
          ) : (
            <div className="divide-y">
              {data.dueToday.slice(0, 6).map(l => {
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
      </Card>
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
    <div className="flex items-center justify-between p-4 gap-4">
      <div className="min-w-0">
        <Link to="/members/$id" params={{ id: m.id }} className="font-medium story-link">{m.full_name}</Link>
        <div className="text-xs text-muted-foreground">
          Expires {fmtDate(m.expiry_date)} · <span className={daysLeft < 0 ? "text-destructive" : "text-warning"}>{daysLeft < 0 ? `Overdue ${daysLabel}` : `in ${daysLabel}`}</span>
        </div>
      </div>
      <Button size="sm" variant="outline" onClick={send} className="gap-1" title="Send renewal reminder">
        <MessageCircle className="h-3.5 w-3.5" /> Remind
      </Button>
    </div>
  );
}


