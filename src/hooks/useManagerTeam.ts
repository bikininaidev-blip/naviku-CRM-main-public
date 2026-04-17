import { useState, useEffect } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { useProfile, getVisibleUserIds } from '@/hooks/useProfile';

export interface TeamMember {
  // id: string;
  user_id: string;
  full_name: string;
}

export const useManagerTeam = () => {
  const { user } = useAuth();
  const { profile } = useProfile();

  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchTeamMembers = async () => {
      if (!profile) {
        setLoading(false);
        return;
      }

      // only for managers
      if (profile.role !== "manager") {
        setTeamMembers([]);
        setLoading(false);
        return;
      }

      try {
        setLoading(true);

        // ✔ Get visible IDs
        const ids = await getVisibleUserIds(profile);

        // ✔ Remove manager themself
        const filteredIds = ids.filter((id) => id !== profile.user_id);

        // ✔ Directly query using filtered IDs (not state)
        const { data: team, error } = await supabase
          .from("company_structure")
          .select("user_id, full_name")
          .in("user_id", filteredIds);

        if (error) {
          console.warn("[useManagerTeam] error:", error);
        }

        const formatted = team?.map((t) => ({
          id: t.user_id,
          user_id: t.user_id,
          name: t.full_name,
        })) ?? [];

        setTeamMembers(formatted);
      } catch (err) {
        console.error("[useManagerTeam] unexpected:", err);
      } finally {
        setLoading(false);
      }
    };

    fetchTeamMembers();
  }, [profile?.user_id, profile?.role]);

  return { teamMembers, loading };
};
