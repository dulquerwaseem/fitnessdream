import { supabase } from "@/integrations/supabase/client";
import { openWhatsApp, renderTemplate } from "@/lib/phone";
import { generateInvoicePdf, toPdfInput, type InvoiceArgs } from "@/lib/pdf";
import { fmtCurrency } from "@/lib/format";
import { toast } from "sonner";

const SIGNED_URL_SECONDS = 60 * 60 * 24 * 90; // 90 days

const DEFAULT_INVOICE_TEMPLATE =
  "Hi {{name}}, your invoice #{{invoice_number}} is ready.\n\n" +
  "Total {{currency}}{{total}}, Paid {{currency}}{{paid}} ({{status}}). {{trainer_line}}\n\n" +
  "{{invoice_link_line}}";

export type InvoiceShareData = InvoiceArgs & {
  /** The invoice's own id — used as the storage path, independent of the PDF's `invoice.number`. */
  invoiceId: string;
};

/**
 * Generates the invoice PDF and uploads it to the private "invoices" bucket
 * at a path keyed by the invoice's id (unguessable, stable across re-shares
 * so a later top-up's re-upload overwrites the same object), then returns a
 * signed URL valid for 90 days. Returns `{ link: null, error }` instead of
 * throwing so callers can fall back to a text-only message.
 */
export async function createInvoiceLink(data: InvoiceShareData): Promise<{ link: string | null; error?: string }> {
  try {
    const doc = generateInvoicePdf(toPdfInput(data));
    const blob = doc.output("blob");
    const path = `${data.invoiceId}/invoice-${data.invoice.number}.pdf`;
    const up = await supabase.storage.from("invoices").upload(path, blob, {
      contentType: "application/pdf", upsert: true,
    });
    if (up.error) throw up.error;
    const signed = await supabase.storage.from("invoices").createSignedUrl(path, SIGNED_URL_SECONDS);
    if (signed.error) throw signed.error;
    return { link: signed.data.signedUrl };
  } catch (e: any) {
    return { link: null, error: e?.message ?? "unknown error" };
  }
}

/** Renders the invoice WhatsApp message — same shape whether or not a link was created. */
export function buildInvoiceMessage(
  data: Pick<InvoiceShareData, "invoice" | "trainerName">,
  memberName: string | null | undefined,
  gymName: string | null | undefined,
  link: string | null,
  customTemplate?: string | null,
): string {
  const total = Number(data.invoice.total);
  const paid = Number(data.invoice.amount_paid);
  const balance = Math.max(0, total - paid);
  const isPaid = balance <= 0.001;
  const status = isPaid ? "Paid in full" : `Balance ${fmtCurrency(balance)} due`;
  const trainerLine = data.trainerName ? `Trainer: ${data.trainerName}.` : "";
  const linkLine = link ? `View/download your invoice: ${link}` : "";

  const tpl = customTemplate && customTemplate.trim() ? customTemplate : DEFAULT_INVOICE_TEMPLATE;
  // Back-compat: an admin-customized template written for the old
  // {{invoice_link}} token (no {{invoice_link_line}}) still gets the link.
  const withLinkLine = tpl.includes("{{invoice_link_line}}") || tpl.includes("{{invoice_link}}")
    ? tpl
    : `${tpl}\n\n{{invoice_link_line}}`;

  return renderTemplate(withLinkLine, {
    name: memberName ?? "",
    invoice_number: data.invoice.number,
    currency: "₹",
    amount: total.toLocaleString("en-IN"),
    total: total.toLocaleString("en-IN"),
    paid: paid.toLocaleString("en-IN"),
    balance: balance.toLocaleString("en-IN"),
    status,
    trainer_line: trainerLine,
    gym: gymName ?? "Fitness Dream",
    invoice_link: link ?? "",
    invoice_link_line: linkLine,
  }).trim();
}

/**
 * Full "Share Invoice" flow: generate + upload the PDF, build the WhatsApp
 * message (invoice number/total/paid/balance/trainer + link), and open
 * WhatsApp. If the upload/link step fails, falls back to the same message
 * without a link and shows a toast explaining the link couldn't be created
 * — the message is never silently skipped. Logs to messages_log when a
 * memberId is given.
 */
export async function shareInvoiceOnWhatsApp(params: InvoiceShareData & {
  memberId?: string | null;
  memberName?: string | null;
  memberPhone?: string | null;
  whatsappCountryCode?: string | null;
  gymName?: string | null;
  customTemplate?: string | null;
}): Promise<void> {
  const t = toast.loading("Preparing invoice…");
  const { link, error } = await createInvoiceLink(params);
  toast.dismiss(t);
  if (error) {
    toast.message("Could not create invoice link — sent a text-only message instead.", { description: error });
  }
  const msg = buildInvoiceMessage(params, params.memberName, params.gymName, link, params.customTemplate);
  openWhatsApp(params.memberPhone ?? "", msg, params.whatsappCountryCode ?? "91");
  if (params.memberId) {
    supabase.from("messages_log").insert({
      member_id: params.memberId, channel: "whatsapp", template_key: "invoice", body: msg,
    });
  }
}
