"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/AuthContext";
import { CITY_COORDS, cityCenter, distanceKm, formatDistance, itemPoint } from "@/lib/geo";
import { daysUntil, isoDate } from "@/lib/dates";
import { CATEGORIES, CATEGORY_COLORS, CITIES, CITY_LABELS } from "@/lib/constants";
import IllustratedMap, { MapHandle, MapPoint } from "@/components/IllustratedMap";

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
  photo_url: string | null;
  photo_disabled: boolean;
};

// exact=false: the owner gave no location, so ll is only the city's center
type Item = ItemRow & { daysLeft: number; ll: [number, number]; exact: boolean };

// d3 wants [lon, lat]; lib/geo keeps [lat, lon]
const CITY_CENTERS = Object.fromEntries(
  Object.entries(CITY_COORDS).map(([city, [lat, lon]]) => [city, [lon, lat] as [number, number]])
);

const CITY_ONLY = "מיקום לפי עיר בלבד";
const GEO_ERRORS: Record<number, string> = {
  1: "הגישה למיקום נחסמה. אפשר לאשר אותה בהגדרות הדפדפן.",
  2: "לא הצלחנו לאתר את המיקום שלכם כרגע.",
  3: "איתור המיקום נמשך יותר מדי זמן. נסו שוב.",
};

const expiryText = (d: number) => (d <= 0 ? "עד היום" : d === 1 ? "עד מחר" : `עוד ${d} ימים`);

export default function MapPage() {
  const { userId, profile } = useAuth();
  const [items, setItems] = useState<Item[]>([]);
  const [status, setStatus] = useState<"loading" | "error" | "ready">("loading");
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState("");
  const [selectedCity, setSelectedCity] = useState<string | null>(null);
  const [highlightId, setHighlightId] = useState<number | null>(null);
  // more than one id: items that share a marker, shown as a short list
  const [popupIds, setPopupIds] = useState<number[]>([]);
  // the browser's location stays in this component, it is never sent to our server
  const [here, setHere] = useState<{ lat: number; lon: number } | null>(null);
  const [locating, setLocating] = useState(false);
  const [geoMessage, setGeoMessage] = useState("");
  const mapRef = useRef<MapHandle | null>(null);

  useEffect(() => {
    supabase
      .from("food_items")
      .select(
        "id,user_id,item_name,category,pickup_city,pickup_area,approx_lat,approx_lon,expiry_date,photo_url,photo_disabled"
      )
      .gte("expiry_date", isoDate())
      .order("expiry_date", { ascending: true })
      .then(({ data, error }) => {
        if (error) {
          setStatus("error");
          return;
        }
        setItems(
          (data as ItemRow[]).flatMap((r) => {
            const p = CITY_CENTERS[r.pickup_city] && itemPoint(r);
            return p ? [{ ...r, daysLeft: daysUntil(r.expiry_date), ll: [p.lon, p.lat], exact: p.exact }] : [];
          })
        );
        setStatus("ready");
      });
  }, [attempt]);

  const home = profile && profile.lat !== null && profile.lon !== null ? { lat: profile.lat, lon: profile.lon } : null;
  const viewer = here ?? home;
  const itemDistance = (i: Item) =>
    viewer && i.exact ? distanceKm(viewer, { lat: i.ll[1], lon: i.ll[0] }) : null;
  const place = (i: Item) => {
    const km = itemDistance(i);
    return [i.pickup_area, i.exact ? null : CITY_ONLY, km === null ? null : formatDistance(km)].filter(Boolean).join(" · ");
  };

  const visible = useMemo(() => items.filter((i) => !filter || i.category === filter), [items, filter]);
  // rows arrive sorted by expiry; items without a location have no distance and go last
  const byCity = (city: string) => {
    const its = visible.filter((i) => i.pickup_city === city);
    return viewer ? its.sort((a, b) => (itemDistance(a) ?? 1e9) - (itemDistance(b) ?? 1e9)) : its;
  };
  const cityOrder = [...CITIES].sort((a, b) => byCity(b).length - byCity(a).length);
  const activeCities = new Set(visible.map((i) => i.pickup_city)).size;
  const soon = visible.filter((i) => i.daysLeft <= 1).length;

  const points: MapPoint[] = useMemo(
    () =>
      visible.map((i) => ({
        id: i.id,
        city: i.pickup_city,
        ll: i.ll,
        exact: i.exact,
        color: CATEGORY_COLORS[i.category] ?? "#c9552b",
        today: i.daysLeft <= 0,
        tip: [i.item_name, i.pickup_area, i.exact ? null : CITY_ONLY, expiryText(i.daysLeft)].filter(Boolean).join(" · "),
      })),
    [visible]
  );

  const popupItems = visible.filter((i) => popupIds.includes(i.id));
  const popupItem = popupItems.length === 1 ? popupItems[0] : undefined;
  const isMine = popupItem !== undefined && popupItem.user_id === userId;
  const chatUrl = popupItem ? `/chat?with=${popupItem.user_id}&item=${popupItem.id}` : "";

  function toggleCity(city: string) {
    setPopupIds([]);
    if (selectedCity === city) {
      setSelectedCity(null);
      mapRef.current?.reset();
      return;
    }
    setSelectedCity(city);
    // a stray far-away pin shouldn't pull the view back out to where there are no streets
    const center = cityCenter(city)!;
    const near = byCity(city).filter((i) => distanceKm(center, { lat: i.ll[1], lon: i.ll[0] }) < 12);
    const pinned = near.some((i) => i.exact);
    mapRef.current?.zoomTo(pinned ? near.map((i) => i.ll) : [CITY_CENTERS[city]], { min: 11, max: pinned ? 15 : 13 });
  }

  function openItem(item: Item) {
    setSelectedCity(item.pickup_city);
    setPopupIds([item.id]);
    mapRef.current?.zoomTo([item.ll], { max: item.exact ? 16 : 13, popup: true });
  }

  function locate() {
    setGeoMessage("");
    if (!navigator.geolocation) {
      setGeoMessage("הדפדפן הזה לא תומך באיתור מיקום.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords: { latitude: lat, longitude: lon } }) => {
        setLocating(false);
        if (lat < 29.3 || lat > 33.5 || lon < 34 || lon > 36) {
          setGeoMessage("נראה שאתם מחוץ לאזור המפה.");
          return;
        }
        setHere({ lat, lon });
        setPopupIds([]);
        mapRef.current?.zoomTo([[lon, lat]], { max: 14 });
      },
      (e) => {
        setLocating(false);
        setGeoMessage(GEO_ERRORS[e.code] ?? GEO_ERRORS[2]);
      },
      { timeout: 10000, maximumAge: 60000 }
    );
  }

  return (
    <div className="flex flex-col-reverse md:flex-row h-[calc(100dvh-64px)] min-h-[620px]">
      <aside
        className="flex flex-col min-h-0 flex-[1_1_50%] overflow-y-auto md:overflow-visible md:flex-none md:w-[360px] border-t-[1.6px] md:border-t-0 md:border-l-[1.6px] border-ink"
        style={{ background: "var(--header) var(--paper-noise)" }}
      >
        <div className="px-5 md:px-7 pt-5 md:pt-[26px] pb-5 flex flex-col gap-3.5 border-b-[1.6px] border-ink">
          <div className="flex justify-between items-baseline gap-3">
            <div className="eyebrow tracking-[.08em]">מפת זמינות</div>
            <Link href="/board" className="text-sm font-bold no-underline">לתצוגת לוח ←</Link>
          </div>
          <h1 className="display text-[52px] md:text-[64px]">
            {status === "loading" ? (
              "טוענים את המפה…"
            ) : status === "error" ? (
              "המוצרים לא נטענו"
            ) : visible.length ? (
              <>
                <span className="text-rust">{visible.length}</span> מוצרים מחכים לאיסוף
              </>
            ) : (
              "אין כרגע מוצרים"
            )}
          </h1>
          <p className="m-0 font-semibold text-base leading-[1.4] text-ink/70" role="status">
            {status === "loading"
              ? "עוד רגע המוצרים יופיעו כאן."
              : status === "error"
                ? "בדקו את החיבור לאינטרנט ונסו שוב."
                : visible.length
                  ? `ב־${activeCities} ערים · ${soon} מהם עד מחר`
                  : filter
                    ? "נסו קטגוריה אחרת."
                    : "מוצרים חדשים יופיעו כאן ברגע שיפורסמו."}
          </p>
          {status === "error" && (
            <button
              type="button"
              className="btn-outline"
              onClick={() => {
                setStatus("loading");
                setAttempt((n) => n + 1);
              }}
            >
              ניסיון נוסף
            </button>
          )}
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className="chip font-bold" aria-pressed={!filter} onClick={() => setFilter("")}>
              הכל
            </button>
            {CATEGORIES.map((c) => (
              <button key={c} type="button" className="chip font-bold" aria-pressed={filter === c} onClick={() => setFilter(c)}>
                <i className="dot w-2.5 h-2.5 border-[1.2px] border-current" style={{ background: CATEGORY_COLORS[c] }} />
                {c}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 md:overflow-y-auto [scrollbar-width:thin]">
          {status === "ready" && cityOrder.map((city) => {
            const its = byCity(city);
            const open = city === selectedCity;
            const zero = its.length === 0;
            return (
              <div
                key={city}
                className={open ? "bg-sand/70 border-b-[1.6px] border-ink" : "dashed-bottom"}
              >
                <button
                  type="button"
                  onClick={() => toggleCity(city)}
                  aria-expanded={open}
                  className="group w-full flex items-center gap-3.5 px-5 md:px-7 py-3 text-right cursor-pointer"
                >
                  <span
                    className={`flex-1 font-display font-bold text-[40px] leading-none ${zero ? "text-ink/30" : open ? "text-rust" : "group-hover:text-rust"}`}
                  >
                    {CITY_LABELS[city]}
                  </span>
                  <span
                    className={`font-display font-bold text-[27px] leading-none min-w-[34px] h-[30px] px-1.5 flex items-center justify-center rounded border-[1.3px] ${
                      zero ? "text-ink/30 border-ink/25" : open ? "bg-rust text-paper border-ink" : "bg-paper border-ink"
                    }`}
                  >
                    {its.length}
                  </span>
                </button>
                {open && (
                  <div className="px-5 md:px-7 pb-[22px] flex flex-col">
                    {its.length ? (
                      its.map((i) => {
                        const active = highlightId === i.id || popupIds.includes(i.id);
                        return (
                          <button
                            key={i.id}
                            type="button"
                            onClick={() => openItem(i)}
                            onMouseEnter={() => setHighlightId(i.id)}
                            onMouseLeave={() => setHighlightId(null)}
                            className={`group flex items-center gap-3 py-[11px] dashed-top text-right cursor-pointer ${
                              active ? "bg-paper -mx-2.5 px-2.5 rounded outline-[1.6px] outline-solid outline-rust -outline-offset-1" : ""
                            }`}
                          >
                            <i className="dot w-[13px] h-[13px] border-[1.3px] border-ink" style={{ background: CATEGORY_COLORS[i.category] }} />
                            <span className="flex-1 min-w-0">
                              <b className="block text-base group-hover:text-green">{i.item_name}</b>
                              <span className="text-[13px] text-ink/70">{place(i)}</span>
                            </span>
                            <span className={`text-[13px] font-bold whitespace-nowrap ${i.daysLeft <= 1 ? "text-rust" : "text-ink/70"}`}>
                              {expiryText(i.daysLeft)}
                            </span>
                          </button>
                        );
                      })
                    ) : (
                      <p className="m-0 font-semibold text-[15px] text-ink/65 pt-1 pb-2">{filter ? "אין כרגע מוצרים בקטגוריה הזו." : "אין כרגע מוצרים בעיר הזו."}</p>
                    )}
                    <Link
                      href={`/board?city=${encodeURIComponent(city)}`}
                      className="btn-primary mt-3.5 py-[11px] no-underline hover:bg-rust hover:text-paper"
                    >
                      <span>ללוח של {CITY_LABELS[city]}</span>
                      <span>←</span>
                    </Link>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </aside>

      <IllustratedMap
        handleRef={mapRef}
        className="flex-[1_1_50%] min-h-[300px] md:flex-1"
        points={points}
        cityLabels={CITY_LABELS}
        cityCenters={CITY_CENTERS}
        selectedCity={selectedCity}
        highlightId={highlightId}
        popupIds={popupItems.map((i) => i.id)}
        viewer={viewer && { ll: [viewer.lon, viewer.lat], label: here ? "אתם כאן" : "המיקום השמור שלכם" }}
        onMarkerClick={(city, pts, open) => {
          setSelectedCity(city);
          setPopupIds(open ? pts.map((p) => p.id) : []);
        }}
        onClosePopup={() => setPopupIds([])}
        popup={
          popupItem ? (
            <>
              <div className="flex items-start gap-3">
                <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                  <div className="f-amatic font-bold text-[19px] leading-none flex items-center gap-1.5 text-ink/60">
                    <i className="dot w-2.5 h-2.5 border-[1.2px] border-ink" style={{ background: CATEGORY_COLORS[popupItem.category] }} />
                    {popupItem.category}
                  </div>
                  <b className="text-[19px] leading-[1.15] break-words">{popupItem.item_name}</b>
                  <div className="text-[13px] text-ink/65">
                    {[CITY_LABELS[popupItem.pickup_city], place(popupItem)].filter(Boolean).join(" · ")}
                  </div>
                  <div className={`text-[13px] font-bold ${popupItem.daysLeft <= 1 ? "text-rust" : "text-ink/65"}`}>
                    {expiryText(popupItem.daysLeft)}
                  </div>
                </div>
                {popupItem.photo_url && !popupItem.photo_disabled && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={popupItem.photo_url}
                    alt={popupItem.item_name}
                    className="w-[76px] h-[76px] mt-5 flex-none object-cover rounded border-[1.3px] border-ink"
                  />
                )}
              </div>
              {popupItem.exact && (
                <p className="m-0 text-[12px] leading-[1.35] text-ink/65">המיקום משוער, הכתובת המדויקת נמסרת בצ&apos;אט</p>
              )}
              <Link
                href={isMine ? `/edit-item/${popupItem.id}` : userId ? chatUrl : `/login?returnUrl=${encodeURIComponent(chatUrl)}`}
                className="f-amatic mt-1 px-3 py-[9px] bg-ink text-paper rounded font-bold text-[22px] leading-none text-center no-underline hover:bg-rust hover:text-paper"
              >
                {!userId ? "התחברו כדי לתאם איסוף" : isMine ? "עריכת המוצר" : "בקשו לאסוף"}
              </Link>
            </>
          ) : popupItems.length > 1 ? (
            <>
              <b className="text-[17px] leading-[1.15] pl-6">
                {popupItems.length} מוצרים{popupItems.every((i) => !i.exact) && " ללא מיקום מדויק"}
              </b>
              {popupItems.map((i) => (
                <button
                  key={i.id}
                  type="button"
                  onClick={() => setPopupIds([i.id])}
                  className="flex items-center gap-2 pt-2 dashed-top text-right text-[15px] font-semibold cursor-pointer hover:text-green"
                >
                  <i className="dot w-2.5 h-2.5 border-[1.2px] border-ink" style={{ background: CATEGORY_COLORS[i.category] }} />
                  <span className="flex-1 min-w-0 break-words">{i.item_name}</span>
                  <span className="text-[12px] text-ink/65 whitespace-nowrap">{expiryText(i.daysLeft)}</span>
                </button>
              ))}
            </>
          ) : null
        }
      >
        <div className="map-locate">
          <button type="button" onClick={locate} disabled={locating}>
            {locating ? "מאתרים…" : "המיקום שלי"}
          </button>
          <p role="status">{geoMessage}</p>
        </div>
      </IllustratedMap>
    </div>
  );
}
