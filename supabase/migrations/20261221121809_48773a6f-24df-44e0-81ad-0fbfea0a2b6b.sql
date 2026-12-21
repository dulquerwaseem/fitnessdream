-- Simplify Personal Training: enrollments are now ad-hoc (trainer, program
-- name, session count as information only, start/end date, cost) rather than
-- tied to a fixed pt_packages row, and each enrollment links directly to the
-- invoice it generated instead of the old notes-text-matching convention.
-- Nothing is dropped — pt_packages, package_id, and the session-tracking
-- columns/tables all stay as-is; the app simply stops using them for new
-- enrollments (session UI is hidden, not deleted).

BEGIN;

ALTER TABLE public.pt_enrollments
  ADD COLUMN IF NOT EXISTS program_name TEXT,
  ADD COLUMN IF NOT EXISTS cost NUMERIC(10,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS invoice_id UUID REFERENCES public.invoices(id) ON DELETE SET NULL;

COMMIT;
