import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export function useTrainers() {
  return useQuery({
    queryKey: ["trainers-active"],
    queryFn: async () =>
      (await supabase
        .from("staff")
        .select("id, full_name")
        .is("deleted_at", null)
        .eq("active", true)
        .eq("role_label", "trainer")
        .order("full_name")).data ?? [],
  });
}
