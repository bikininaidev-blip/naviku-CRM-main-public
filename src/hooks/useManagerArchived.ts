import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useProfile, getVisibleUserIds } from "./useProfile";

export interface ManagerArchived {
  manager_id: string;
  manager_name: string;
  entity_id: string | null;
  division_id: string | null;
  revenue: number;
  margin: number;
  project_count: number;
}

export interface UseManagerArchivedOptions {
  period?: string; // kept for UI, not used by RPC unless you want
  startDate?: Date;
  endDate?: Date;
  managerId?: string; // single manager
}

export function useManagerArchived(options: UseManagerArchivedOptions = {}) {
  const { period, startDate, endDate, managerId } = options;

  const { profile } = useProfile();
  const [visibleIds, setVisibleIds] = useState<string[]>([]);
  const effectiveManagerId = managerId && managerId !== "all" ? managerId : null;


  useEffect(() => {
    if (!profile) return;

    const loadVisible = async () => {
      const ids = await getVisibleUserIds(profile);
      setVisibleIds(ids || []);
    };

    loadVisible();
  }, [profile]);

  const p_start_date = useMemo(
    () => (startDate ? startDate.toISOString().split("T")[0] : null),
    [startDate]
  );

  const p_end_date = useMemo(
    () => (endDate ? endDate.toISOString().split("T")[0] : null),
    [endDate]
  );

  return useQuery({
    // include visibleIds so HEAD query refetches once IDs load
    queryKey: ["manager-archived", period, p_start_date, p_end_date, effectiveManagerId],
    enabled: !!profile,
    queryFn: async () => {
      // Always fetch list for HEAD, then filter client-side if needed
      const { data, error } = await supabase.rpc("get_head_manager_archived", {
        p_current_user_id: profile.user_id,
        p_start_date,
        p_end_date,
      });

      if (error) throw error;

      const rows = (data || []).map((r: any) => ({
        manager_id: r.manager_id,
        manager_name: r.manager_name,
        entity_id: r.entity_id,
        division_id: r.division_id,
        revenue: Number(r.revenue ?? 0),
        margin: Number(r.margin ?? 0),
        project_count: Number(r.project_count ?? 0),
      })) as ManagerArchived[];

      // If a manager is selected, return only that manager’s row
      if (effectiveManagerId) {
        return rows.filter((x) => x.manager_id === effectiveManagerId);
      }

      return rows;
    },
  });
}
