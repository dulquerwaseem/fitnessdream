import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useTrainers } from "@/hooks/use-trainers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { PageHeader } from "@/components/page-header";
import { MoneyInput } from "@/components/money-input";
import { normalizePhone, openWhatsApp } from "@/lib/phone";
import { addMonthsISO, fmtCurrency, fmtDate, todayISO } from "@/lib/format";
import { downloadInvoicePdf } from "@/lib/pdf";
import { createInvoiceLink } from "@/lib/invoice-share";
import { useSplitPayment, SplitPaymentFields } from "@/components/split-payment";
import { toast } from "sonner";
import { MessageCircle, Download, RefreshCcw } from "lucide-react";
import { z } from "zod";

const searchSchema = z.object({ leadId: z.string().optional() });
const UNASSIGNED = "__unassigned__";

export const Route = createFileRoute("/_authenticated/members/new")({
  validateSearch: (s) => searchSchema.parse(s),
  head: () => ({
    meta: [
      { title: "Add member — Fitness Dream" },
      { name: "description", content: "Add a new member to Fitness Dream." },
    ],
  }),
  component: NewMemberPage,
});

type AddedState = {
  memberId: string;
  memberName: string;
  phone: string;
  total: number;
  paid: number;
  balance: number;
  invoiceId: string | null;
  invoiceNumber: string | null;
  paymentRowIds: string[];
  invoiceFailed: boolean;
};

function NewMemberPage() {
  const navigate = useNavigate();
  const { leadId } = Route.useSearch();
  const { data: plans } = useQuery({
    queryKey: ["plans-active"],
    queryFn: async () => (await supabase.from("plans").select("*").eq("active", true).order("duration_months")).data ?? [],
  });
  const { data: trainers } = useTrainers();
  const { data: lead } = useQuery({
    queryKey: ["lead-for-convert", leadId],
    enabled: !!leadId,
    queryFn: async () => (await supabase.from("leads").select("*").eq("id", leadId!).maybeSingle()).data,
  });
  const { data: gym } = useQuery({
    queryKey: ["gym-settings"],
    queryFn: async () => (await supabase.from("gym_settings").select("*").maybeSingle()).data,
  });

  const [form, setForm] = useState({
    full_name: "",
    phone: "",
    email: "",
    address: "",
    dob: "",
    emergency_contact: "",
    plan_id: "",
    total_fee: 0,
    bonus_months: 0,
    start_date: todayISO(),
    trainer_id: "",
    notes: "",
  });
  const [saving, setSaving] = useState(false);
  const split = useSplitPayment();
  const [added, setAdded] = useState<AddedState | null>(null);
  const [waMessage, setWaMessage] = useState("");
  const [retrying, setRetrying] = useState(false);
  // Tracks whether the staff member has started editing the welcome message,
  // so a late-arriving invoice link (generated in the background after the
  // dialog opens) never overwrites their edits.
  const messageEditedRef = useRef(false);

  useEffect(() => {
    if (lead) {
      setForm(f => ({
        ...f,
        full_name: lead.full_name ?? f.full_name,
        phone: lead.phone ?? f.phone,
        email: lead.email ?? f.email,
        plan_id: lead.interested_plan_id ?? f.plan_id,
        notes: lead.notes ?? f.notes,
      }));
    }
  }, [lead]);

  const chosenPlan = plans?.find((p) => p.id === form.plan_id);
  const expiry = chosenPlan && form.start_date ? addMonthsISO(form.start_date, chosenPlan.duration_months + form.bonus_months) : "";
  const amountPaid = split.entered;
  const overpaid = amountPaid > Number(form.total_fee) + 0.004;

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  const trainerName = () => form.trainer_id && form.trainer_id !== UNASSIGNED
    ? trainers?.find(t => t.id === form.trainer_id)?.full_name ?? null
    : null;

  const welcomeMessage = (invoiceNumber: string | null, total: number, paid: number, balance: number, link?: string | null) => {
    const planLabel = chosenPlan?.name ?? "membership";
    const endDate = expiry || addMonthsISO(form.start_date, 1 + form.bonus_months);
    return `Welcome to Fitness Dream, ${form.full_name.trim()}! Your ${planLabel} membership is active from ${fmtDate(form.start_date)} to ${fmtDate(endDate)}. `
      + `Invoice ${invoiceNumber ?? "pending"}: Total ${fmtCurrency(total)}, Paid ${fmtCurrency(paid)}, Balance ${fmtCurrency(balance)}. `
      + (trainerName() ? `Trainer: ${trainerName()}. ` : "")
      + "See you at the gym!"
      + (link ? `\n\nView/download your invoice: ${link}` : "");
  };

  // Shared PDF-input shape used both for the Download PDF button and for
  // generating the WhatsApp share link — always built from the current
  // invoice/payment state, never cached, so a later top-up would regenerate
  // a fresh PDF showing the updated paid status.
  const pdfArgsFor = (invoiceNumber: string, total: number, paid: number) => ({
    invoice: {
      number: invoiceNumber,
      issued_at: new Date().toISOString(),
      subtotal: total,
      total,
      amount_paid: paid,
      notes: null,
      period_start: form.start_date,
      period_end: expiry || addMonthsISO(form.start_date, 1 + form.bonus_months),
    },
    items: [{
      description: `Membership — ${chosenPlan?.name ?? "custom"}`,
      qty: 1, unit_price: total, amount: total,
    }],
    member: { full_name: form.full_name.trim(), phone: form.phone.trim() },
    gym: gym as any,
    paymentSplit: {
      ...(split.cash > 0 ? { cash: split.cash } : {}),
      ...(split.upi > 0 ? { upi: split.upi } : {}),
      ...(split.card > 0 ? { card: split.card } : {}),
    },
    trainerName: trainerName(),
    payments: [
      ...(split.cash > 0 ? [{ paid_at: new Date().toISOString(), mode: "cash", amount: split.cash }] : []),
      ...(split.upi > 0 ? [{ paid_at: new Date().toISOString(), mode: "upi", amount: split.upi }] : []),
      ...(split.card > 0 ? [{ paid_at: new Date().toISOString(), mode: "card", amount: split.card }] : []),
    ],
  });

  // Best-effort: generates the invoice PDF, uploads it, and appends the
  // signed link to the welcome message — unless the staff member has
  // already started editing it. Runs in the background after the dialog
  // opens; a failure here is silent (no toast) since Download PDF / Send on
  // WhatsApp still work without a link, and the user hasn't asked for one yet.
  const attachInvoiceLink = async (invoiceId: string, invoiceNumber: string, total: number, paid: number, balance: number) => {
    const { link } = await createInvoiceLink({ invoiceId, ...pdfArgsFor(invoiceNumber, total, paid) });
    if (link && !messageEditedRef.current) {
      setWaMessage(welcomeMessage(invoiceNumber, total, paid, balance, link));
    }
  };

  // Attempts to create (or re-create, on retry) the membership invoice +
  // invoice_items for an already-saved member, linking any payment rows
  // that were recorded before the invoice existed. Returns the invoice
  // id/number on success, or null on failure (never throws).
  const createMembershipInvoice = async (memberId: string, paymentRowIds: string[]) => {
    const total = Number(form.total_fee);
    const { data: inv, error: invErr } = await supabase
      .from("invoices")
      .insert({
        member_id: memberId,
        subtotal: total,
        total,
        amount_paid: amountPaid,
        status: amountPaid <= 0 ? "unpaid" : amountPaid >= total ? "paid" : "partial",
        notes: `Membership: ${chosenPlan?.name ?? "custom"}${form.bonus_months ? ` (+${form.bonus_months} bonus month${form.bonus_months > 1 ? "s" : ""})` : ""}`,
        period_start: form.start_date,
        period_end: expiry || addMonthsISO(form.start_date, 1 + form.bonus_months),
        paid_cash: split.cash,
        paid_upi: split.upi,
      })
      .select("id, number")
      .single();
    if (invErr || !inv) return { invoiceId: null, invoiceNumber: null, error: invErr };

    await supabase.from("invoice_items").insert({
      invoice_id: inv.id,
      description: `Membership — ${chosenPlan?.name ?? "custom"}`,
      qty: 1,
      unit_price: total,
      amount: total,
    });
    if (paymentRowIds.length) {
      await supabase.from("payments").update({ invoice_id: inv.id }).in("id", paymentRowIds);
    }
    return { invoiceId: inv.id as string, invoiceNumber: inv.number as string, error: null };
  };

  const retryInvoice = async () => {
    if (!added) return;
    setRetrying(true);
    const result = await createMembershipInvoice(added.memberId, added.paymentRowIds);
    setRetrying(false);
    if (result.invoiceId) {
      setAdded(a => a ? { ...a, invoiceId: result.invoiceId, invoiceNumber: result.invoiceNumber, invoiceFailed: false } : a);
      setWaMessage(welcomeMessage(result.invoiceNumber, added.total, added.paid, added.balance));
      toast.success("Invoice created");
      attachInvoiceLink(result.invoiceId!, result.invoiceNumber!, added.total, added.paid, added.balance);
    } else {
      toast.error("Invoice failed again", { description: result.error?.message });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.full_name.trim() || !form.phone.trim()) {
      toast.error("Name and phone are required");
      return;
    }
    if (overpaid) {
      toast.error("Amount paid cannot exceed the total fee");
      return;
    }
    setSaving(true);
    const balance = Math.max(0, Number(form.total_fee) - amountPaid);
    const { data: member, error } = await supabase
      .from("members")
      .insert({
        full_name: form.full_name.trim(),
        phone: form.phone.trim(),
        phone_normalized: normalizePhone(form.phone),
        email: form.email || null,
        address: form.address || null,
        dob: form.dob || null,
        emergency_contact: form.emergency_contact || null,
        plan_id: form.plan_id || null,
        plan_type: chosenPlan?.name ?? null,
        total_fee: Number(form.total_fee),
        amount_paid: amountPaid,
        balance_due: balance,
        start_date: form.start_date,
        expiry_date: expiry || addMonthsISO(form.start_date, 1 + form.bonus_months),
        bonus_months: form.bonus_months,
        trainer_id: form.trainer_id && form.trainer_id !== UNASSIGNED ? form.trainer_id : null,
        notes: form.notes || null,
      })
      .select("id")
      .single();
    if (error) {
      setSaving(false);
      toast.error(error.message);
      return;
    }

    // Auto-create invoice + payment. Payments are written first (with no
    // invoice_id yet) so the money is never lost even if the invoice step
    // fails — createMembershipInvoice links them back in once it succeeds.
    let invoiceId: string | null = null;
    let invoiceNumber: string | null = null;
    let invoiceFailed = false;
    let paymentRowIds: string[] = [];
    if (Number(form.total_fee) > 0) {
      const payRows = split.rows({ member_id: member.id, invoice_id: null as string | null });
      if (payRows.length) {
        const { data: insertedPays } = await supabase.from("payments").insert(payRows).select("id");
        paymentRowIds = (insertedPays ?? []).map(p => p.id);
      }
      const result = await createMembershipInvoice(member.id, paymentRowIds);
      invoiceId = result.invoiceId;
      invoiceNumber = result.invoiceNumber;
      invoiceFailed = !result.invoiceId;
      if (invoiceFailed) {
        toast.error("Member added but invoice failed", {
          description: result.error?.message,
          action: { label: "Retry", onClick: () => retryInvoice() },
        });
      }
    }

    if (leadId) {
      // Find converted stage and link the lead
      const { data: convertedStage } = await supabase.from("lead_stages").select("id").eq("is_converted", true).limit(1).maybeSingle();
      await supabase.from("leads").update({
        converted_member_id: member.id,
        converted_at: new Date().toISOString(),
        stage_id: convertedStage?.id ?? undefined,
      }).eq("id", leadId);
      await supabase.from("lead_activities").insert({
        lead_id: leadId,
        kind: "system",
        body: `Converted to member ${form.full_name}`,
      });
    }

    setSaving(false);
    if (!invoiceFailed) toast.success(leadId ? "Lead converted to member" : "Member added");
    setWaMessage(welcomeMessage(invoiceNumber, Number(form.total_fee), amountPaid, balance));
    setAdded({
      memberId: member.id,
      memberName: form.full_name.trim(),
      phone: form.phone.trim(),
      total: Number(form.total_fee),
      paid: amountPaid,
      balance,
      invoiceId,
      invoiceNumber,
      paymentRowIds,
      invoiceFailed,
    });
    if (invoiceId && invoiceNumber) {
      attachInvoiceLink(invoiceId, invoiceNumber, Number(form.total_fee), amountPaid, balance);
    }
  };

  const goToMember = () => {
    if (!added) return;
    navigate({ to: "/members/$id", params: { id: added.memberId } });
  };

  const sendWhatsApp = () => {
    if (!added) return;
    openWhatsApp(added.phone, waMessage, gym?.whatsapp_country_code ?? "91");
  };

  const downloadPdf = () => {
    if (!added || !added.invoiceId || !added.invoiceNumber) return;
    downloadInvoicePdf(pdfArgsFor(added.invoiceNumber, added.total, added.paid));
  };

  return (
    <div className="max-w-3xl">
      <PageHeader title="Add member" description="Create a new membership record." />
      <form onSubmit={handleSubmit} className="space-y-6">
        <Card>
          <CardHeader><CardTitle className="text-base">Contact</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2"><Label>Full name *</Label><Input value={form.full_name} onChange={(e) => set("full_name", e.target.value)} required /></div>
            <div className="space-y-2"><Label>Phone *</Label><Input value={form.phone} onChange={(e) => set("phone", e.target.value)} required placeholder="+91 98765 43210" /></div>
            <div className="space-y-2"><Label>Email</Label><Input type="email" value={form.email} onChange={(e) => set("email", e.target.value)} /></div>
            <div className="space-y-2 sm:col-span-2"><Label>Address</Label><Input value={form.address} onChange={(e) => set("address", e.target.value)} /></div>
            <div className="space-y-2"><Label>Date of birth</Label><Input type="date" value={form.dob} onChange={(e) => set("dob", e.target.value)} /></div>
            <div className="space-y-2"><Label>Emergency contact</Label><Input value={form.emergency_contact} onChange={(e) => set("emergency_contact", e.target.value)} /></div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Membership</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Plan</Label>
              <Select value={form.plan_id} onValueChange={(v) => set("plan_id", v)}>
                <SelectTrigger><SelectValue placeholder="Select plan" /></SelectTrigger>
                <SelectContent>{plans?.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Assigned trainer</Label>
              <Select value={form.trainer_id} onValueChange={(v) => set("trainer_id", v)}>
                <SelectTrigger><SelectValue placeholder="Optional" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={UNASSIGNED}>Unassigned</SelectItem>
                  {trainers?.map((t) => <SelectItem key={t.id} value={t.id}>{t.full_name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2"><Label>Start date</Label><Input type="date" value={form.start_date} onChange={(e) => set("start_date", e.target.value)} /></div>
            <div className="space-y-2">
              <Label>Extra / bonus months</Label>
              <Select value={String(form.bonus_months)} onValueChange={(v) => set("bonus_months", Number(v))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {[0, 1, 2, 3].map(n => <SelectItem key={n} value={String(n)}>{n === 0 ? "None" : `+${n} month${n > 1 ? "s" : ""} (free)`}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2"><Label>End date (auto)</Label><Input value={expiry} readOnly className="bg-muted/50" /></div>
            <div className="space-y-2 sm:col-span-2"><Label>Total plan fee</Label><MoneyInput step="0.01" value={form.total_fee} onChange={(v) => set("total_fee", v)} /></div>
            <div className="space-y-2 sm:col-span-2">
              <Label>Amount paid now</Label>
              <SplitPaymentFields split={split} />
            </div>
            <p className={`sm:col-span-2 text-xs border-t pt-3 ${overpaid ? "text-destructive" : "text-muted-foreground"}`}>
              Paid {fmtCurrency(amountPaid)} of {fmtCurrency(form.total_fee)}, balance {fmtCurrency(Math.max(0, Number(form.total_fee) - amountPaid))}
              {overpaid ? " — amount paid cannot exceed the total fee" : ""}
            </p>
            <div className="space-y-2 sm:col-span-2"><Label>Notes</Label><Textarea value={form.notes} onChange={(e) => set("notes", e.target.value)} /></div>
          </CardContent>
        </Card>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => navigate({ to: "/members" })}>Cancel</Button>
          <Button type="submit" className="gradient-primary text-primary-foreground" disabled={saving || overpaid}>{saving ? "Saving…" : "Create member"}</Button>
        </div>
      </form>

      <Dialog open={!!added} onOpenChange={(open) => { if (!open) goToMember(); }}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Member added</DialogTitle>
            <DialogDescription>
              {added?.invoiceFailed
                ? "The member was saved, but the invoice could not be created yet."
                : "The member and invoice were created successfully."}
            </DialogDescription>
          </DialogHeader>
          {added ? (
            <div className="grid gap-3 min-w-0">
              <div className="grid grid-cols-2 gap-3 text-sm min-w-0">
                <div className="space-y-0.5 min-w-0">
                  <div className="text-xs text-muted-foreground">Invoice</div>
                  <div className="font-semibold truncate">{added.invoiceNumber ? `#${added.invoiceNumber}` : "Not created yet"}</div>
                </div>
                <div className="space-y-0.5 min-w-0">
                  <div className="text-xs text-muted-foreground">Total</div>
                  <div className="font-semibold truncate">{fmtCurrency(added.total)}</div>
                </div>
                <div className="space-y-0.5 min-w-0">
                  <div className="text-xs text-muted-foreground">Paid</div>
                  <div className="font-semibold text-success truncate">{fmtCurrency(added.paid)}</div>
                </div>
                <div className="space-y-0.5 min-w-0">
                  <div className="text-xs text-muted-foreground">Balance</div>
                  <div className="font-semibold text-destructive truncate">{fmtCurrency(added.balance)}</div>
                </div>
              </div>

              {added.invoiceFailed ? (
                <Button type="button" variant="outline" onClick={retryInvoice} disabled={retrying} className="gap-1 w-full sm:w-auto">
                  <RefreshCcw className="h-3.5 w-3.5" /> {retrying ? "Retrying…" : "Retry invoice"}
                </Button>
              ) : null}

              <div className="space-y-2 min-w-0">
                <Label>Welcome message (editable)</Label>
                <Textarea
                  value={waMessage}
                  onChange={(e) => { messageEditedRef.current = true; setWaMessage(e.target.value); }}
                  rows={5}
                  className="w-full resize-y max-h-60"
                />
              </div>
            </div>
          ) : null}
          <DialogFooter className="flex flex-row flex-wrap gap-2 sm:justify-end sm:space-x-0">
            <Button type="button" onClick={sendWhatsApp} className="w-full sm:w-auto gap-1 gradient-primary text-primary-foreground">
              <MessageCircle className="h-3.5 w-3.5" /> Send on WhatsApp
            </Button>
            <Button type="button" variant="outline" onClick={downloadPdf} disabled={!added?.invoiceId} className="w-full sm:w-auto gap-1">
              <Download className="h-3.5 w-3.5" /> Download invoice PDF
            </Button>
            <Button type="button" variant="outline" onClick={goToMember} className="w-full sm:w-auto">View member</Button>
            <Button type="button" variant="outline" onClick={goToMember} className="w-full sm:w-auto">Skip</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
