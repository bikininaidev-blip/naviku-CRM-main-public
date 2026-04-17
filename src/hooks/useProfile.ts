import { useEffect, useMemo, useState, useCallback } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "./useAuth";
import { create } from "zustand";

/* -----------------------------
   Types
-------------------------------- */

export interface UserProfile {
  id: string; // profile row id (often equals auth uid in your app)
  user_id?: string; // auth uid reference (may be nullable in your schema)
  full_name: string | null;
  role: "account_manager" | "staff" | "manager" | "head" | "admin";

  // Optional/UI-only legacy
  department?: string | null;

  created_at: string;
  updated_at?: string | null;

  preferences: any | null;

  // org fields
  division_id: string | null;
  team_id: string | null;

  // flags
  is_active: boolean;

  // Phase 1 enhancements
  title_id: string | null;
  region_id: string | null;
  region_code: string | null;
  currency_code: string;
  locale: string;
  timezone: string;
  fiscal_calendar_id: string | null;
  external_id: string | null;
  tenant_id: string | null;
  user_status: "active" | "inactive" | "resigned" | "terminated" | "leave";
  is_deleted: boolean;
  deleted_at: string | null;
  deleted_by: string | null;

  // hierarchy fields
  entity_id: string | null;
  client_id?: string | null;
}

interface VisibilityState {
  visibleUserIds: string[];
  loaded: boolean;
  setVisibleUserIds: (ids: string[]) => void;
  clear: () => void;
}

/* -----------------------------
   Visibility store
-------------------------------- */

export const useVisibilityStore = create<VisibilityState>((set) => ({
  visibleUserIds: [],
  loaded: false,
  setVisibleUserIds: (ids) => set({ visibleUserIds: ids, loaded: true }),
  clear: () => set({ visibleUserIds: [], loaded: false }),
}));

/* -----------------------------
   Helpers
-------------------------------- */

function getAdminAllowlist() {
  const adminEmailsEnv = (import.meta as any).env?.VITE_ADMIN_EMAILS as string | undefined;
  return (adminEmailsEnv || "admin@gmail.com,hidayat.suli@gmail.com")
    .split(",")
    .map((e: string) => e.trim().toLowerCase())
    .filter(Boolean);
}

function isAllowlistedAdmin(user: User | null) {
  if (!user) return false;
  const allow = getAdminAllowlist();
  const email = (user.email || "").toLowerCase();
  const hardcodedId = "3212a172-b6c8-417c-811a-735cc0033041";
  return user.id === hardcodedId || (!!email && allow.includes(email));
}

function makeLocalMockAdmin(user: User): UserProfile {
  const now = new Date().toISOString();
  return {
    id: user.id,
    user_id: user.id,
    full_name: "System Administrator",
    role: "admin",
    department: null,
    created_at: now,
    updated_at: now,
    preferences: null,
    division_id: null,
    team_id: null,
    is_active: true,
    title_id: null,
    region_id: null,
    region_code: null,
    currency_code: "USD",
    locale: "en-US",
    timezone: "UTC",
    fiscal_calendar_id: null,
    external_id: null,
    tenant_id: null,
    user_status: "active",
    is_deleted: false,
    deleted_at: null,
    deleted_by: null,
    entity_id: null,
    client_id: null,
  };
}

/* -----------------------------
   getVisibleUserIds (SAFE)
-------------------------------- */

export async function getVisibleUserIds(currentUserData: UserProfile) {
  const store = useVisibilityStore.getState();

  // ✅ If already loaded, return cached even if empty
  if (store.loaded) return store.visibleUserIds;

  const selfId = (currentUserData.user_id ?? currentUserData.id ?? "").toString().trim();
  if (!selfId) {
    store.setVisibleUserIds([]);
    return [];
  }

  // account_manager sees only self
  if (currentUserData.role === "account_manager") {
    store.setVisibleUserIds([selfId]);
    return [selfId];
  }

  let ids: string[] = [selfId];
  let baseManagerIds: string[] = [selfId];
  const clientId = currentUserData.client_id ?? null;

  while (baseManagerIds.length > 0) {
    let q = supabase
      .from("company_hierarchy")
      .select("user_id")
      .in("manager_id", baseManagerIds);

    // ✅ only apply client filter if client_id exists, otherwise don't block everything
    if (clientId) q = q.eq("client_id", clientId);

    const { data, error } = await q;

    if (error) {
      console.error("getVisibleUserIds hierarchy query failed:", error);
      break;
    }

    if (!data || data.length === 0) break;

    const newIds = data
      .map((x: any) => x.user_id as string)
      .filter(Boolean)
      .filter((id) => !ids.includes(id));

    ids = ids.concat(newIds);
    baseManagerIds = newIds;
  }

  store.setVisibleUserIds(ids);
  return ids;
}

/* -----------------------------
   useProfile hook
-------------------------------- */

export const useProfile = () => {
  const { user, loading: authLoading } = useAuth();

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [titleName, setTitleName] = useState<string | null>(null);
  const [regionName, setRegionName] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Clear visibility cache on logout/session expiry
  useEffect(() => {
    if (!authLoading && !user) {
      useVisibilityStore.getState().clear();
    }
  }, [user, authLoading]);

  const fetchTitleAndRegion = useCallback(async (p: UserProfile | null) => {
    if (!p) {
      setTitleName(null);
      setRegionName(null);
      return;
    }

    // Title
    if (p.title_id) {
      const { data, error } = await supabase.from("titles").select("name").eq("id", p.title_id).maybeSingle();
      if (error) {
        console.warn("Failed to load title name:", error);
        setTitleName(null);
      } else {
        setTitleName(data?.name ?? null);
      }
    } else {
      setTitleName(null);
    }

    // Region
    if (p.region_id) {
      const { data, error } = await supabase.from("regions").select("name").eq("id", p.region_id).maybeSingle();
      if (error) {
        console.warn("Failed to load region name:", error);
        setRegionName(null);
      } else {
        setRegionName(data?.name ?? null);
      }
    } else {
      setRegionName(null);
    }
  }, []);

  const refetch = useCallback(async () => {
    if (!user) return;

    setLoading(true);
    setError(null);

    try {
      // Load profile row
      const { data, error } = await supabase
        .from("user_profiles")
        .select("*")
        .eq("user_id", user.id)
        .maybeSingle();

      // Real errors
      if (error && (error as any).code !== "PGRST116") throw error;

      // If no profile row
      if (!data) {
        // Allowlisted admin: try bootstrap RPC; else set error
        if (isAllowlistedAdmin(user)) {
          try {
            await supabase.rpc("ensure_admin_profile");
            const { data: created } = await supabase
              .from("user_profiles")
              .select("*")
              .eq("user_id", user.id)
              .maybeSingle();

            if (created) {
              setProfile(created as any);
              await fetchTitleAndRegion(created as any);
              return;
            }
          } catch (e) {
            console.warn("ensure_admin_profile failed, using local mock admin", e);
          }

          const mock = makeLocalMockAdmin(user);
          setProfile(mock);
          await fetchTitleAndRegion(mock);
          return;
        }

        setProfile(null);
        setError("User profile not found");
        await fetchTitleAndRegion(null);
        return;
      }

      // Data exists
      let finalProfile: UserProfile = data as any;

      // If allowlisted admin but role isn't admin, attempt promotion via RPC
      if (isAllowlistedAdmin(user) && String((data as any).role) !== "admin") {
        try {
          await supabase.rpc("ensure_admin_profile");
          const { data: promoted } = await supabase
            .from("user_profiles")
            .select("*")
            .eq("user_id", user.id)
            .maybeSingle();

          if (promoted) finalProfile = promoted as any;
        } catch (e) {
          console.warn("admin promotion RPC failed", e);
        }
      }

      setProfile(finalProfile);
      await fetchTitleAndRegion(finalProfile);
    } catch (e: any) {
      console.error("Error fetching profile:", e);

      // fallback for allowlisted admin
      if (user && isAllowlistedAdmin(user)) {
        const mock = makeLocalMockAdmin(user);
        setProfile(mock);
        await fetchTitleAndRegion(mock);
      } else {
        setProfile(null);
        setError(e?.message || "Failed to load profile");
        await fetchTitleAndRegion(null);
      }
    } finally {
      setLoading(false);
    }
  }, [user, fetchTitleAndRegion]);

  // Initial load (and when auth state changes)
  useEffect(() => {
    if (authLoading) return;

    if (!user) {
      setProfile(null);
      setError(null);
      setLoading(false);
      setTitleName(null);
      setRegionName(null);
      return;
    }

    void refetch();
  }, [user, authLoading, refetch]);

  const updateProfile = useCallback(
    async (updates: Partial<UserProfile>) => {
      if (!user || !profile) return { data: null, error: "No user or profile found" };

      try {
        // Remove UI-only fields to avoid PostgREST schema mismatch
        const { department, ...safeUpdates } = updates as any;

        const { data, error } = await supabase
          .from("user_profiles")
          .update(safeUpdates)
          .eq("user_id", user.id)
          .select("*")
          .maybeSingle();

        if (error) throw error;

        const next = (data as any) as UserProfile;
        setProfile(next);
        await fetchTitleAndRegion(next);
        return { data: next, error: null };
      } catch (e: any) {
        console.error("Error updating profile:", e);
        return { data: null, error: e?.message || "Failed to update profile" };
      }
    },
    [user, profile, fetchTitleAndRegion]
  );

  // Role helpers
  const hasRole = useCallback((requiredRole: UserProfile["role"]) => profile?.role === requiredRole, [profile]);
  const canAccessDivisionData = useCallback(
    () => profile?.role === "head" || profile?.role === "manager" || profile?.role === "admin",
    [profile]
  );
  const canAccessDepartmentData = useCallback(() => profile?.role === "manager" || profile?.role === "admin", [profile]);
  const canManageRoles = useCallback(() => profile?.role === "manager" || profile?.role === "admin", [profile]);

  const isAdmin = useCallback(() => profile?.role === "admin", [profile]);
  const isHead = useCallback(() => profile?.role === "head", [profile]);
  const isManager = useCallback(() => profile?.role === "manager", [profile]);
  const isAccountManager = useCallback(() => profile?.role === "account_manager", [profile]);

  const getDisplayName = useCallback(() => {
    if (!profile) return "";
    return profile.full_name || "";
  }, [profile]);

  const getRoleDisplayName = useMemo(() => {
    if (!profile) return "";
    const roleNames: Record<string, string> = {
      admin: "System Administrator",
      head: "Level Head",
      manager: "Level Manager",
      account_manager: "Field Sales Staff",
      staff: "Staff",
    };

    const parts: string[] = [];
    parts.push(roleNames[profile.role] || profile.role);
    if (titleName) parts.push(titleName);
    if (regionName) parts.push(regionName);
    return parts.join(" – ");
  }, [profile, titleName, regionName]);

  return {
    profile,
    loading: loading || authLoading,
    error,
    updateProfile,
    refetch,
    // Helpers
    hasRole,
    canAccessDivisionData,
    canAccessDepartmentData,
    canManageRoles,
    isAdmin,
    isHead,
    isManager,
    isAccountManager,
    getDisplayName,
    getRoleDisplayName,
  };
};
