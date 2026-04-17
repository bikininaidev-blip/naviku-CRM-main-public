// useSalesTargets.ts
// PATCH: stop using entity_id and align visibility to client_id/division_id.
//        Also fix wrong usage of profile.id vs profile.user_id in target filtering,
//        and make fetch* resilient when visibleIds isn't ready yet.

import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useProfile, getVisibleUserIds } from "./useProfile";

interface AccountManager {
  user_id: string;
  full_name: string;
  role: string;
  division_id?: string;
  client_id?: string; // PATCH: replace entity_id
  manager_id?: string;
}

export interface SalesTarget {
  id: string;
  assigned_to: string; // user_id
  amount: number;
  measure: "revenue" | "margin";
  period_start: string;
  period_end: string;
}

export function useSalesTargets() {
  const { profile } = useProfile();
  const [accountManagers, setAccountManagers] = useState<AccountManager[]>([]);
  const [targets, setTargets] = useState<SalesTarget[]>([]);
  const [loading, setLoading] = useState(false);
  const [visibleIds, setVisibleIds] = useState<string[] | null>(null);

  // PATCH: robust visible ids loader with fallback to client/division (entity removed)
  const loadVisibleIds = useCallback(async () => {
    if (!profile) return [];

    // 1) try existing helper (may still rely on entity_id internally)
    try {
      const ids = await getVisibleUserIds(profile);
      if (Array.isArray(ids) && ids.length > 0) return ids;
    } catch (e) {
      console.warn("[useSalesTargets] getVisibleUserIds failed, fallback to client/division:", e);
    }

    // 2) fallback: use company_hierarchy with client_id/division_id
    // Assumptions:
    // - company_hierarchy has columns: user_id, manager_id, client_id, division_id
    // - manager sees direct reports; head sees direct reports (managers) too (still 1-level)
    const base = supabase.from("company_hierarchy").select("user_id");

    let q = base;

    // Always stay inside same client/division if present
    if ((profile as any).client_id) q = q.eq("client_id", (profile as any).client_id);
    if ((profile as any).division_id) q = q.eq("division_id", (profile as any).division_id);

    // Role-based
    if (profile.role === "manager" || profile.role === "head") {
      q = q.eq("manager_id", profile.user_id);
    } else if (profile.role === "admin") {
      // admin sees everyone in same client/division; if none set, returns all
    } else {
      // account_manager sees self only
      return [profile.user_id];
    }

    const { data, error } = await q;
    if (error) {
      console.error("[useSalesTargets] fallback visibility query error:", error);
      return [];
    }
    return (data || []).map((r: any) => r.user_id).filter(Boolean);
  }, [profile]);

  useEffect(() => {
    if (!profile) return;

    const run = async () => {
      const ids = await loadVisibleIds();
      setVisibleIds(ids);
    };

    run();
  }, [profile, loadVisibleIds]);

  const fetchAccountManagers = useCallback(async () => {
    if (!profile) return;

    try {
      setLoading(true);

      const ids = visibleIds ?? (await loadVisibleIds());
      if (!ids || ids.length === 0) {
        setAccountManagers([]);
        return;
      }

      // PATCH: filter by client/division if present (entity removed)
      let q = supabase
        .from("company_structure")
        .select("*")
        .in("user_id", ids)
        .order("full_name");

      if ((profile as any).client_id) q = q.eq("client_id", (profile as any).client_id);
      if ((profile as any).division_id) q = q.eq("division_id", (profile as any).division_id);

      const { data, error } = await q;

      if (error) throw error;

      // Optional: only show account managers (if your role naming is consistent)
      // const filtered = (data || []).filter((u: any) => u.role === "account_manager");
      // setAccountManagers(filtered as AccountManager[]);

      setAccountManagers((data || []) as AccountManager[]);
    } catch (error) {
      console.error("❌ [useSalesTargets] Error fetching account managers:", error);
      setAccountManagers([]);
    } finally {
      setLoading(false);
    }
  }, [profile, visibleIds, loadVisibleIds]);

  const fetchTargets = useCallback(
    async (period?: string) => {
      if (!profile) return;

      try {
        setLoading(true);

        let startDate: string | null = null;
        let endDate: string | null = null;

        if (period) {
          const m = period.match(/Q([1-4])\s+(\d{4})/);
          if (m) {
            const q = parseInt(m[1], 10);
            const year = parseInt(m[2], 10);
            const startMonthIdx = (q - 1) * 3;
            const start = new Date(year, startMonthIdx, 1);
            const end = new Date(year, startMonthIdx + 3, 0);
            startDate = start.toISOString().split("T")[0];
            endDate = end.toISOString().split("T")[0];
          }
        }

        // PATCH: assigned_to is user_id, so always use user_id (NOT profile.id)
        const ids = visibleIds ?? (await loadVisibleIds());

        let targetUserIds: string[] = [];

        if (profile.role === "admin") {
          targetUserIds = []; // no filter
        } else if (profile.role === "manager" || profile.role === "head") {
          // manager/head: their visible team + themselves (if you want to include self targets)
          targetUserIds = Array.from(new Set([...(ids || []), profile.user_id]));
        } else {
          targetUserIds = [profile.user_id];
        }

        let query = supabase.from("sales_targets").select("*");

        if (targetUserIds.length > 0) {
          query = query.in("assigned_to", targetUserIds);
        }

        if (period && startDate && endDate) {
          query = query.lte("period_start", endDate).gte("period_end", startDate);
        }

        const { data, error } = await query.order("period_start", { ascending: false });
        if (error) throw error;

        setTargets((data || []) as SalesTarget[]);
      } catch (error) {
        console.error("Error fetching targets:", error);
        setTargets([]);
      } finally {
        setLoading(false);
      }
    },
    [profile, visibleIds, loadVisibleIds]
  );

  const createTarget = useCallback(
    async (assignedTo: string, amount: number, measure: "revenue" | "margin", periodStart: Date, periodEnd: Date) => {
      if (!profile) throw new Error("User not authenticated");

      const { data, error } = await supabase
        .from("sales_targets")
        .insert({
          assigned_to: assignedTo,
          amount,
          measure,
          period_start: periodStart.toISOString().split("T")[0],
          period_end: periodEnd.toISOString().split("T")[0],
        })
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    [profile]
  );

  const updateTargetWithLog = useCallback(
    async (targetId: string, newAmount: number, changeNote: string) => {
      if (!profile) throw new Error("User not authenticated");

      const noteTrim = (changeNote || "").trim();
      if (!noteTrim) throw new Error("Change note is required");

      const { data, error } = await supabase.rpc("update_sales_target_with_log", {
        p_target_id: targetId,
        p_new_amount: newAmount,
        p_change_note: noteTrim,
      });

      if (error) throw error;
      return data;
    },
    [profile]
  );

  useEffect(() => {
    fetchAccountManagers();
  }, [fetchAccountManagers]);

  return {
    accountManagers,
    targets,
    loading,
    fetchAccountManagers,
    fetchTargets,
    createTarget,
    updateTargetWithLog,
    // PATCH: export for debugging/visibility if needed
    visibleIds,
  };
}
