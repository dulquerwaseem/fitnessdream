import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { useTrainers } from "@/hooks/use-trainers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MoneyInput } from "@/components/money-input";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger, DialogFooter,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { splitMismatch, useSplitPayment, SplitPaymentFields } from "@/components/split-payment";
import { fmtCurrency, todayISO } from "@/lib/format";
import { downloadInvoicePdf } from "@/lib/pdf";
import { createInvoiceLink, buildInvoiceMessage } from "@/lib/invoice-share";
import { openWhatsApp } from "@/lib/phone";
import { toast } from "sonner";
import { ChevronsUpDown, Download, Info, MessageCircle, RefreshCcw } from "lucide-react";

type FixedMember = { id: string; full_name: string; phone: string | null };

export type EditablePtEnrollment = {
  id: string;
  trainer_id: string | null;
  program_name: string | null;
  sessions_total: number | null;
  starts_on: string;
  expires_on: string | null;
  cost: number | null;
};

type AddedState = {
  memberId: string;
  memberName: string;
  phone: string;
  total: number;
  paid: number;
  balance: number;
  invoiceId: string | null;
  invoiceNumber: string | null;
  enrollmentId: string;
  invoiceFailed: boolean;
};

/**
 * Shared "Enroll PT" / "Edit PT enrollment" flow:
 * - Create mode (no `enrollment` prop): pick (or use a fixed) member, trainer,
 *   program name, session count (informational only), start/end date, and
 *   cost — save creates the pt_enrollments row and its invoice (mirroring
 *   the Add Member flow), then shows the same kind of post-save popup
 *   (WhatsApp / download PDF / view member).
 * - Edit mode (`enrollment` prop supplied): same form, pre-filled, but save
 *   only updates the pt_enrollments row — it never creates or touches any
 *   invoice/payment, even if cost changes (a visible note says so).
 *
 * Uncontrolled by default (pass `trigger`); pass `open`/`onOpenChange` to
 * control it externally instead (e.g. opened from a row's "..." menu).
 */
export function PtEnrollDialog({
  fixedMember,
  trigger,
  enrollment,
  open: openProp,
  onOpenChange,
}: {
  fixedMember?: FixedMember;
  trigger?: React.ReactNode;
  enrollment?: EditablePtEnrollment;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const isEdit = !!enrollment;
  const [internalOpen, setInternalOpen] = useState(false);
  const isControlled = openProp !== undefined;
  const open = isControlled ? openProp : internalOpen;
  const setOpen = isControlled ? onOpenChange! : setInternalOpen;

  const [memberPickerOpen, setMemberPickerOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [added, setAdded] = useState<AddedState | null>(null);
  const [waMessage, setWaMessage] = useState("");

  const [memberId, setMemberId] = useState(fixedMember?.id ?? "");
  const [trainerId, setTrainerId] = useState("");
  const [programName, setProgramName] = useState("");
  const [sessionsTotal, setSessionsTotal] = useState(10);
  const [startsOn, setStartsOn] = useState(todayISO());
  const [expiresOn, setExpiresOn] = useState("");
  const [cost, setCost] = useState(0);
  const split = useSplitPayment();

  // Populate (edit) or reset (create) the form whenever the dialog opens.
  useEffect(() => {
    if (!open) return;
    if (enrollment) {
      setTrainerId(enrollment.trainer_id ?? "");
      setProgramName(enrollment.program_name ?? "");
      setSessionsTotal(enrollment.sessions_total ?? 0);
      setStartsOn(enrollment.starts_on);
      setExpiresOn(enrollment.expires_on ?? "");
      setCost(Number(enrollment.cost ?? 0));
    } else {
      setMemberId(fixedMember?.id ?? "");
      setTrainerId("");
      setProgramName("");
      setSessionsTotal(10);
      setStartsOn(todayISO());
      setExpiresOn("");
      setCost(0);
      split.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, enrollment?.id]);

  const { data: members } = useQuery({
    queryKey: ["members-brief"],
    enabled: !fixedMember && open,
    queryFn: async () => (await supabase.from("members").select("id, full_name, phone").is("deleted_at", null).order("full_name")).data ?? [],
  });
  const { data: trainers } = useTrainers();
  const { data: gym } = useQuery({
    queryKey: ["gym-settings"],
    queryFn: async () => (await supabase.from("gym_settings").select("*").maybeSingle()).data,
  });

  const chosenMember = fixedMember ?? members?.find((m) => m.id === memberId);

  const invoiceMessage = (invoiceNumber: string | null, total: number, paid: number, link?: string | null) =>
    buildInvoiceMessage({ number: invoiceNumber ?? "pending", total, amount_paid: paid }, chosenMember?.full_name, link ?? null);

  const pdfArgsFor = (invoiceNumber: string, total: number, paid: number) => ({
    invoice: {
      number: invoiceNumber,
      issued_at: new Date().toISOString(),
      subtotal: total,
      total,
      amount_paid: paid,
      notes: null,
      period_start: startsOn,
      period_end: expiresOn || null,
    },
    items: [{ description: `PT — ${programName}`, qty: 1, unit_price: total, amount: total }],
    member: { full_name: chosenMember?.full_name ?? undefined, phone: chosenMember?.phone ?? undefined },
    gym: gym as any,
    paymentSplit: {
      ...(split.cash > 0 ? { cash: split.cash } : {}),
      ...(split.upi > 0 ? { upi: split.upi } : {}),
      ...(split.card > 0 ? { card: split.card } : {}),
    },
    trainerName: trainers?.find((t) => t.id === trainerId)?.full_name ?? null,
    payments: [
      ...(split.cash > 0 ? [{ paid_at: new Date().toISOString(), mode: "cash", amount: split.cash }] : []),
      ...(split.upi > 0 ? [{ paid_at: new Date().toISOString(), mode: "upi", amount: split.upi }] : []),
      ...(split.card > 0 ? [{ paid_at: new Date().toISOString(), mode: "card", amount: split.card }] : []),
    ],
  });

  const attachInvoiceLink = async (invoiceId: string, invoiceNumber: string, total: number, paid: number) => {
    const { link } = await createInvoiceLink({ invoiceId, ...pdfArgsFor(invoiceNumber, total, paid) });
    if (link) setWaMessage(invoiceMessage(invoiceNumber, total, paid, link));
  };

  // Creates the invoice + invoice_items for an already-saved enrollment, and
  // links it back via pt_enrollments.invoice_id. Never throws — returns an
  // error field so the caller can offer a Retry, same pattern as Add Member.
  // Only ever called from the CREATE path — editing never calls this.
  const createPtInvoice = async (enrollmentId: string, memberIdForInvoice: string) => {
    const total = Number(cost);
    const paid = split.entered;
    const { data: inv, error: invErr } = await supabase
      .from("invoices")
      .insert({
        member_id: memberIdForInvoice,
        subtotal: total,
        total,
        amount_paid: paid,
        status: paid <= 0 ? "unpaid" : paid >= total ? "paid" : "partial",
        notes: `PT: ${programName}`,
        period_start: startsOn,
        period_end: expiresOn || null,
      })
      .select("id, number")
      .single();
    if (invErr || !inv) return { invoiceId: null, invoiceNumber: null, error: invErr };

    await supabase.from("invoice_items").insert({
      invoice_id: inv.id,
      description: `PT — ${programName}`,
      qty: 1,
      unit_price: total,
      amount: total,
    });
    const payRows = split.rows({ member_id: memberIdForInvoice, invoice_id: inv.id as string });
    if (payRows.length) await supabase.from("payments").insert(payRows);
    await supabase.from("pt_enrollments" as any).update({ invoice_id: inv.id } as any).eq("id", enrollmentId);

    return { invoiceId: inv.id as string, invoiceNumber: inv.number as string, error: null };
  };

  const retryInvoice = async () => {
    if (!added) return;
    setRetrying(true);
    const result = await createPtInvoice(added.enrollmentId, added.memberId);
    setRetrying(false);
    if (result.invoiceId) {
      setAdded((a) => (a ? { ...a, invoiceId: result.invoiceId, invoiceNumber: result.invoiceNumber, invoiceFailed: false } : a));
      setWaMessage(invoiceMessage(result.invoiceNumber, added.total, added.paid));
      toast.success("Invoice created");
      attachInvoiceLink(result.invoiceId!, result.invoiceNumber!, added.total, added.paid);
    } else {
      toast.error("Invoice failed again", { description: result.error?.message });
    }
  };

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["pt-enrollments"] });
    qc.invalidateQueries({ queryKey: ["member-pt"] });
  };

  const saveEdit = async () => {
    if (!enrollment) return;
    if (!trainerId) return toast.error("Select a trainer");
    if (!programName.trim()) return toast.error("Enter a program name");
    if (!startsOn || !expiresOn) return toast.error("Enter start date and validity (end date)");
    if (Number(cost) <= 0) return toast.error("Enter a cost");

    setSaving(true);
    const { error } = await supabase
      .from("pt_enrollments")
      .update({
        trainer_id: trainerId,
        program_name: programName.trim(),
        sessions_total: Number(sessionsTotal) || 0,
        starts_on: startsOn,
        expires_on: expiresOn,
        cost: Number(cost),
      } as any)
      .eq("id", enrollment.id);
    setSaving(false);
    if (error) return toast.error(error.message);
    toast.success("PT enrollment updated");
    invalidate();
    setOpen(false);
  };

  const saveNew = async () => {
    if (!chosenMember) return toast.error("Select a member");
    if (!trainerId) return toast.error("Select a trainer");
    if (!programName.trim()) return toast.error("Enter a program name");
    if (!startsOn || !expiresOn) return toast.error("Enter start date and validity (end date)");
    if (Number(cost) <= 0) return toast.error("Enter a cost");
    if (split.entered > Number(cost) + 0.004) {
      return toast.error("Amount paid cannot exceed the cost");
    }

    setSaving(true);
    const { data: newEnrollment, error: enrollErr } = await supabase
      .from("pt_enrollments")
      .insert({
        member_id: chosenMember.id,
        trainer_id: trainerId,
        package_id: null,
        program_name: programName.trim(),
        sessions_total: Number(sessionsTotal) || 0,
        sessions_used: 0,
        starts_on: startsOn,
        expires_on: expiresOn,
        cost: Number(cost),
      } as any)
      .select("id")
      .single();
    if (enrollErr || !newEnrollment) {
      setSaving(false);
      return toast.error(enrollErr?.message ?? "Could not create enrollment");
    }

    const result = await createPtInvoice(newEnrollment.id, chosenMember.id);
    const invoiceFailed = !result.invoiceId;
    if (invoiceFailed) {
      toast.error("Enrollment saved but invoice failed", {
        description: result.error?.message,
        action: { label: "Retry", onClick: () => retryInvoice() },
      });
    } else {
      toast.success("PT enrollment added");
    }

    setSaving(false);
    const paid = split.entered;
    const balance = Math.max(0, Number(cost) - paid);
    setWaMessage(invoiceMessage(result.invoiceNumber, Number(cost), paid));
    setAdded({
      memberId: chosenMember.id,
      memberName: chosenMember.full_name,
      phone: chosenMember.phone ?? "",
      total: Number(cost),
      paid,
      balance,
      invoiceId: result.invoiceId,
      invoiceNumber: result.invoiceNumber,
      enrollmentId: newEnrollment.id,
      invoiceFailed,
    });
    if (result.invoiceId && result.invoiceNumber) {
      attachInvoiceLink(result.invoiceId, result.invoiceNumber, Number(cost), paid);
    }
    invalidate();
    setOpen(false);
  };

  const goToMember = () => {
    if (!added) return;
    setAdded(null);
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
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        {trigger ? <DialogTrigger asChild>{trigger}</DialogTrigger> : null}
        <DialogContent>
          <DialogHeader><DialogTitle>{isEdit ? "Edit PT enrollment" : "Enroll PT"}</DialogTitle></DialogHeader>
          <div className="grid gap-3">
            {!fixedMember && (
              <div className="space-y-1">
                <Label>Member</Label>
                <Popover open={memberPickerOpen} onOpenChange={setMemberPickerOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      variant="outline"
                      role="combobox"
                      aria-expanded={memberPickerOpen}
                      className="w-full justify-between font-normal"
                    >
                      <span className="truncate">
                        {chosenMember ? `${chosenMember.full_name}${chosenMember.phone ? ` · ${chosenMember.phone}` : ""}` : "Search by name or phone…"}
                      </span>
                      <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                    <Command>
                      <CommandInput placeholder="Search by name or phone..." />
                      <CommandList>
                        <CommandEmpty>No member found.</CommandEmpty>
                        <CommandGroup>
                          {members?.map((m) => (
                            <CommandItem
                              key={m.id}
                              value={`${m.full_name} ${m.phone ?? ""}`}
                              onSelect={() => { setMemberId(m.id); setMemberPickerOpen(false); }}
                            >
                              <span className="truncate">{m.full_name}</span>
                              <span className="ml-auto text-xs text-muted-foreground">{m.phone}</span>
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              </div>
            )}
            <div className="space-y-1">
              <Label>Trainer</Label>
              <Select value={trainerId} onValueChange={setTrainerId}>
                <SelectTrigger><SelectValue placeholder="Select trainer" /></SelectTrigger>
                <SelectContent>{trainers?.map((t) => <SelectItem key={t.id} value={t.id}>{t.full_name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1"><Label>Program name</Label><Input value={programName} onChange={(e) => setProgramName(e.target.value)} placeholder="e.g. Strength training" /></div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1"><Label>Number of sessions</Label><Input type="number" min={0} value={sessionsTotal} onChange={(e) => setSessionsTotal(Number(e.target.value))} /></div>
              <div className="space-y-1"><Label>Cost</Label><MoneyInput value={cost} onChange={setCost} /></div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1"><Label>Start date</Label><Input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} /></div>
              <div className="space-y-1"><Label>Validity (end date)</Label><Input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} /></div>
            </div>
            {isEdit ? (
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                Changing the cost here won't create a new invoice or change the existing one — it only updates this enrollment's own record.
              </p>
            ) : (
              <div className="space-y-1">
                <Label>Amount paid now</Label>
                <SplitPaymentFields split={split} />
                <p className={split.entered > Number(cost) + 0.004 ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                  Entered {fmtCurrency(split.entered)} of {fmtCurrency(cost)}, balance {fmtCurrency(Math.max(0, Number(cost) - split.entered))}
                  {split.entered > Number(cost) + 0.004 ? " — amount paid cannot exceed the cost" : ""}
                </p>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              className="gradient-primary text-primary-foreground"
              disabled={saving || (!isEdit && split.entered > Number(cost) + 0.004)}
              onClick={isEdit ? saveEdit : saveNew}
            >
              {saving ? "Saving…" : isEdit ? "Save changes" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!added} onOpenChange={(next) => { if (!next) goToMember(); }}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>PT enrollment added</DialogTitle>
            <DialogDescription>
              {added?.invoiceFailed
                ? "The enrollment was saved, but the invoice could not be created yet."
                : "The enrollment and invoice were created successfully."}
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
                <Label>Message (editable)</Label>
                <Textarea value={waMessage} onChange={(e) => setWaMessage(e.target.value)} rows={5} className="w-full resize-y max-h-60" />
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
            <Button type="button" variant="outline" onClick={goToMember} className="w-full sm:w-auto">Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
