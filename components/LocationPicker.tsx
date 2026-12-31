"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";
import { CITY_LABELS } from "@/lib/constants";
import { cityCenter, nearestCity, type LatLon } from "@/lib/geo";

type LeafletView = { L: typeof import("leaflet"); map: import("leaflet").Map };

const ISRAEL = { lat: 31.9, lon: 34.95 };

// Leaflet's default marker images break under bundlers, so the pin is inline SVG
const PIN_SVG = `<svg viewBox="0 0 32 42" width="32" height="42" aria-hidden="true">
  <path d="M16 41C10 31 2 24 2 15a14 14 0 0 1 28 0c0 9-8 16-14 26Z" fill="#c9552b" stroke="#2a2a20" stroke-width="1.6"/>
  <circle cx="16" cy="15" r="5" fill="#faf6ea" stroke="#2a2a20" stroke-width="1.6"/>
</svg>`;

const keyOf = (p: LatLon | null) => (p ? `${p.lat},${p.lon}` : "");
const round = (n: number) => Math.round(n * 1e6) / 1e6;

function accuracyText(meters: number) {
  return meters < 1000 ? `${Math.round(meters / 10) * 10} מ'` : `${Math.round(meters / 100) / 10} ק"מ`;
}

function gpsErrorText(code: number) {
  if (code === 1) {
    return "הגישה למיקום חסומה. כדי לאפשר אותה: לחצו על הסמל שליד כתובת האתר בדפדפן, אשרו \"מיקום\" ונסו שוב. אפשר גם לנעוץ סיכה על המפה.";
  }
  if (code === 3) return "איתור המיקום נמשך יותר מדי זמן. נסו שוב, או נעצו סיכה על המפה.";
  return "לא הצלחנו לאתר את המיקום. בדקו ששירותי המיקום פועלים במכשיר, או נעצו סיכה על המפה.";
}

// No geocoding service is used (the terms promise that): the position comes
// only from a tap on the map or from the browser's GPS.
export default function LocationPicker({
  value,
  onChange,
  city,
  onCityChange,
  purpose,
  privacy = "אחרים רואים רק אזור משוער (כ-300 מ'). את המיקום המדויק רק אתם משתפים, בצ'אט.",
}: {
  value: LatLon | null;
  onChange: (value: LatLon | null) => void;
  city: string | null;
  onCityChange: (city: string) => void;
  purpose: string;
  privacy?: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<LeafletView | null>(null);
  const [mapFailed, setMapFailed] = useState(false);
  const [locating, setLocating] = useState(false);
  // a status describes one position; it disappears once the value moves on
  const [status, setStatus] = useState<{ key: string; text: string; warn?: boolean } | null>(null);
  const gpsRequest = useRef(0);
  const placedOnMap = useRef("");

  const lat = value?.lat;
  const lon = value?.lon;
  const hasPin = value !== null;

  function place(point: LatLon | null, text: string, warn = false) {
    gpsRequest.current += 1; // a manual choice wins over a GPS answer still on its way
    setLocating(false);
    setStatus({ key: keyOf(point), text, warn });
    onChange(point);
  }

  const placeFromMap = useEffectEvent((latlng: import("leaflet").LatLng) => {
    const { lat, lng } = latlng.wrap();
    const point = { lat: round(lat), lon: round(lng) };
    placedOnMap.current = keyOf(point);
    place(point, "הסיכה נקבעה. אפשר לגרור אותה כדי לדייק.");
  });

  useEffect(() => {
    let cancelled = false;
    let map: import("leaflet").Map | undefined;
    let observer: ResizeObserver | undefined;

    import("leaflet")
      .then((L) => {
        const container = containerRef.current;
        if (cancelled || !container) return;
        map = L.map(container, {
          // on touch screens one finger scrolls the page and two fingers move the map
          dragging: !window.matchMedia("(pointer: coarse)").matches,
          scrollWheelZoom: false,
          doubleClickZoom: false,
          zoomControl: false,
          minZoom: 7,
        });
        L.control.zoom({ zoomInTitle: "התקרבות", zoomOutTitle: "התרחקות" }).addTo(map);
        L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
          maxZoom: 19,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        }).addTo(map);
        map.on("click", (e) => placeFromMap(e.latlng));
        observer = new ResizeObserver(() => map?.invalidateSize());
        observer.observe(container);
        placedOnMap.current = "";
        setView({ L, map });
      })
      .catch(() => {
        if (!cancelled) setMapFailed(true);
      });

    return () => {
      cancelled = true;
      observer?.disconnect();
      map?.remove();
    };
  }, []);

  // drop a GPS answer that arrives after the picker is gone
  useEffect(
    () => () => {
      gpsRequest.current = -1;
    },
    []
  );

  useEffect(() => {
    if (!view || hasPin) return;
    const center = cityCenter(city);
    view.map.setView(center ? [center.lat, center.lon] : [ISRAEL.lat, ISRAEL.lon], center ? 13 : 8);
  }, [view, city, hasPin]);

  useEffect(() => {
    if (!view || lat === undefined || lon === undefined) return;
    const { L, map } = view;
    // don't move the map under a pin the user has just placed on it
    if (placedOnMap.current !== keyOf({ lat, lon })) map.setView([lat, lon], 16);
    const marker = L.marker([lat, lon], {
      draggable: true,
      keyboard: false,
      icon: L.divIcon({ className: "touch-none", html: PIN_SVG, iconSize: [32, 42], iconAnchor: [16, 41] }),
    }).addTo(map);
    marker.on("dragend", () => placeFromMap(marker.getLatLng()));
    return () => {
      marker.remove();
    };
  }, [view, lat, lon]);

  function locate() {
    const key = keyOf(value);
    if (!navigator.geolocation) {
      setStatus({ key, text: "הדפדפן לא תומך באיתור מיקום. אפשר לנעוץ סיכה על המפה.", warn: true });
      return;
    }
    gpsRequest.current += 1;
    const request = gpsRequest.current;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (request !== gpsRequest.current) return;
        const rough = coords.accuracy > 100;
        place(
          { lat: round(coords.latitude), lon: round(coords.longitude) },
          rough
            ? `המיקום נקלט, אבל הוא עלול לסטות בכ-${accuracyText(coords.accuracy)}. כדאי לתקן את הסיכה על המפה.`
            : "המיקום הנוכחי נקלט. אפשר לגרור את הסיכה כדי לדייק.",
          rough
        );
      },
      (error) => {
        if (request !== gpsRequest.current) return;
        setLocating(false);
        setStatus({ key, text: gpsErrorText(error.code), warn: true });
      },
      { enableHighAccuracy: true, timeout: 10_000 }
    );
  }

  const current = status?.key === keyOf(value) ? status : null;
  const statusText = locating
    ? "מאתר את המיקום..."
    : (current?.text ?? (hasPin ? "נבחר מיקום על המפה." : "עדיין לא נבחר מיקום."));
  const pinCity = value && nearestCity(value);
  const farFromCity = value !== null && city !== null && pinCity !== city;

  return (
    <div className="field" role="group" aria-label="מיקום על המפה">
      <span>מיקום על המפה</span>
      <span className="text-sm font-normal text-ink/70">{purpose}</span>

      <button type="button" onClick={locate} disabled={locating} className="btn-outline disabled:opacity-60">
        {locating ? "מאתר..." : "להשתמש במיקום הנוכחי שלי"}
      </button>

      {mapFailed ? (
        <p className="m-0 text-sm text-rust">המפה לא נטענה. אפשר להשתמש במיקום הנוכחי או לרענן את העמוד.</p>
      ) : (
        <>
          {/* isolate keeps Leaflet's high z-indexes below the sticky nav */}
          <div className="relative isolate overflow-hidden rounded border-[1.3px] border-ink">
            <div ref={containerRef} dir="ltr" className="h-64 w-full" />
          </div>
          <span className="text-[13px] font-normal text-ink/70">
            לחיצה על המפה נועצת סיכה, ואפשר לגרור אותה.
            <span className="hidden pointer-coarse:inline"> להזזת המפה השתמשו בשתי אצבעות.</span>
          </span>
        </>
      )}

      <p role="status" aria-live="polite" className={`m-0 text-sm ${current?.warn && !locating ? "text-rust" : hasPin ? "text-green" : "text-ink/70"}`}>
        {statusText}
      </p>

      {/* below the map, so appearing doesn't push the map away from the finger */}
      {hasPin && (
        <button type="button" onClick={() => place(null, "המיקום הוסר.")} className="btn-outline text-rust">
          הסרת המיקום
        </button>
      )}

      {farFromCity && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>
            {pinCity
              ? `נראה שהסיכה באזור ${CITY_LABELS[pinCity]}, אבל נבחרה העיר ${CITY_LABELS[city] ?? city}.`
              : `הסיכה רחוקה מ${CITY_LABELS[city] ?? city}. כדאי לבדוק שהיא במקום הנכון.`}
          </span>
          {pinCity && (
            <button type="button" onClick={() => onCityChange(pinCity)} className="chip">
              לשנות את העיר ל{CITY_LABELS[pinCity]}
            </button>
          )}
        </div>
      )}

      <span className="text-[13px] font-normal text-ink/70">{privacy}</span>
    </div>
  );
}
