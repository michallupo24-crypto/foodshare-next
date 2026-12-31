"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/AuthContext";
import { safeReturnUrl } from "@/lib/returnUrl";

const AUTH_ERRORS: Record<string, string> = {
  invalid_credentials: "האימייל או הסיסמה שגויים.",
  email_not_confirmed: "צריך לאשר את כתובת האימייל דרך הקישור שנשלח אליכם, ואז לנסות שוב.",
  user_banned: "החשבון נחסם. אפשר לפנות למנהלי האתר.",
  over_request_rate_limit: "יותר מדי ניסיונות. המתינו כמה דקות ונסו שוב.",
  validation_failed: "כתובת האימייל או הסיסמה אינן תקינות.",
};
const NETWORK_ERROR = "אין תקשורת עם השרת. בדקו את החיבור לאינטרנט ונסו שוב.";

function LoginInner() {
  const router = useRouter();
  const returnUrl = safeReturnUrl(useSearchParams().get("returnUrl"));
  const { userId, profile, loading, profileError, blocked } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const registerUrl = `/register?returnUrl=${encodeURIComponent(returnUrl)}`;
  const unfinished = !profile && !profileError;

  // runs after a successful login and also for visitors who are already signed
  // in. AuthContext has checked by now that the account isn't blocked.
  useEffect(() => {
    if (loading || !userId) return;
    router.replace(unfinished ? registerUrl : returnUrl);
  }, [loading, userId, unfinished, registerUrl, returnUrl, router]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (!signInError) {
        // only a statistic - not worth delaying the login for
        supabase.rpc("increment_login_count").then(() => {});
      } else if (signInError.name === "AuthRetryableFetchError") {
        setError(NETWORK_ERROR);
      } else {
        setError(AUTH_ERRORS[signInError.code ?? ""] ?? "ההתחברות נכשלה. נסו שוב בעוד רגע.");
      }
    } catch {
      setError(NETWORK_ERROR);
    } finally {
      setBusy(false);
    }
  }

  const shownError = error || (blocked && !busy ? "החשבון נחסם. אפשר לפנות למנהלי האתר." : "");
  const entering = busy || userId !== null;

  return (
    <div className="page split items-center pt-12">
      <div className="flex flex-col gap-3.5">
        <div className="eyebrow">כניסה למערכת</div>
        <h1 className="display text-[80px]">
          ברוכים <span className="text-rust">השבים</span>
        </h1>
        <p className="lede m-0">מזון שנשאר אצלכם, מישהו בשכונה ישמח לקבל.</p>
      </div>

      <form onSubmit={handleSubmit} className="card form-card max-w-[440px] w-full justify-self-center">
        <i className="pin" />
        {shownError && <p role="alert" className="text-rust font-bold m-0">{shownError}</p>}
        <label className="field">
          אימייל
          <input required type="email" autoComplete="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} className="input text-right" />
        </label>
        <label className="field">
          סיסמה
          <input required type="password" autoComplete="current-password" dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} className="input text-right" />
        </label>
        <button disabled={entering} type="submit" className="btn-primary mt-2">
          <span>{entering ? "נכנסים..." : "כניסה"}</span>
          <span>←</span>
        </button>
        <Link href={registerUrl} className="self-center text-sm font-bold no-underline">
          עדיין לא רשומים? לחצו כאן להרשמה
        </Link>
      </form>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<p className="page">טוען...</p>}>
      <LoginInner />
    </Suspense>
  );
}
