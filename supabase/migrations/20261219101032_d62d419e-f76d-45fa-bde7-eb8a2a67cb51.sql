-- Short, professional invoice links (management.fitnessdream.in/i/<code>).
-- A code maps to a signed-URL lookup done server-side with the service-role
-- key (see src/routes/i.$code.tsx) — the table itself is never readable by
-- anon or authenticated; only a narrow SECURITY DEFINER function can see
-- existing rows, which is what lets the app reuse a code for the same
-- invoice+path without a general SELECT grant.

BEGIN;

CREATE TABLE IF NOT EXISTS public.invoice_share_links (
  code TEXT PRIMARY KEY,
  invoice_id UUID NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  storage_path TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT now() + INTERVAL '365 days'
);

CREATE INDEX IF NOT EXISTS invoice_share_links_invoice_path_idx
  ON public.invoice_share_links (invoice_id, storage_path);

ALTER TABLE public.invoice_share_links ENABLE ROW LEVEL SECURITY;

-- Direct INSERT is allowed for staff (defense in depth / matches "authenticated
-- staff can INSERT" literally) — in practice the app goes through the RPC
-- below so it can also reuse an existing code, but a direct insert still
-- works if ever needed.
CREATE POLICY "invoice_share_links staff insert" ON public.invoice_share_links
  FOR INSERT TO authenticated
  WITH CHECK (private.current_user_has_any_role());

-- Deliberately no SELECT/UPDATE/DELETE policy for anon or authenticated.
-- Codes are resolved two ways only: this RPC (reuse lookup, staff-gated,
-- never returns another invoice's code) and the /i/$code server route
-- (service-role key, bypasses RLS entirely). A leaked table row is useless
-- without going through one of those.

-- Random 9-char base62 code — not sequential, not guessable from an invoice
-- id or timestamp. 62^9 (~1.3e16) combinations; the generator retries on the
-- rare collision rather than assuming uniqueness.
CREATE OR REPLACE FUNCTION public.generate_share_code(len INT DEFAULT 9)
RETURNS TEXT
LANGUAGE plpgsql
AS $$
DECLARE
  chars TEXT := 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  result TEXT := '';
  i INT;
BEGIN
  FOR i IN 1..len LOOP
    result := result || substr(chars, 1 + floor(random() * length(chars))::int, 1);
  END LOOP;
  RETURN result;
END;
$$;

-- Find-or-create: returns the existing code for (invoice_id, storage_path)
-- if one hasn't expired, otherwise mints a new one. Regenerated PDFs after a
-- top-up overwrite the same storage_path, so the previously-sent short link
-- keeps resolving — to the updated invoice, since the redirect route always
-- creates a fresh signed URL against that same path at click time.
CREATE OR REPLACE FUNCTION public.get_or_create_invoice_share_code(
  p_invoice_id UUID,
  p_storage_path TEXT
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_code TEXT;
  v_attempt INT := 0;
BEGIN
  IF NOT private.current_user_has_any_role() THEN
    RAISE EXCEPTION 'not authorized';
  END IF;

  SELECT code INTO v_code
  FROM public.invoice_share_links
  WHERE invoice_id = p_invoice_id
    AND storage_path = p_storage_path
    AND expires_at > now()
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_code IS NOT NULL THEN
    RETURN v_code;
  END IF;

  LOOP
    v_attempt := v_attempt + 1;
    v_code := public.generate_share_code(9);
    BEGIN
      INSERT INTO public.invoice_share_links (code, invoice_id, storage_path)
      VALUES (v_code, p_invoice_id, p_storage_path);
      RETURN v_code;
    EXCEPTION WHEN unique_violation THEN
      IF v_attempt >= 5 THEN
        RAISE EXCEPTION 'could not generate a unique share code after % attempts', v_attempt;
      END IF;
      -- loop again with a freshly generated code
    END;
  END LOOP;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.get_or_create_invoice_share_code(UUID, TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.get_or_create_invoice_share_code(UUID, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.get_or_create_invoice_share_code(UUID, TEXT) TO authenticated;

COMMIT;
