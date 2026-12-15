import { Outlet, createFileRoute, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AppSidebar } from "@/components/app-sidebar";
import { AppTopbar } from "@/components/app-topbar";
import { AppLoadingScreen } from "@/components/app-loading-screen";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  component: AuthedLayout,
});

// The fade-out delay below must match .animate-fade-out's duration in
// styles.css (280ms) so the splash finishes animating before it unmounts.
const FADE_OUT_MS = 280;

function AuthedLayout() {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [authed, setAuthed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  useEffect(() => {
    let active = true;
    supabase.auth.getUser().then(({ data }) => {
      if (!active) return;
      if (data.user) {
        setLeaving(true);
        setTimeout(() => { if (active) setAuthed(true); }, FADE_OUT_MS);
      } else {
        navigate({ to: "/auth", replace: true });
      }
    });
    return () => { active = false; };
  }, [navigate]);

  if (!authed) {
    return <AppLoadingScreen leaving={leaving} />;
  }

  return (
    <div className="min-h-screen w-full flex gap-3 p-3 sm:gap-4 sm:p-4">
      <AppSidebar mobileOpen={mobileNavOpen} onMobileOpenChange={setMobileNavOpen} />
      <div className="flex-1 min-w-0 flex flex-col">
        <AppTopbar onOpenMobileNav={() => setMobileNavOpen(true)} />
        <main className="flex-1 pb-4">
          <div key={pathname} className="animate-page-enter">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
