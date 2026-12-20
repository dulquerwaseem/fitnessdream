import { createFileRoute, redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";

// Public route — intentionally outside `_authenticated/`. Anyone with a code
// can hit this, so the lookup itself must stay narrow: it only ever resolves
// a code to a short-lived signed URL, never exposes the table, and returns
// the same generic page for any code that doesn't resolve (expired, revoked,
// or simply made up) so there's nothing here for someone probing codes to
// learn from.
const SIGNED_URL_TTL_SECONDS = 60 * 5; // 5 minutes — minted fresh per click, never stored

const resolveShareCode = createServerFn({ method: "GET" })
  .validator((code: unknown): string => {
    if (typeof code !== "string" || !code) throw new Error("invalid code");
    return code;
  })
  .handler(async ({ data: code }): Promise<string | null> => {
    // Dynamic import keeps the service-role client (and the env var it
    // reads) out of the client bundle entirely — see client.server.ts.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: row, error: rowError } = await supabaseAdmin
      .from("invoice_share_links" as never)
      .select("storage_path, expires_at")
      .eq("code", code)
      .maybeSingle();

    // Diagnostics only ever go to the server terminal (this runs server-side
    // only) — never to the visitor, and never the service-role key itself.
    console.error("[i/$code] row lookup:", { found: !!row, error: rowError });

    if (!row) return null;
    const { storage_path, expires_at } = row as unknown as { storage_path: string; expires_at: string };
    if (new Date(expires_at).getTime() < Date.now()) {
      console.error("[i/$code] code found but expired:", { expires_at });
      return null;
    }

    const { data: signed, error: signError } = await supabaseAdmin.storage
      .from("invoices")
      .createSignedUrl(storage_path, SIGNED_URL_TTL_SECONDS);

    if (signError) console.error("[i/$code] createSignedUrl error:", signError);

    if (signError || !signed) return null;
    return signed.signedUrl;
  });

export const Route = createFileRoute("/i/$code")({
  loader: async ({ params }) => {
    const url = await resolveShareCode({ data: params.code });
    if (url) throw redirect({ href: url });
    return null;
  },
  component: ExpiredLinkPage,
});

function ExpiredLinkPage() {
  return (
    <div
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        fontFamily: "system-ui, -apple-system, sans-serif",
        background: "#fafafa",
        color: "#111",
        padding: "1.5rem",
      }}
    >
      <div style={{ maxWidth: "24rem", textAlign: "center" }}>
        <h1 style={{ fontSize: "1.25rem", margin: "0 0 0.5rem" }}>Link expired or invalid</h1>
        <p style={{ color: "#4b5563", margin: 0 }}>
          This invoice link is no longer available. Please contact the gym for a new one.
        </p>
      </div>
    </div>
  );
}
