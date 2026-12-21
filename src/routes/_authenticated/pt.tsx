import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/page-header";
import { PtEnrollDialog } from "@/components/pt-enroll-dialog";
import { PtEnrollmentRowMenu } from "@/components/pt-enrollment-row-menu";
import { fmtCurrency, fmtDate, todayISO } from "@/lib/format";
import { Plus, Dumbbell, Search } from "lucide-react";

export const Route = createFileRoute("/_authenticated/pt")({
  head: () => ({
    meta: [
      { title: "Personal Training — Fitness Dream" },
      { name: "description", content: "Members enrolled in personal training." },
    ],
  }),
  component: PTPage,
});

function PTPage() {
  const [search, setSearch] = useState("");

  const { data: enrollments, isLoading } = useQuery({
    queryKey: ["pt-enrollments"],
    queryFn: async () => ((await supabase.from("pt_enrollments")
      .select("*, member:members!pt_enrollments_member_id_fkey(full_name, phone), trainer:staff!pt_enrollments_trainer_id_fkey(full_name), package:pt_packages!pt_enrollments_package_id_fkey(name), invoice:invoices!pt_enrollments_invoice_id_fkey(number)")
      .is("deleted_at", null)
      .order("created_at", { ascending: false })).data ?? []) as any[],
  });

  const today = todayISO();
  const q = search.trim().toLowerCase();
  const filtered = (enrollments ?? []).filter((e) => {
    if (!q) return true;
    const mem = e.member as { full_name?: string; phone?: string } | null;
    return (mem?.full_name ?? "").toLowerCase().includes(q) || (mem?.phone ?? "").includes(q);
  });

  return (
    <div>
      <PageHeader
        title="Personal Training"
        description="Members enrolled in personal training."
        actions={
          <PtEnrollDialog
            trigger={<Button className="gradient-primary text-primary-foreground"><Plus className="h-4 w-4 mr-1" /> Enroll PT</Button>}
          />
        }
      />

      <div className="relative mb-4 max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name or phone…"
          className="pl-9"
        />
      </div>

      {isLoading ? (
        <div className="grid gap-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)}</div>
      ) : filtered.length === 0 ? (
        <Card className="border-dashed"><CardContent className="py-16 text-center">
          <Dumbbell className="h-10 w-10 mx-auto text-muted-foreground mb-3" />
          <p className="text-muted-foreground">{q ? "No matching PT enrollments." : "No PT enrollments yet."}</p>
        </CardContent></Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="divide-y">
              {filtered.map((e: any) => {
                const mem = e.member as { full_name?: string; phone?: string } | null;
                const tr = e.trainer as { full_name?: string } | null;
                const programLabel = e.program_name ?? e.package?.name ?? "—";
                const expired = e.expires_on && e.expires_on < today;
                return (
                  <div key={e.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                    <div className="min-w-0 flex-1 basis-48">
                      <div className="font-medium truncate">{mem?.full_name ?? "—"}</div>
                      <div className="text-xs text-muted-foreground">{mem?.phone ?? "—"}</div>
                    </div>
                    <div className="min-w-0 flex-1 basis-40">
                      <div className="truncate">{programLabel}</div>
                      <div className="text-xs text-muted-foreground">Trainer: {tr?.full_name ?? "—"}</div>
                    </div>
                    <div className="text-xs text-muted-foreground whitespace-nowrap">
                      {fmtDate(e.starts_on)} – {fmtDate(e.expires_on)}
                    </div>
                    <div className="font-semibold whitespace-nowrap">{fmtCurrency(e.cost ?? 0)}</div>
                    <Badge variant="outline" className={expired ? "bg-destructive/10 text-destructive border-destructive/30" : "bg-success/15 text-success border-success/30"}>
                      {expired ? "Expired" : "Active"}
                    </Badge>
                    <PtEnrollmentRowMenu
                      enrollment={e}
                      memberId={e.member_id}
                      memberName={mem?.full_name ?? "—"}
                      memberPhone={mem?.phone ?? null}
                      invoiceNumber={e.invoice?.number}
                    />
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
