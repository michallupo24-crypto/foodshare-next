export type LatLon = { lat: number; lon: number };

export const CITY_COORDS: Record<string, [number, number]> = {
  "Tel Aviv": [32.0853, 34.7818],
  Jerusalem: [31.7683, 35.2137],
  Haifa: [32.794, 34.9896],
  Beersheba: [31.253, 34.7915],
};

export function cityCenter(city: string | null | undefined): LatLon | null {
  const c = city ? CITY_COORDS[city] : undefined;
  return c ? { lat: c[0], lon: c[1] } : null;
}

export function distanceKm(a: LatLon, b: LatLon) {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// the city whose center is closest, or null when nothing is within maxKm -
// used to catch a pin that doesn't match the chosen city
export function nearestCity(p: LatLon, maxKm = 25): string | null {
  let best: string | null = null;
  let bestKm = maxKm;
  for (const city of Object.keys(CITY_COORDS)) {
    const km = distanceKm(p, cityCenter(city)!);
    if (km < bestKm) {
      best = city;
      bestKm = km;
    }
  }
  return best;
}

// "כ-400 מ'" / "כ-2.3 ק"מ" / "כ-54 ק"מ". Item points are snapped to a ~300 m
// grid (supabase/013), so nothing finer than 100 m is ever claimed.
export function formatDistance(km: number): string {
  if (km < 0.3) return "ממש קרוב";
  if (km < 1) return `כ-${Math.round(km * 10) * 100} מ'`;
  if (km < 10) return `כ-${Math.round(km * 10) / 10} ק"מ`;
  return `כ-${Math.round(km)} ק"מ`;
}

export type ItemPlace = { pickup_city: string; approx_lat: number | null; approx_lon: number | null };

// where to show an item; exact=false means only its city is known
export function itemPoint(item: ItemPlace): (LatLon & { exact: boolean }) | null {
  if (item.approx_lat !== null && item.approx_lon !== null) {
    return { lat: item.approx_lat, lon: item.approx_lon, exact: true };
  }
  const c = cityCenter(item.pickup_city);
  return c && { ...c, exact: false };
}

export function navigationLinks({ lat, lon }: LatLon) {
  return {
    waze: `https://waze.com/ul?ll=${lat},${lon}&navigate=yes`,
    google: `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`,
  };
}
