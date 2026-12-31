"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, ReactNode } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "./supabase";

type Profile = {
  id: string;
  username: string;
  first_name: string;
  last_name: string;
  city: string | null;
  is_admin: boolean;
  login_count: number;
  trust_points: number;
  is_blocked: boolean;
  // own saved location, readable only by the user (see my_profile() in supabase/013)
  lat: number | null;
  lon: number | null;
};

type AuthContextType = {
  userId: string | null;
  profile: Profile | null;
  loading: boolean;
  // the profile couldn't be loaded (e.g. no network). With loading=false and
  // profileError=false, a null profile means registration was never finished.
  profileError: boolean;
  // the last session was ended because the account is blocked
  blocked: boolean;
  refreshProfile: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType>({
  userId: null,
  profile: null,
  loading: true,
  profileError: false,
  blocked: false,
  refreshProfile: async () => {},
});

function fetchProfile() {
  return supabase.rpc("my_profile").abortSignal(AbortSignal.timeout(15000)).maybeSingle();
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [userId, setUserId] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [profileError, setProfileError] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const currentUid = useRef<string | null>(null);
  const loadSeq = useRef(0);

  // switches to another user (or to none) and drops everything about the previous one
  const switchUser = useCallback((uid: string | null) => {
    if (currentUid.current === uid) return;
    currentUid.current = uid;
    loadSeq.current++; // answers still on their way belong to the previous user
    setUserId(uid);
    setProfile(null);
    setLoadedFor(null);
    setProfileError(false);
    if (uid) setBlocked(false);
  }, []);

  const loadProfile = useCallback(
    async (uid: string) => {
      const seq = ++loadSeq.current;
      let { data, error } = await fetchProfile();
      if (error) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        if (seq !== loadSeq.current) return;
        ({ data, error } = await fetchProfile());
      }
      if (seq !== loadSeq.current) return;

      const row = data as Profile | null;
      if (row?.is_blocked) {
        await supabase.auth.signOut({ scope: "local" });
        switchUser(null);
        setBlocked(true);
        router.replace("/login");
        return;
      }
      // on failure keep whatever profile is already shown
      if (!error) setProfile(row);
      setProfileError(!!error);
      setLoadedFor(uid);
    },
    [router, switchUser]
  );

  // reads the session itself: right after registration the userId state may lag
  const refreshProfile = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    const uid = data.session?.user.id;
    if (!uid) return;
    switchUser(uid);
    await loadProfile(uid);
  }, [loadProfile, switchUser]);

  useEffect(() => {
    // fires INITIAL_SESSION once on subscribe, so no separate getSession() is needed
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      const uid = session?.user.id ?? null;
      setInitializing(false);
      // token refreshes and tab focus repeat the same user - nothing to reload
      if (uid === currentUid.current) return;
      switchUser(uid);
      // supabase-js deadlocks if its methods are called inside this callback
      if (uid) setTimeout(() => loadProfile(uid), 0);
    });

    return () => sub.subscription.unsubscribe();
  }, [loadProfile, switchUser]);

  // covers the first session check and the gap after sign-in until the profile
  // arrives, so pages that check profile.is_admin don't redirect too early
  const loading = initializing || (userId !== null && loadedFor !== userId);

  return (
    <AuthContext.Provider value={{ userId, profile, loading, profileError, blocked, refreshProfile }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
