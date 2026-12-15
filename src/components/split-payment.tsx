import { useState } from "react";
import { Label } from "@/components/ui/label";
import { MoneyInput } from "@/components/money-input";

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** Cents-safe equality check for "does the split add up to the target". */
export function splitMismatch(entered: number, target: number): boolean {
  return Math.abs(round2(target) - round2(entered)) > 0.004;
}

export type PaymentRow = { mode: "cash" | "upi" | "card"; amount: number };

/**
 * Cash/UPI/Card amount state for one payment event. `rows(base)` returns one
 * row per non-zero field — merge in member_id/invoice_id/paid_at etc. via
 * `base` and pass the result straight to a single `payments.insert(...)`
 * call, so a split payment is always written as one request.
 */
export function useSplitPayment() {
  const [cash, setCash] = useState(0);
  const [upi, setUpi] = useState(0);
  const [card, setCard] = useState(0);
  const entered = round2(cash + upi + card);

  const reset = () => {
    setCash(0);
    setUpi(0);
    setCard(0);
  };

  function rows<T extends Record<string, unknown>>(base: T): Array<T & PaymentRow> {
    return (
      [
        ["cash", cash],
        ["upi", upi],
        ["card", card],
      ] as const
    )
      .filter(([, amount]) => amount > 0)
      .map(([mode, amount]) => ({ ...base, mode, amount }));
  }

  return { cash, setCash, upi, setUpi, card, setCard, entered, reset, rows };
}

/** Just the three inputs — callers render their own summary/validation line, since "entered must exactly match X" (Add Payment, New Invoice…) and "entered must not exceed X" (Add Member, Renew) read differently. */
export function SplitPaymentFields({ split }: { split: ReturnType<typeof useSplitPayment> }) {
  return (
    <div className="grid grid-cols-3 gap-2">
      <div className="space-y-1"><Label className="text-xs">Cash</Label><MoneyInput value={split.cash} onChange={split.setCash} /></div>
      <div className="space-y-1"><Label className="text-xs">UPI</Label><MoneyInput value={split.upi} onChange={split.setUpi} /></div>
      <div className="space-y-1"><Label className="text-xs">Card</Label><MoneyInput value={split.card} onChange={split.setCard} /></div>
    </div>
  );
}
