"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/AuthContext";
import LocationPicker from "@/components/LocationPicker";
import { CITIES, CITY_LABELS } from "@/lib/constants";

type MyProfile = {
  username: string;
  first_name: string;
  last_name: string;
  birth_year: number | null;
  city: string | null;
  address: string | null;
  trust_points: number;
  lat: number | null;
  lon: number | null;
};

export default function AccountPage() {
  const { userId, loading, refreshProfile } = useAuth();
  const router = useRouter();
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [loadProblem, setLoadProblem] = useState<"failed" | "missing" | null>(null);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!loading && !userId) router.push("/login?returnUrl=/account");
  }, [loading, userId, router]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    supabase
      .rpc("my_profile")
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (data) setProfile(data as MyProfile);
        else setLoadProblem(error ? "failed" : "missing");
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  function showError(text: string) {
    setIsError(true);
    setMessage(text);
  }

  // returns an error message, or null when saved
  async function save(p: MyProfile): Promise<string | null> {
    const { data, error } = await supabase
      .from("profiles")
      .update({
        username: p.username.trim(),
        first_name: p.first_name.trim(),
        last_name: p.last_name.trim(),
        birth_year: p.birth_year,
        city: p.city,
        address: p.address?.trim() || null,
        lat: p.lat,
        lon: p.lon,
      })
      .eq("id", userId)
      .select("id");
    if (error?.code === "23505") return "שם המשתמש הזה כבר תפוס. בחרו שם אחר.";
    if (error || !data.length) return "השמירה נכשלה. בדקו את החיבור לאינטרנט ונסו שוב.";
    await refreshProfile();
    return null;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!profile || busy) return;
    if (!profile.username.trim() || !profile.first_name.trim() || !profile.last_name.trim()) {
      return showError("יש למלא שם משתמש, שם פרטי ושם משפחה.");
    }
    const year = profile.birth_year;
    if (year !== null && (!Number.isInteger(year) || year < 1900 || year > new Date().getFullYear() - 13)) {
      return showError("שנת הלידה לא תקינה (השימוש באתר הוא מגיל 13).");
    }

    setMessage("");
    setBusy(true);
    const problem = await save(profile).catch(() => "השמירה נכשלה. בדקו את החיבור לאינטרנט ונסו שוב.");
    setBusy(false);
    if (problem) return showError(problem);
    setIsError(false);
    setMessage("הפרטים נשמרו בהצלחה!");
  }

  if (!profile) {
    if (!loadProblem) return <p className="page">טוען...</p>;
    return (
      <div className="page page-narrow flex flex-col items-start gap-4">
        <h1 className="display">הפרופיל שלי</h1>
        {loadProblem === "missing" ? (
          <>
            <p className="font-bold m-0">ההרשמה לא הושלמה. נשאר רק למלא את הפרטים.</p>
            <Link href="/register" className="btn-outline no-underline">להשלמת ההרשמה</Link>
          </>
        ) : (
          <>
            <p role="alert" className="font-bold m-0 text-rust">טעינת הפרופיל נכשלה. בדקו את החיבור לאינטרנט.</p>
            <button type="button" onClick={() => window.location.reload()} className="btn-outline">ניסיון נוסף</button>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="page split">
      <div className="flex flex-col gap-3.5 pt-2">
        <div className="eyebrow">החשבון שלי</div>
        <h1 className="display">הפרופיל שלי</h1>
        <div className="flex items-baseline gap-2">
          <span className="font-display font-bold text-[44px] leading-none text-green">{profile.trust_points}</span>
          <span className="lede">נקודות אמון</span>
        </div>
        <Link href={`/profile/${userId}`} className="self-start text-sm font-bold no-underline">
          איך אחרים רואים אותי ←
        </Link>
      </div>

      <form onSubmit={handleSubmit} className="card form-card min-w-0">
        <i className="pin" />
        <label className="field">
          שם משתמש
          <input
            required
            maxLength={40}
            autoComplete="username"
            value={profile.username}
            onChange={(e) => setProfile({ ...profile, username: e.target.value })}
            className="input"
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="field">
            שם פרטי
            <input
              required
              autoComplete="given-name"
              value={profile.first_name}
              onChange={(e) => setProfile({ ...profile, first_name: e.target.value })}
              className="input"
            />
          </label>
          <label className="field">
            שם משפחה
            <input
              required
              autoComplete="family-name"
              value={profile.last_name}
              onChange={(e) => setProfile({ ...profile, last_name: e.target.value })}
              className="input"
            />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="field">
            שנת לידה
            <input
              type="number"
              inputMode="numeric"
              autoComplete="bday-year"
              value={profile.birth_year ?? ""}
              onChange={(e) => setProfile({ ...profile, birth_year: e.target.value ? Number(e.target.value) : null })}
              className="input"
            />
          </label>
          <label className="field">
            עיר
            <select
              required
              value={profile.city ?? ""}
              onChange={(e) => setProfile({ ...profile, city: e.target.value })}
              className="input"
            >
              {!profile.city && <option value="">בחרו עיר</option>}
              {CITIES.map((c) => (
                <option key={c} value={c}>{CITY_LABELS[c]}</option>
              ))}
            </select>
          </label>
        </div>
        <label className="field">
          כתובת (לא חובה)
          <input
            maxLength={200}
            autoComplete="street-address"
            placeholder="רחוב, מספר, שכונה"
            value={profile.address ?? ""}
            onChange={(e) => setProfile({ ...profile, address: e.target.value })}
            className="input"
          />
        </label>
        <LocationPicker
          value={profile.lat !== null && profile.lon !== null ? { lat: profile.lat, lon: profile.lon } : null}
          onChange={(p) => setProfile((old) => old && { ...old, lat: p?.lat ?? null, lon: p?.lon ?? null })}
          city={profile.city}
          onCityChange={(city) => setProfile((old) => old && { ...old, city })}
          purpose="משמש לחישוב המרחק שלכם ממוצרים. השינוי נשמר בלחיצה על שמירה."
          privacy="המיקום השמור בפרופיל לא מוצג למשתמשים אחרים."
        />
        {message && (
          <p role={isError ? "alert" : "status"} className={`font-bold m-0 ${isError ? "text-rust" : "text-green"}`}>
            {message}
          </p>
        )}
        <button disabled={busy} type="submit" className="btn-primary mt-2">
          <span>{busy ? "שומר..." : "שמירה"}</span>
          <span>←</span>
        </button>
      </form>
    </div>
  );
}
