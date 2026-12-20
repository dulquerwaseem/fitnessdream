ALTER TABLE public.members
  ADD COLUMN IF NOT EXISTS biometric_uid integer UNIQUE CHECK (biometric_uid BETWEEN 1 AND 3000),
  ADD COLUMN IF NOT EXISTS biometric_active boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS frozen_until date;

ALTER TABLE public.staff
  ADD COLUMN IF NOT EXISTS biometric_uid integer UNIQUE CHECK (biometric_uid BETWEEN 1 AND 3000),
  ADD COLUMN IF NOT EXISTS biometric_active boolean NOT NULL DEFAULT false;

CREATE TABLE public.biometric_attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_user_id text NOT NULL,
  member_id uuid REFERENCES public.members(id) ON DELETE CASCADE,
  device_ip text NOT NULL,
  punch_time timestamptz NOT NULL,
  verify_type integer,
  io_state integer,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX biometric_attendance_member_id_idx ON public.biometric_attendance(member_id);
CREATE INDEX biometric_attendance_punch_time_idx ON public.biometric_attendance(punch_time DESC);
GRANT SELECT ON public.biometric_attendance TO authenticated;
GRANT ALL ON public.biometric_attendance TO service_role;
ALTER TABLE public.biometric_attendance ENABLE ROW LEVEL SECURITY;
CREATE POLICY "staff can read biometric attendance"
  ON public.biometric_attendance FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.user_roles WHERE user_roles.user_id = auth.uid()));

CREATE TABLE public.biometric_device_enrollment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id uuid REFERENCES public.members(id) ON DELETE CASCADE,
  staff_id uuid REFERENCES public.staff(id) ON DELETE CASCADE,
  device_ip text NOT NULL,
  enrolled boolean NOT NULL DEFAULT false,
  synced_at timestamptz,
  CONSTRAINT biometric_device_enrollment_one_owner CHECK (
    (member_id IS NOT NULL AND staff_id IS NULL) OR
    (member_id IS NULL AND staff_id IS NOT NULL)
  )
);
CREATE UNIQUE INDEX biometric_device_enrollment_member_device_idx
  ON public.biometric_device_enrollment(member_id, device_ip) WHERE member_id IS NOT NULL;
CREATE UNIQUE INDEX biometric_device_enrollment_staff_device_idx
  ON public.biometric_device_enrollment(staff_id, device_ip) WHERE staff_id IS NOT NULL;
CREATE INDEX biometric_device_enrollment_device_ip_idx ON public.biometric_device_enrollment(device_ip);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.biometric_device_enrollment TO authenticated;
GRANT ALL ON public.biometric_device_enrollment TO service_role;
ALTER TABLE public.biometric_device_enrollment ENABLE ROW LEVEL SECURITY;
CREATE POLICY "staff can manage device enrollment"
  ON public.biometric_device_enrollment FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.user_roles WHERE user_roles.user_id = auth.uid()))
  WITH CHECK (EXISTS (SELECT 1 FROM public.user_roles WHERE user_roles.user_id = auth.uid()));

CREATE TABLE public.staff_attendance (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id uuid NOT NULL REFERENCES public.staff(id) ON DELETE CASCADE,
  check_in timestamptz NOT NULL,
  check_out timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX staff_attendance_staff_id_idx ON public.staff_attendance(staff_id);
CREATE INDEX staff_attendance_check_in_idx ON public.staff_attendance(check_in DESC);
GRANT SELECT ON public.staff_attendance TO authenticated;
GRANT ALL ON public.staff_attendance TO service_role;
ALTER TABLE public.staff_attendance ENABLE ROW LEVEL SECURITY;
CREATE POLICY "staff can read staff attendance"
  ON public.staff_attendance FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.user_roles WHERE user_roles.user_id = auth.uid()));

CREATE OR REPLACE FUNCTION public.today_ist()
RETURNS date
LANGUAGE sql
STABLE
SET search_path = public
AS $$ SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date; $$;

CREATE OR REPLACE FUNCTION public.unfreeze_member(p_member_id uuid)
RETURNS public.members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_member public.members;
  v_frozen_date date;
  v_days integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid()) THEN
    RAISE EXCEPTION 'not authorized';
  END IF;
  SELECT * INTO v_member FROM public.members WHERE id = p_member_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'member % not found', p_member_id; END IF;
  IF v_member.frozen_at IS NULL THEN RETURN v_member; END IF;
  v_frozen_date := (v_member.frozen_at AT TIME ZONE 'Asia/Kolkata')::date;
  v_days := public.today_ist() - v_frozen_date;
  IF v_member.frozen_until IS NOT NULL THEN
    v_days := LEAST(v_days, v_member.frozen_until + 1 - v_frozen_date);
  END IF;
  v_days := GREATEST(0, v_days);
  UPDATE public.members
  SET expiry_date = expiry_date + v_days, frozen_at = NULL, frozen_until = NULL
  WHERE id = p_member_id
  RETURNING * INTO v_member;
  RETURN v_member;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.unfreeze_member(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unfreeze_member(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.auto_unfreeze_expired_members()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT id FROM public.members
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

DROP VIEW IF EXISTS public.members_with_status;
CREATE VIEW public.members_with_status AS
SELECT id, legacy_id, full_name, phone, phone_normalized, email, address, dob,
  emergency_contact, photo_url, plan_id, plan_type, total_fee, amount_paid,
  balance_due, start_date, expiry_date, frozen_at, frozen_until, trainer_id, notes,
  created_at, updated_at, deleted_at,
  CASE
    WHEN frozen_at IS NOT NULL AND (frozen_until IS NULL OR frozen_until >= public.today_ist()) THEN 'frozen'::public.member_status
    WHEN expiry_date < public.today_ist() THEN 'expired'::public.member_status
    WHEN expiry_date <= public.today_ist() + 7 THEN 'expiring_soon'::public.member_status
    ELSE 'active'::public.member_status
  END AS status,
  expiry_date - public.today_ist() AS days_until_expiry
FROM public.members
WHERE deleted_at IS NULL;
ALTER VIEW public.members_with_status SET (security_invoker = true);
GRANT SELECT ON public.members_with_status TO authenticated, service_role;