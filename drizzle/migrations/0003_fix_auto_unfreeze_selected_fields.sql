CREATE OR REPLACE FUNCTION public.auto_unfreeze_expired_members()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT id, frozen_at, frozen_until FROM public.members
    WHERE frozen_at IS NOT NULL AND frozen_until IS NOT NULL
      AND frozen_until < public.today_ist() AND deleted_at IS NULL
  LOOP
    UPDATE public.members
    SET expiry_date = expiry_date + GREATEST(0, LEAST(
      public.today_ist() - (r.frozen_at AT TIME ZONE 'Asia/Kolkata')::date,
      r.frozen_until + 1 - (r.frozen_at AT TIME ZONE 'Asia/Kolkata')::date
    )), frozen_at = NULL, frozen_until = NULL
    WHERE id = r.id;
  END LOOP;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.auto_unfreeze_expired_members() FROM PUBLIC, anon, authenticated;