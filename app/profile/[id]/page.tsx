"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/AuthContext";
import { daysUntil, isoDate } from "@/lib/dates";
import { CATEGORY_COLORS, CITY_LABELS, tilt } from "@/lib/constants";

type ProfileInfo = { username: string; city: string | null; trust_points: number; created_at: string };
type ReviewSummary = { average_rating: number; review_count: number };
type Review = { id: number; rating: number; comment: string | null; created_at: string };
type Item = {
  id: number;
  item_name: string;
  category: string;
  pickup_city: string;
  pickup_area: string | null;
  expiry_date: string;
  quantity: number;
};

type Loaded = {
  id: string; // whose data this is, so a previous profile is never shown under a new URL
  error: boolean;
  profile: ProfileInfo | null;
  summary: ReviewSummary | null;
  reviews: Review[];
  items: Item[];
};

async function fetchAll(id: string): Promise<Loaded> {
  const [profile, summary, reviews, items] = await Promise.all([
    supabase.from("profiles").select("username,city,trust_points,created_at").eq("id", id).maybeSingle(),
    supabase.from("review_summaries").select("average_rating,review_count").eq("reviewee_id", id).maybeSingle(),
    supabase
      .from("reviews")
      .select("id,rating,comment,created_at")
      .eq("reviewee_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("food_items")
      .select("id,item_name,category,pickup_city,pickup_area,expiry_date,quantity")
      .eq("user_id", id)
      .gte("expiry_date", isoDate())
      .order("expiry_date"),
  ]);
  // 22P02: the id in the URL isn't a valid uuid, i.e. there is no such user
  const badId = profile.error?.code === "22P02";
  return {
    id,
    error: !badId && [profile, summary, reviews, items].some((r) => r.error),
    profile: profile.data,
    summary: summary.data,
    reviews: reviews.data ?? [],
    items: items.data ?? [],
  };
}

export default function PublicProfilePage() {
  const { id } = useParams<{ id: string }>();
  const { userId, loading: authLoading } = useAuth();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetchAll(id).then((result) => {
      if (!cancelled) setLoaded(result);
    });
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

  function retry() {
    setLoaded(null);
    setAttempt((n) => n + 1);
  }

  if (loaded?.id !== id) return <p className="page page-narrow" role="status">טוען פרופיל...</p>;

  if (loaded.error) {
    return (
      <div className="page page-narrow flex flex-col gap-3" role="alert">
        <h1 className="display">הפרופיל לא נטען</h1>
        <p className="lede m-0">בדקו את החיבור לאינטרנט ונסו שוב.</p>
        <button type="button" onClick={retry} className="btn-outline">ניסיון נוסף</button>
      </div>
    );
  }

  const { profile, summary, reviews, items } = loaded;
  if (!profile) {
    return (
      <div className="page page-narrow flex flex-col gap-3">
        <h1 className="display">המשתמש/ת לא נמצא/ה</h1>
        <p className="lede m-0">ייתכן שהקישור שגוי או שהחשבון נמחק.</p>
        <Link href="/board" className="btn-outline no-underline">ללוח המזון ←</Link>
      </div>
    );
  }

  const own = userId === id;

  function itemHref(itemId: number) {
    if (own) return `/edit-item/${itemId}`;
    const chat = `/chat?with=${id}&item=${itemId}`;
    return userId || authLoading ? chat : `/login?returnUrl=${encodeURIComponent(chat)}`;
  }

  return (
    <div className="page page-narrow flex flex-col gap-7">
      <div className="page-head">
        <div className="eyebrow">פרופיל{profile.city && ` · ${CITY_LABELS[profile.city] ?? profile.city}`}</div>
        <h1 className="display text-[72px] [overflow-wrap:anywhere]">{profile.username}</h1>
        <p className="lede m-0">
          בקהילה מאז {new Date(profile.created_at).toLocaleDateString("he-IL", { month: "long", year: "numeric" })}
        </p>
        <div className="flex gap-7 flex-wrap mt-2">
          {summary ? (
            <Stat
              value={summary.average_rating}
              label={summary.review_count === 1 ? "לפי ביקורת אחת" : `ממוצע מתוך ${summary.review_count} ביקורות`}
            />
          ) : (
            <p className="lede m-0 self-end">אין עדיין ביקורות.</p>
          )}
          <Stat value={profile.trust_points} label="נקודות אמון" />
        </div>
        {userId && !own && (
          <Link href={`/chat?with=${id}`} className="btn-primary self-start no-underline mt-2 text-paper hover:text-paper">
            <span>שליחת הודעה</span>
            <span>←</span>
          </Link>
        )}
      </div>

      <section className="flex flex-col gap-3.5">
        <h2 className="eyebrow text-ink/55 m-0">מוצרים זמינים עכשיו</h2>
        {items.length === 0 && <p className="lede m-0">אין כרגע מוצרים זמינים.</p>}
        <div className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(220px,1fr))] empty:hidden">
          {items.map((item) => {
            const days = daysUntil(item.expiry_date);
            return (
              <Link key={item.id} href={itemHref(item.id)} className="card px-4 py-3 flex flex-col gap-1 no-underline text-ink">
                <span className="font-display font-bold text-[26px] leading-none [overflow-wrap:anywhere]">{item.item_name}</span>
                <span className="flex items-center gap-1.5 text-[13px] text-ink/60">
                  <i className="dot border border-ink" style={{ background: CATEGORY_COLORS[item.category] ?? "transparent" }} />
                  {item.category} · כמות: {item.quantity}
                </span>
                <span className="text-[13px] text-ink/60 [overflow-wrap:anywhere]">
                  {[item.pickup_area, CITY_LABELS[item.pickup_city] ?? item.pickup_city].filter(Boolean).join(" · ")}
                </span>
                <span className="flex justify-between gap-2 text-[13px] font-bold">
                  <span className={days <= 1 ? "text-rust" : "text-green"}>
                    {days <= 0 ? "בתוקף עד היום" : days === 1 ? "בתוקף עד מחר" : `נותרו ${days} ימים`}
                  </span>
                  <span className="text-green">{own ? "עריכה" : "לתיאום"} ←</span>
                </span>
              </Link>
            );
          })}
        </div>
      </section>

      {reviews.length > 0 && (
        <section className="flex flex-col gap-3.5">
          <h2 className="eyebrow text-ink/55 m-0">ביקורות שהתקבלו</h2>
          {reviews.map((r, index) => (
            <div key={r.id} className="card px-[18px] py-4 flex flex-col gap-1.5" style={{ transform: tilt(index, 0.5) }}>
              <div className="flex justify-between items-center">
                <span role="img" aria-label={`דירוג ${r.rating} מתוך 5`} className="text-green text-[17px] tracking-[2px]">
                  {"★".repeat(r.rating)}{"☆".repeat(5 - r.rating)}
                </span>
                <span className="text-xs text-ink/45">{new Date(r.created_at).toLocaleDateString("he-IL")}</span>
              </div>
              <p className="text-[15px] text-ink/75 m-0 [overflow-wrap:anywhere]">{r.comment || "ללא הערה"}</p>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <div className="flex flex-col">
      <span className="font-display font-bold text-[44px] leading-none text-green">{value}</span>
      <span className="text-[13px] text-ink/60">{label}</span>
    </div>
  );
}
