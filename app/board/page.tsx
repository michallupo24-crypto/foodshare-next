"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/AuthContext";
import { cityCenter, distanceKm, formatDistance, itemPoint, nearestCity, type LatLon } from "@/lib/geo";
import { daysUntil, isoDate } from "@/lib/dates";
import { CITIES, CITY_LABELS, CATEGORIES, CATEGORY_COLORS, tilt } from "@/lib/constants";

type ItemRow = {
  id: number;
  user_id: string;
  item_name: string;
  category: string;
  pickup_city: string;
  pickup_area: string | null;
  approx_lat: number | null;
  approx_lon: number | null;
  expiry_date: string;
  post_date: string;
  quantity: number;
  photo_url: string | null;
  photo_disabled: boolean;
  profiles: { username: string } | null;
};

// exact=false: only the viewer's city is known, so its center stands in for them
type Viewer = LatLon & { exact: boolean; city: string | null };

const GRID = "grid gap-x-[22px] gap-y-7 [grid-template-columns:repeat(auto-fill,minmax(260px,1fr))]";

// for sorting only
function kmTo(viewer: Viewer, item: ItemRow): number {
  const point = itemPoint(item);
  if (!point) return Infinity;
  // same city but nothing closer is known: after the measured ones nearby, before other cities
  if (!point.exact && viewer.city === item.pickup_city) return 10;
  return distanceKm(viewer, point);
}

// null when there is nothing honest to say (unknown place, or same city and no closer detail)
function distanceText(viewer: Viewer, item: ItemRow): string | null {
  const point = itemPoint(item);
  if (!point || (!point.exact && viewer.city === item.pickup_city)) return null;
  const text = formatDistance(distanceKm(viewer, point));
  return viewer.exact && point.exact ? text : `${text} (הערכה לפי עיר)`;
}

// the filters live in the URL, so "back" and links like /board?city=Haifa work.
// replaceState updates useSearchParams at once, without a server request per keystroke.
function setParam(name: string, value: string) {
  const params = new URLSearchParams(window.location.search);
  if (value) params.set(name, value);
  else params.delete(name);
  const query = params.toString();
  window.history.replaceState(null, "", query ? `/board?${query}` : "/board");
}

function BoardInner() {
  const searchParams = useSearchParams();
  const { userId, profile, loading: authLoading } = useAuth();
  const [items, setItems] = useState<ItemRow[]>([]);
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");
  const [attempt, setAttempt] = useState(0);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    supabase
      .from("food_items")
      .select(
        "id,user_id,item_name,category,pickup_city,pickup_area,approx_lat,approx_lon,expiry_date,post_date,quantity,photo_url,photo_disabled,profiles(username)"
      )
      .gte("expiry_date", isoDate())
      .order("expiry_date", { ascending: true })
      .order("id", { ascending: false })
      .then(({ data, error }) => {
        if (cancelled) return;
        setItems((data ?? []) as unknown as ItemRow[]);
        setStatus(error ? "error" : "ready");
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  let viewer: Viewer | null = null;
  if (profile) {
    if (profile.lat !== null && profile.lon !== null) {
      const point = { lat: profile.lat, lon: profile.lon };
      viewer = { ...point, exact: true, city: nearestCity(point) ?? profile.city };
    } else {
      const center = cityCenter(profile.city);
      viewer = center && { ...center, exact: false, city: profile.city };
    }
  }

  const query = searchParams.get("q") ?? "";
  const city = CITIES.find((c) => c === searchParams.get("city")) ?? "";
  const category = CATEGORIES.find((c) => c === searchParams.get("category")) ?? "";
  const sortParam = searchParams.get("sort");
  const sort = sortParam === "new" || (sortParam === "near" && viewer) ? sortParam : "expiry";

  // the search box is uncontrolled so typing never waits for the URL; this
  // catches changes from elsewhere (clear button, the nav link)
  useEffect(() => {
    const input = searchRef.current;
    if (input && document.activeElement !== input) input.value = query;
  }, [query]);

  const needle = query.trim().toLowerCase();
  // items arrive ordered by expiry, which is the default sort
  const shown = items.filter(
    (item) =>
      (!city || item.pickup_city === city) &&
      (!category || item.category === category) &&
      (!needle || item.item_name.toLowerCase().includes(needle))
  );
  if (sort === "new") shown.sort((a, b) => Date.parse(b.post_date) - Date.parse(a.post_date));
  if (sort === "near" && viewer) {
    const from = viewer;
    // "|| 0" covers Infinity - Infinity
    shown.sort((a, b) => kmTo(from, a) - kmTo(from, b) || 0);
  }

  function retry() {
    setStatus("loading");
    setAttempt((n) => n + 1);
  }

  function clearFilters() {
    ["q", "city", "category"].forEach((name) => setParam(name, ""));
  }

  async function handleDelete(item: ItemRow) {
    if (!confirm(`למחוק את "${item.item_name}"? אי אפשר לשחזר.`)) return;
    setBusyId(item.id);
    // without permission the database deletes nothing and reports no error
    const { data, error } = await supabase.from("food_items").delete().eq("id", item.id).select("id");
    setBusyId(null);
    if (error || !data?.length) {
      setMessage({ text: "המחיקה נכשלה. נסו שוב.", ok: false });
      return;
    }
    setItems((prev) => prev.filter((i) => i.id !== item.id));
    setMessage({ text: "המוצר נמחק.", ok: true });
    // storage only lets people delete their own files, so an admin can't do this for others
    const path = item.user_id === userId && item.photo_url?.split("/item-photos/")[1];
    if (path) await supabase.storage.from("item-photos").remove([path]);
  }

  async function handleReport(item: ItemRow) {
    if (!confirm("לדווח על התמונה כלא הולמת או מזויפת?")) return;
    setBusyId(item.id);
    const { error } = await supabase
      .from("photo_reports")
      .insert({ item_id: item.id, reporter_id: userId, reason: "דיווח מלוח המודעות" });
    setBusyId(null);
    if (error) {
      setMessage({ text: "הדיווח לא נשלח. נסו שוב.", ok: false });
      return;
    }
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, photo_disabled: true } : i)));
    setMessage({ text: "תודה, התמונה הוסתרה עד לבדיקת מנהל/ת.", ok: true });
  }

  return (
    <div className="page flex flex-col gap-7">
      <div className="page-head gap-3.5">
        <div className="flex justify-between items-baseline gap-3 flex-wrap">
          <div className="eyebrow">זמין עכשיו</div>
          <Link href="/map" className="text-sm font-bold no-underline">לתצוגת מפה ←</Link>
        </div>
        <h1 className="display">
          {status === "loading" && "טוען מוצרים..."}
          {status === "error" && "הלוח לא נטען"}
          {status === "ready" &&
            (shown.length === 1 ? (
              <>מוצר <span className="text-rust">אחד</span> מחכה לאיסוף</>
            ) : (
              <><span className="text-rust">{shown.length}</span> מוצרים מחכים לאיסוף</>
            ))}
        </h1>
        <p className="lede max-w-[640px] m-0">
          מטעמי פרטיות מוצגים כאן רק אזור האיסוף ומרחק משוער. הכתובת המדויקת נמסרת ע&quot;י המפרסם/ת דרך הצ&apos;אט.
        </p>
        {!userId && !authLoading && (
          <p className="lede m-0">
            <Link href="/register" className="font-bold underline">הירשמו</Link> כדי לראות מרחק עד המוצרים.
          </p>
        )}

        <div className="flex flex-col gap-2.5 mt-1.5">
          <input
            ref={searchRef}
            type="search"
            aria-label="חיפוש לפי שם מוצר"
            placeholder="חיפוש לפי שם מוצר"
            defaultValue={query}
            onChange={(e) => setParam("q", e.target.value)}
            className="input max-w-[420px]"
          />
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="סינון לפי עיר">
            <Chip on={!city} onClick={() => setParam("city", "")}>כל הערים</Chip>
            {CITIES.map((c) => (
              <Chip key={c} on={city === c} onClick={() => setParam("city", c)}>{CITY_LABELS[c]}</Chip>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="סינון לפי קטגוריה">
            <Chip on={!category} onClick={() => setParam("category", "")}>כל הקטגוריות</Chip>
            {CATEGORIES.map((c) => (
              <Chip key={c} on={category === c} onClick={() => setParam("category", c)}>
                <i className="dot" style={{ background: CATEGORY_COLORS[c] }} />
                {c}
              </Chip>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="מיון">
            <span className="text-[13px] font-bold text-ink/60 me-1">מיון:</span>
            <Chip on={sort === "expiry"} onClick={() => setParam("sort", "")}>תוקף קרוב</Chip>
            {viewer && <Chip on={sort === "near"} onClick={() => setParam("sort", "near")}>הכי קרוב אליי</Chip>}
            <Chip on={sort === "new"} onClick={() => setParam("sort", "new")}>חדש</Chip>
          </div>
        </div>
      </div>

      {/* sticky, so the answer is visible also when acting on a card far down */}
      <div role="status" className="sticky top-[76px] z-10 empty:absolute">
        {message && (
          <div className="card px-4 py-2.5 flex justify-between items-center gap-3 text-sm font-semibold">
            <span className={message.ok ? "text-green" : "text-rust"}>{message.text}</span>
            <button type="button" onClick={() => setMessage(null)} className="font-bold cursor-pointer">סגירה</button>
          </div>
        )}
      </div>

      {status === "loading" && (
        <div className={GRID} aria-hidden="true">
          {[0, 1, 2, 3, 4, 5].map((n) => (
            <div key={n} className="card pt-[26px] px-3.5 pb-3.5 flex flex-col gap-3 animate-pulse">
              <div className="h-[120px] bg-sand rounded-sm" />
              <div className="h-7 w-2/3 bg-sand rounded-sm" />
              <div className="h-4 w-1/2 bg-sand rounded-sm" />
              <div className="h-4 w-full bg-sand rounded-sm" />
            </div>
          ))}
        </div>
      )}

      {status === "error" && (
        <div role="alert" className="flex flex-col gap-3">
          <p className="font-bold text-lg m-0">לא הצלחנו לטעון את המוצרים. בדקו את החיבור לאינטרנט ונסו שוב.</p>
          <button type="button" onClick={retry} className="btn-outline">ניסיון נוסף</button>
        </div>
      )}

      {status === "ready" && items.length === 0 && (
        <div className="flex flex-col gap-3">
          <p className="font-bold text-lg m-0">אין כרגע מוצרים על הלוח. אולי תהיו הראשונים?</p>
          <Link href={userId ? "/add-item" : "/register"} className="btn-outline no-underline">
            {userId ? "פרסום מוצר" : "הרשמה ופרסום מוצר"}
          </Link>
        </div>
      )}

      {status === "ready" && items.length > 0 && shown.length === 0 && (
        <div className="flex flex-col gap-3">
          <p className="font-bold text-lg m-0">אין מוצרים שמתאימים לחיפוש ולסינון.</p>
          <button type="button" onClick={clearFilters} className="btn-outline">ניקוי הסינון</button>
        </div>
      )}

      {status === "ready" && shown.length > 0 && (
        <div className={GRID}>
          {shown.map((item, index) => {
            const daysLeft = daysUntil(item.expiry_date);
            const urgent = daysLeft <= 1;
            const own = userId === item.user_id;
            const distance = viewer && !own ? distanceText(viewer, item) : null;
            const chatUrl = `/chat?with=${item.user_id}&item=${item.id}`;
            const busy = busyId === item.id;
            return (
              <div
                key={item.id}
                className="card tilted pt-[26px] px-3.5 pb-3.5 flex flex-col gap-3"
                style={{ transform: tilt(index) }}
              >
                <i className="pin top-2.5 right-1/2 -mr-1" />
                <ItemPhoto item={item} />
                <div className="flex justify-between items-start gap-2">
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <span className="font-display font-bold text-[32px] leading-none [overflow-wrap:anywhere]">
                      {item.item_name}
                    </span>
                    <span className="flex items-center gap-1.5 text-[13px] text-ink/60">
                      <i className="dot border border-ink" style={{ background: CATEGORY_COLORS[item.category] ?? "transparent" }} />
                      {item.category}
                    </span>
                  </div>
                  <span
                    className={`text-xs font-bold rounded px-2.5 py-1 whitespace-nowrap ${urgent ? "bg-rust text-paper" : "bg-[var(--green-chip)] text-green"}`}
                  >
                    {daysLeft <= 0 ? "היום" : daysLeft === 1 ? "מחר" : `נותרו ${daysLeft} ימים`}
                  </span>
                </div>
                <div className="flex flex-col gap-0.5 text-sm text-ink/70 [overflow-wrap:anywhere]">
                  <span>כמות: {item.quantity}</span>
                  <span>
                    {[item.pickup_area, CITY_LABELS[item.pickup_city] ?? item.pickup_city].filter(Boolean).join(" · ")}
                  </span>
                  {distance && <span className="font-semibold text-green">{distance}</span>}
                </div>
                <div className="mt-auto dashed-top pt-2.5 flex justify-between items-center flex-wrap gap-2 text-sm">
                  {own ? (
                    <span className="text-xs font-bold rounded px-2.5 py-1 bg-[var(--green-chip)] text-green">שלי</span>
                  ) : (
                    <Link href={`/profile/${item.user_id}`} className="font-bold text-ink no-underline [overflow-wrap:anywhere]">
                      {item.profiles?.username}
                    </Link>
                  )}
                  <div className="flex gap-3 flex-wrap">
                    {userId && !own && <Link href={chatUrl} className="font-bold no-underline">הודעה ←</Link>}
                    {!userId && !authLoading && (
                      <Link href={`/login?returnUrl=${encodeURIComponent(chatUrl)}`} className="font-bold no-underline">
                        התחברו כדי לתאם
                      </Link>
                    )}
                    {userId && (own || profile?.is_admin) && (
                      <>
                        <Link href={`/edit-item/${item.id}`} className="font-semibold text-ink no-underline">עריכה</Link>
                        <button type="button" disabled={busy} onClick={() => handleDelete(item)} className="text-rust font-semibold cursor-pointer disabled:opacity-50">
                          מחיקה
                        </button>
                      </>
                    )}
                    {userId && !own && item.photo_url && !item.photo_disabled && (
                      <button type="button" disabled={busy} onClick={() => handleReport(item)} className="text-rust font-semibold cursor-pointer disabled:opacity-50">
                        דיווח על התמונה
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className="chip" aria-pressed={on} onClick={onClick}>
      {children}
    </button>
  );
}

function ItemPhoto({ item }: { item: ItemRow }) {
  const [broken, setBroken] = useState(false);
  const hidden = item.photo_url && item.photo_disabled;
  return (
    <div className="h-[120px] bg-sand border border-ink/25 rounded-sm flex items-center justify-center font-bold text-sm text-ink/50 overflow-hidden">
      {item.photo_url && !hidden && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={item.photo_url}
          alt={`תמונה של ${item.item_name}`}
          loading="lazy"
          onError={() => setBroken(true)}
          className="w-full h-full object-cover"
        />
      ) : hidden ? (
        "התמונה מוסתרת לבדיקה"
      ) : (
        "אין תמונה למוצר זה"
      )}
    </div>
  );
}

export default function BoardPage() {
  return (
    <Suspense fallback={<p className="page">טוען...</p>}>
      <BoardInner />
    </Suspense>
  );
}
