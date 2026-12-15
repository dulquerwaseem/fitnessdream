import { todayISO, localISO } from "@/lib/format";

export function computeStatus(m: any): string {
  if (!m) return "expired";
  const today = todayISO();
  // Mirrors members_with_status: frozen only while frozen_until is unset
  // (frozen indefinitely) or still in the future — self-heals to the real
  // status the instant frozen_until passes, even before anyone unfreezes.
  if (m.frozen_at && (!m.frozen_until || m.frozen_until >= today)) return "frozen";
  if (!m.expiry_date) return "expired";
  if (m.expiry_date < today) return "expired";
  const soon = new Date(); soon.setDate(soon.getDate() + 7);
  if (m.expiry_date <= localISO(soon)) return "expiring_soon";
  return "active";
}
