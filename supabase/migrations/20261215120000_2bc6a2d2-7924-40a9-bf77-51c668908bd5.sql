-- Freeze upgrade: frozen_until + auto-unfreeze (IST-aware).
-- The gym operates in IST; all date comparisons here use the IST calendar
-- day rather than CURRENT_DATE (which is whatever timezone the Postgres
-- session defaults to — UTC on Supabase), so "frozen until <date>" means
-- the IST calendar date the staff member actually picked.

BEGIN;

-- 0. Single source of truth for "today" in this feature's date math, so the
--    view, the unfreeze function and the cron sweep can never drift apart.
CREATE OR REPLACE FUNCTION public.today_ist()
RETURNS DATE
LANGUAGE sql
STABLE
AS $$
  SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date;
$$;

-- 1. New column — nullable so existing frozen members default to "frozen
--    indefinitely" (today's behavior) instead of being forced onto a date.
ALTER TABLE public.members
  ADD COLUMN IF NOT EXISTS frozen_until DATE;

COMMENT ON COLUMN public.members.frozen_until IS
  'IST calendar date the current freeze ends. NULL = frozen indefinitely (legacy/no end date). Set together with frozen_at when freezing from the dialog.';

-- 2. Shared unfreeze logic — used by BOTH the manual "Unfreeze" button (via
--    RPC) and the daily cron sweep, so the expiry-extension math is identical
--    whether the member is unfrozen early by staff or automatically on
--    schedule. Extension is based on days actually elapsed between frozen_at
--    and the moment of unfreeze (IST calendar days) — an early manual
--    unfreeze only extends by the days that actually passed, not by however
--    many days were originally picked in the dialog. When frozen_until is
--    set, the extension is capped at (frozen_until + 1 - frozen_at) so a late
--    unfreeze — cron missed a run, or nobody clicked Unfreeze for a few days
--    after the freeze lapsed — never credits more than the agreed freeze
--    window (+1 day grace for the day frozen_until itself falls on).
CREATE OR REPLACE FUNCTION public.unfreeze_member(p_member_id UUID)
RETURNS public.members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.members;
  v_frozen_date DATE;
  v_days INT;
BEGIN
  SELECT * INTO v_member FROM public.members WHERE id = p_member_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'member % not found', p_member_id;
  END IF;

  IF v_member.frozen_at IS NULL THEN
    RETURN v_member; -- already unfrozen, no-op
  END IF;

  v_frozen_date := (v_member.frozen_at AT TIME ZONE 'Asia/Kolkata')::date;
  v_days := public.today_ist() - v_frozen_date;

  IF v_member.frozen_until IS NOT NULL THEN
    v_days := LEAST(v_days, v_member.frozen_until + 1 - v_frozen_date);
  END IF;

  v_days := GREATEST(0, v_days);

  UPDATE public.members
  SET expiry_date = expiry_date + v_days,
      frozen_at = NULL,
      frozen_until = NULL
  WHERE id = p_member_id
  RETURNING * INTO v_member;

  RETURN v_member;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.unfreeze_member(UUID) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.unfreeze_member(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.unfreeze_member(UUID) TO authenticated;

-- 3. Daily sweep: auto-unfreeze anyone whose chosen end date has passed
--    (IST). Rows with frozen_until IS NULL (frozen indefinitely) are never
--    touched by the sweep — only the manual Unfreeze button clears those.
CREATE OR REPLACE FUNCTION public.auto_unfreeze_expired_members()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT id FROM public.members
    WHERE frozen_at IS NOT NULL
      AND frozen_until IS NOT NULL
      AND frozen_until < public.today_ist()
      AND deleted_at IS NULL
  LOOP
    PERFORM public.unfreeze_member(r.id);
  END LOOP;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.auto_unfreeze_expired_members() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.auto_unfreeze_expired_members() FROM anon;

-- 4. members_with_status: same columns, grants and security option as the
--    current view, plus frozen_until, and a status CASE that self-heals to
--    'active'/'expiring_soon'/'expired' the instant frozen_until (IST) has
--    passed — even before the cron sweep or a manual unfreeze has run.
DROP VIEW IF EXISTS public.members_with_status;
CREATE VIEW public.members_with_status AS
SELECT id, legacy_id, full_name, phone, phone_normalized, email, address, dob,
       emergency_contact, photo_url, plan_id, plan_type, total_fee, amount_paid,
       balance_due, start_date, expiry_date, frozen_at, frozen_until, trainer_id, notes,
       created_at, updated_at, deleted_at,
       CASE
         WHEN frozen_at IS NOT NULL AND (frozen_until IS NULL OR frozen_until >= public.today_ist())
           THEN 'frozen'::member_status
         WHEN expiry_date < public.today_ist() THEN 'expired'::member_status
         WHEN expiry_date <= (public.today_ist() + '7 days'::interval) THEN 'expiring_soon'::member_status
         ELSE 'active'::member_status
       END AS status,
       expiry_date - public.today_ist() AS days_until_expiry
FROM members m
WHERE deleted_at IS NULL;

ALTER VIEW public.members_with_status SET (security_invoker = true);
GRANT SELECT ON public.members_with_status TO authenticated;
GRANT SELECT ON public.members_with_status TO service_role;

-- 5. pg_cron: run the sweep daily. Assumes the pg_cron extension is already
--    enabled (via the Dashboard). 18:35 UTC = 00:05 IST — just after IST
--    midnight, so a date passing in IST is picked up within minutes rather
--    than waiting most of a day for the next run.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'auto-unfreeze-members') THEN
    PERFORM cron.unschedule('auto-unfreeze-members');
  END IF;
END $$;

SELECT cron.schedule(
  'auto-unfreeze-members',
  '35 18 * * *',
  $$SELECT public.auto_unfreeze_expired_members();$$
);

COMMIT;
