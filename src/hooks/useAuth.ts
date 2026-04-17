import { useState, useEffect } from "react";
import { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { useVisibilityStore } from '@/hooks/useProfile';

export const useAuth = () => {
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // Set up auth state listener
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      // Handle sign out or missing session
      if (event === "SIGNED_OUT" || !session) {
        setSession(null);
        setUser(null);
      } else {
        // Keep the user signed in on TOKEN_REFRESHED, SIGNED_IN, USER_UPDATED, etc.
        setSession(session);
        setUser(session?.user ?? null);
      }
      setLoading(false);
    });

    // Get initial session with error handling
    supabase.auth
      .getSession()
      .then(({ data: { session }, error }) => {
        if (error) {
          // Clear any invalid session data
          setSession(null);
          setUser(null);
        } else {
          setSession(session);
          setUser(session?.user ?? null);
        }
        setLoading(false);
      })
      .catch((error) => {
        console.error("Failed to get session:", error);
        setSession(null);
        setUser(null);
        setLoading(false);
      });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    let interval: number; // 👈 make it a number

    const startTokenRefresh = async () => {
      interval = window.setInterval(async () => { // 👈 window.setInterval returns number
        const { data, error } = await supabase.auth.getSession();
        if (!data.session) return;

        const now = Math.floor(Date.now() / 1000);
        const expiresAt = data.session.expires_at || 0;

        // Refresh 1 minute before expiry
        if (expiresAt - now < 60) {
          const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession();
          if (refreshError) console.error("Token refresh failed:", refreshError);
          else {
            setSession(refreshed.session);
            setUser(refreshed.session?.user ?? null);
          }
        }
      }, 30 * 1000); // check every 30s
    };

    startTokenRefresh();

    return () => clearInterval(interval);
  }, []);
  //Old Sign In terminated, changed with additional approval check

  // const signIn = async (email: string, password: string) => {
  //   const { data, error } = await supabase.auth.signInWithPassword({
  //     email,
  //     password,
  //   });
  //   return { data, error };
  // };

  const signIn = async (email: string, password: string) => {
    // Step 1: Supabase validates email/password
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      return { data: null, error };
    }

    const user = data.user;

    if (!user) {
      return { data: null, error: new Error("User not found.") };
    }


    // 🔥 Approval Switch — turn on/off anytime
    const requireApproval = import.meta.env.VITE_REQUIRE_APPROVAL === "true";

    if (requireApproval) {
      // Step 2: Check if user is approved in profiles table
      const { data: profile, error: profileError } = await supabase
        .from("user_profiles")
        .select("user_approved")
        .eq("user_id", user.id)
        .single();

      if (profileError) {
        return { data: null, error: profileError };
      }

      // Step 3: Block login if not approved
      if (!profile.user_approved) {
        // Immediately sign out to invalidate session
        await supabase.auth.signOut();

        // clear all client-side stores
        useVisibilityStore.getState().clear();

        return {
          data: null,
          error: new Error(
            "Akun kamu belum disetujui oleh admin. Hubungi admin untuk aktivasi."
          ),
        };
      }
    }

    // Step 4: Approved → allow login
    return { data, error: null };
  };


  const signUp = async (email: string, password: string, fullName?: string) => {
    const redirectUrl = `${window.location.origin}/`;

    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: redirectUrl,
        data: {
          full_name: fullName || email,
        },
      },
    });
    return { data, error };
  };

  const signOut = async () => {
    try {
      // Stop auto refresh to avoid aborted refresh requests during navigation/logout
      try {
        supabase.auth.stopAutoRefresh();
      } catch { void 0; }

      // Do not call global/server logout to avoid 403 logs
      // Always purge local session and tokens
      try {
        await supabase.auth.signOut({ scope: "local" });
      } catch { void 0; }
      try {
        localStorage.removeItem('tsb-auth-dev');
        // clear all client-side stores
        useVisibilityStore.getState().clear();
        Object.keys(localStorage)
          .filter(k => k.startsWith('sb-') && k.includes('auth-token'))
          .forEach(k => localStorage.removeItem(k));
      } catch { void 0; }

      setSession(null);
      setUser(null);
      return { error: null };
    } catch (err) {
      // Ensure we clear local state even if any step fails
      try {
        await supabase.auth.signOut({ scope: "local" });
      } catch { void 0; }
      try {
        localStorage.removeItem('tsb-auth-dev');
        // clear all client-side stores
        useVisibilityStore.getState().clear();
      } catch { void 0; }
      setSession(null);
      setUser(null);
      return { error: null };
    }
  };

  const signInWithGoogle = async () => {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/`,
      },
    });
    return { data, error };
  };

  return {
    session,
    user,
    loading,
    signIn,
    signUp,
    signOut,
    signInWithGoogle,
  };
};
