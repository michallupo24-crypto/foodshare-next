"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import type { AuthError } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/AuthContext";
import LocationPicker from "@/components/LocationPicker";
import { CITIES, CITY_LABELS } from "@/lib/constants";
import type { LatLon } from "@/lib/geo";
import { safeReturnUrl } from "@/lib/returnUrl";

const GENDERS = [
  ["female", "נקבה"],
  ["male", "זכר"],
  ["other", "אחר"],
];
const MIN_PASSWORD = 6;
const MIN_AGE = 13;

const NETWORK_ERROR = "לא הצלחנו להתחבר לשרת. בדקו את החיבור לאינטרנט ונסו שוב.";
const USERNAME_TAKEN = "שם המשתמש הזה כבר תפוס. בחרו שם אחר.";
const EMAIL_TAKEN = "כתובת האימייל הזו כבר רשומה. אפשר להתחבר במקום להירשם.";

function signUpErrorText(error: AuthError) {
  if (error.name === "AuthRetryableFetchError") return NETWORK_ERROR;
  if (error.status === 429) return "היו יותר מדי ניסיונות. חכו כמה דקות ונסו שוב.";
  switch (error.code) {
    case "user_already_exists":
    case "email_exists":
      return EMAIL_TAKEN;
    case "weak_password":
      return "הסיסמה חלשה מדי. בחרו סיסמה ארוכה יותר, עם אותיות ומספרים.";
    case "email_address_invalid":
    case "email_address_not_authorized":
    case "validation_failed":
      return "כתובת האימייל לא תקינה.";
    case "signup_disabled":
      return "ההרשמה לאתר סגורה כרגע.";
    default:
      return "ההרשמה נכשלה. נסו שוב בעוד כמה דקות.";
  }
}

function RegisterInner() {
  const router = useRouter();
  const returnUrl = safeReturnUrl(useSearchParams().get("returnUrl"));
  const { userId, profile, loading, refreshProfile } = useAuth();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [userName, setUserName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [birthYear, setBirthYear] = useState("");
  const [gender, setGender] = useState<string | null>(null);
  const [city, setCity] = useState(CITIES[0]);
  const [address, setAddress] = useState("");
  const [pin, setPin] = useState<LatLon | null>(null);
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [confirmEmail, setConfirmEmail] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // already fully registered
  useEffect(() => {
    if (profile && !busy) router.replace(returnUrl);
  }, [profile, busy, router, returnUrl]);

  // Returns an error message, or null when done. A signed-in user without a
  // profile (an earlier attempt that stopped halfway) skips straight to the profile.
  async function register(year: number): Promise<string | null> {
    const username = userName.trim();
    const { data: owner, error: lookupError } = await supabase
      .from("profiles")
      .select("id")
      .eq("username", username)
      .maybeSingle();
    if (lookupError) return NETWORK_ERROR;
    if (owner && owner.id !== userId) return USERNAME_TAKEN;

    let id = userId;
    if (!id) {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: { emailRedirectTo: `${window.location.origin}/register` },
      });
      if (error) return signUpErrorText(error);
      // with email confirmation on, an existing address is reported this way
      if (!data.user || data.user.identities?.length === 0) return EMAIL_TAKEN;
      if (!data.session) {
        setConfirmEmail(true);
        setBusy(false);
        return null;
      }
      id = data.user.id;
    }

    const { error } = await supabase.from("profiles").insert({
      id,
      username,
      first_name: firstName.trim(),
      last_name: lastName.trim(),
      birth_year: year,
      gender,
      city,
      address: address.trim() || null,
      lat: pin?.lat ?? null,
      lon: pin?.lon ?? null,
    });
    // profiles_pkey: the profile was already saved by an attempt whose answer got lost
    if (error && !error.message.includes("profiles_pkey")) {
      return error.code === "23505" ? USERNAME_TAKEN : "החשבון נוצר, אבל שמירת הפרטים נכשלה. נסו לשלוח שוב.";
    }

    await refreshProfile();
    router.push(returnUrl);
    return null;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const year = Number(birthYear);
    const thisYear = new Date().getFullYear();
    if (!firstName.trim() || !lastName.trim()) return setError("יש למלא שם פרטי ושם משפחה.");
    if (!userName.trim()) return setError("יש לבחור שם משתמש.");
    if (!userId && password.length < MIN_PASSWORD) return setError(`הסיסמה צריכה להכיל ${MIN_PASSWORD} תווים לפחות.`);
    if (!Number.isInteger(year) || year < 1900 || year > thisYear) return setError("שנת הלידה לא תקינה.");
    if (year > thisYear - MIN_AGE) return setError(`ההרשמה היא מגיל ${MIN_AGE} ומעלה.`);
    if (!gender) return setError("יש לבחור מגדר.");

    setError("");
    setBusy(true);
    const problem = await register(year).catch(() => NETWORK_ERROR);
    if (problem) {
      setError(problem);
      setBusy(false);
    }
  }

  // signed in: wait to learn whether a profile is missing before showing the form
  if (userId && !busy && !error && (loading || profile)) return <p className="page">טוען...</p>;

  return (
    <div className="page split">
      <div className="flex flex-col gap-3.5 pt-2">
        <div className="eyebrow">הרשמה</div>
        <h1 className="display text-[80px]">
          הצטרפות <span className="text-rust">לקהילה</span>
        </h1>
        <p className="lede m-0">שיתוף מיקום הוא לא חובה. אפשר להוסיף או לשנות אותו אחר כך בפרופיל.</p>
      </div>

      {confirmEmail && !userId ? (
        <div className="card form-card">
          <i className="pin" />
          <h2 ref={(el) => el?.focus()} tabIndex={-1} className="display-sm text-green outline-none">
            נשאר לאשר את האימייל
          </h2>
          <p className="m-0">
            שלחנו קישור לכתובת <b dir="ltr">{email.trim()}</b>. פתחו אותו, ואז השלימו כאן בעמוד ההרשמה את פרטי הפרופיל.
          </p>
          <p className="lede m-0">לא הגיע? בדקו גם בתיקיית הספאם.</p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="card form-card min-w-0">
          <i className="pin" />
          {userId && <p className="font-bold m-0 text-green">החשבון כבר קיים. נשאר רק להשלים את הפרטים.</p>}
          <div className="grid grid-cols-2 gap-3">
            <label className="field">
              שם פרטי
              <input required autoComplete="given-name" value={firstName} onChange={(e) => setFirstName(e.target.value)} className="input" />
            </label>
            <label className="field">
              שם משפחה
              <input required autoComplete="family-name" value={lastName} onChange={(e) => setLastName(e.target.value)} className="input" />
            </label>
          </div>
          <label className="field">
            שם משתמש
            <input required maxLength={40} autoComplete="username" value={userName} onChange={(e) => setUserName(e.target.value)} className="input" />
          </label>
          {!userId && (
            <>
              <label className="field">
                אימייל
                <input required type="email" dir="ltr" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="input text-right" />
              </label>
              <label className="field">
                סיסמה (לפחות {MIN_PASSWORD} תווים)
                <input
                  required
                  type="password"
                  minLength={MIN_PASSWORD}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="input"
                />
              </label>
            </>
          )}
          <label className="field">
            שנת לידה
            <input required type="number" inputMode="numeric" placeholder="למשל: 1990" autoComplete="bday-year" value={birthYear} onChange={(e) => setBirthYear(e.target.value)} className="input" />
          </label>
          <div className="field" role="group" aria-label="מגדר">
            מגדר
            <div className="flex gap-1.5">
              {GENDERS.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className="chip flex-1 justify-center text-[15px] py-2.5"
                  aria-pressed={gender === value}
                  onClick={() => setGender(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <label className="field">
            עיר
            <select value={city} onChange={(e) => setCity(e.target.value)} className="input">
              {CITIES.map((c) => (
                <option key={c} value={c}>{CITY_LABELS[c]}</option>
              ))}
            </select>
          </label>
          <label className="field">
            כתובת (לא חובה)
            <input
              maxLength={200}
              autoComplete="street-address"
              placeholder="רחוב, מספר, שכונה"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="input"
            />
          </label>
          <LocationPicker
            value={pin}
            onChange={setPin}
            city={city}
            onCityChange={setCity}
            purpose="לא חובה. משמש לחישוב המרחק שלכם ממוצרים."
            privacy="המיקום השמור בפרופיל לא מוצג למשתמשים אחרים."
          />
          <label className="flex items-center gap-2 text-sm">
            <input
              required
              type="checkbox"
              checked={agreedToTerms}
              onChange={(e) => setAgreedToTerms(e.target.checked)}
              className="w-[18px] h-[18px] accent-green"
            />
            <span>
              קראתי ואני מסכים/ה ל<Link href="/terms" target="_blank" className="underline font-bold">תנאי השימוש</Link>
            </span>
          </label>
          {error && (
            <p role="alert" className="text-rust font-bold m-0">
              {error} {error === EMAIL_TAKEN && <Link href="/login">לכניסה</Link>}
            </p>
          )}
          <button disabled={busy} type="submit" className="btn-primary mt-2">
            <span>{busy ? "רק רגע..." : userId ? "סיום ההרשמה" : "הרשמה"}</span>
            <span>←</span>
          </button>
        </form>
      )}
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<p className="page">טוען...</p>}>
      <RegisterInner />
    </Suspense>
  );
}
