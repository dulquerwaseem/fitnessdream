DROP POLICY "staff can read biometric attendance" ON public.biometric_attendance;
CREATE POLICY "staff can read biometric attendance"
  ON public.biometric_attendance FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.user_roles WHERE user_roles.user_id = (select auth.uid())));

DROP POLICY "staff can manage device enrollment" ON public.biometric_device_enrollment;
CREATE POLICY "staff can manage device enrollment"
  ON public.biometric_device_enrollment FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.user_roles WHERE user_roles.user_id = (select auth.uid())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.user_roles WHERE user_roles.user_id = (select auth.uid())));

DROP POLICY "staff can read staff attendance" ON public.staff_attendance;
CREATE POLICY "staff can read staff attendance"
  ON public.staff_attendance FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.user_roles WHERE user_roles.user_id = (select auth.uid())));