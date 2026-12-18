import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { LogOut, Menu, Plus, ReceiptIndianRupee, UserCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useSession } from "@/hooks/use-session";
import { Badge } from "@/components/ui/badge";

export function AppTopbar({ onOpenMobileNav }: { onOpenMobileNav: () => void }) {
  const navigate = useNavigate();
  const { user, roles } = useSession();
  const primaryRole = roles[0] ?? "member";
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const isDashboard = pathname === "/dashboard";

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    navigate({ to: "/auth" });
  };

  return (
    <header className="flex items-center gap-3 h-10 px-1">
      <Button variant="ghost" size="icon" className="lg:hidden" onClick={onOpenMobileNav} aria-label="Open navigation">
        <Menu className="h-5 w-5" />
      </Button>
      {isDashboard ? (
        <div className="flex items-center gap-3">
          <Button asChild size="sm" variant="outline" className="hidden md:inline-flex">
            <Link to="/billing/new"><ReceiptIndianRupee className="h-4 w-4 mr-1" /> New invoice</Link>
          </Button>
          <Button asChild size="sm" className="hidden md:inline-flex">
            <Link to="/members/new"><Plus className="h-4 w-4 mr-1" /> Add member</Link>
          </Button>
          <Button asChild size="icon" className="md:hidden" aria-label="Add member">
            <Link to="/members/new"><Plus className="h-4 w-4" /></Link>
          </Button>
        </div>
      ) : null}
      <div className="flex-1" />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" className="gap-2">
            <UserCircle className="h-5 w-5" />
            <span className="hidden sm:inline text-sm">{user?.email}</span>
            <Badge variant="secondary" className="capitalize">{primaryRole.replace("_", " ")}</Badge>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel className="text-xs text-muted-foreground">
            {user?.email}
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={handleSignOut}>
            <LogOut className="h-4 w-4 mr-2" /> Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}
