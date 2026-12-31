"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/AuthContext";
import { CITIES, CITY_LABELS } from "@/lib/constants";
import { isoDate } from "@/lib/dates";
import type { LatLon } from "@/lib/geo";
import { uploadItemPhoto } from "@/lib/photos";
import CategoryPicker from "@/components/CategoryPicker";
import LocationPicker from "@/components/LocationPicker";
import PhotoField, { type Photo } from "@/components/PhotoField";

type Item = {
  item_name: string;
  expiry_date: string;
  quantity: number;
  category: string;
  pickup_city: string;
  user_id: string;
  photo_url: string | null;
  photo_disabled: boolean;
  // from my_item_details(), readable only by the owner or an admin
  pickup_location: string;
  lat: number | null;
  lon: number | null;
};

const LOAD_PROBLEMS = {
  missing: "המוצר לא נמצא. ייתכן שהוא כבר נמחק.",
  forbidden: "אפשר לערוך רק מוצרים שפרסמתם בעצמכם.",
  failed: "טעינת המוצר נכשלה. בדקו את החיבור לאינטרנט ורעננו את העמוד.",
};
type LoadProblem = keyof typeof LOAD_PROBLEMS;

async function loadItem(id: string): Promise<Item | LoadProblem> {
  if (!/^\d+$/.test(id)) return "missing";
  const [item, details] = await Promise.all([
    supabase
      .from("food_items")
      .select("item_name,expiry_date,quantity,category,pickup_city,user_id,photo_url,photo_disabled")
      .eq("id", id)
      .maybeSingle(),
    supabase.rpc("my_item_details", { target_item: Number(id) }).maybeSingle(),
  ]);
  if (item.error || details.error) return "failed";
  if (!item.data) return "missing";
  if (!details.data) return "forbidden";
  return { ...item.data, ...(details.data as Pick<Item, "pickup_location" | "lat" | "lon">) };
}

export default function EditItemPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { userId, loading } = useAuth();
  const [result, setResult] = useState<Item | LoadProblem | null>(null);

  useEffect(() => {
    if (!loading && !userId) router.push(`/login?returnUrl=/edit-item/${id}`);
  }, [loading, userId, router, id]);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    loadItem(id)
      .catch((): LoadProblem => "failed")
      .then((loaded) => {
        if (!cancelled) setResult(loaded);
      });
    return () => {
      cancelled = true;
    };
  }, [id, userId]);

  if (!userId || !result) return <p className="page">טוען...</p>;

  if (typeof result === "string") {
    return (
      <div className="page page-narrow flex flex-col items-start gap-4">
        <h1 className="display">עריכת מוצר</h1>
        <p role="alert" className="font-bold m-0">{LOAD_PROBLEMS[result]}</p>
        <Link href="/board" className="btn-outline no-underline">חזרה ללוח</Link>
      </div>
    );
  }

  return <EditItemForm key={id} id={id} item={result} userId={userId} />;
}

function EditItemForm({ id, item, userId }: { id: string; item: Item; userId: string }) {
  const router = useRouter();
  const [itemName, setItemName] = useState(item.item_name);
  const [expiry, setExpiry] = useState(item.expiry_date);
  const [quantity, setQuantity] = useState(String(item.quantity));
  const [category, setCategory] = useState(item.category);
  const [city, setCity] = useState(item.pickup_city);
  const [address, setAddress] = useState(item.pickup_location);
  const [pin, setPin] = useState<LatLon | null>(
    item.lat !== null && item.lon !== null ? { lat: item.lat, lon: item.lon } : null
  );
  const [photo, setPhoto] = useState<Photo>({ file: null, url: item.photo_url });
  // kept so that retrying after a failed update doesn't upload the photo twice
  const uploaded = useRef<{ file: File; url: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);

  // an item that has already expired can still be edited without changing its date
  const today = isoDate();
  const minExpiry = item.expiry_date < today ? item.expiry_date : today;

  // save and remove return an error message, or null on success. An update or
  // delete that RLS blocks is not an error, it just matches no rows.
  async function save(): Promise<string | null> {
    let photoUrl = photo.url;
    if (photo.file) {
      if (uploaded.current?.file !== photo.file) {
        const url = await uploadItemPhoto(userId, photo.file);
        if (!url) return "השינויים לא נשמרו - העלאת התמונה נכשלה. נסו שוב או בחרו תמונה אחרת.";
        uploaded.current = { file: photo.file, url };
      }
      photoUrl = uploaded.current.url;
    }

    const { data, error } = await supabase
      .from("food_items")
      .update({
        item_name: itemName.trim(),
        expiry_date: expiry,
        quantity: Number(quantity),
        category,
        pickup_city: city,
        pickup_location: address.trim(),
        lat: pin?.lat ?? null,
        lon: pin?.lon ?? null,
        ...(item.photo_disabled ? {} : { photo_url: photoUrl }),
      })
      .eq("id", id)
      .select("id");
    if (error) return "עדכון המוצר נכשל. בדקו את החיבור לאינטרנט ונסו שוב.";
    if (!data.length) return "המוצר לא עודכן. ייתכן שהוא נמחק או שאין לכם הרשאה לערוך אותו.";
    return null;
  }

  async function remove(): Promise<string | null> {
    const { data, error } = await supabase.from("food_items").delete().eq("id", id).select("id");
    if (error) return "מחיקת המוצר נכשלה. בדקו את החיבור לאינטרנט ונסו שוב.";
    if (!data.length) return "המוצר לא נמחק. ייתכן שהוא כבר נמחק או שאין לכם הרשאה למחוק אותו.";
    return null;
  }

  async function run(kind: "save" | "delete") {
    setError("");
    setBusy(kind);
    const problem = await (kind === "save" ? save() : remove()).catch(
      () => "משהו השתבש בדרך. בדקו את החיבור לאינטרנט ונסו שוב."
    );
    if (problem) {
      setError(problem);
      setBusy(null);
      return;
    }
    router.push("/board"); // stays busy until the board opens
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const count = Number(quantity);
    if (!itemName.trim()) return setError("יש למלא את שם המוצר.");
    if (!Number.isInteger(count) || count < 1) return setError("הכמות צריכה להיות מספר שלם, 1 לפחות.");
    if (!address.trim() && !pin) return setError("יש למלא כתובת או לנעוץ סיכה על המפה.");
    run("save");
  }

  function handleDelete() {
    if (busy) return;
    if (window.confirm(`למחוק את "${item.item_name}"? אי אפשר לבטל את המחיקה.`)) run("delete");
  }

  return (
    <div className="page split">
      <div className="flex flex-col gap-3.5 pt-2">
        <div className="eyebrow">
          {item.item_name} · {CITY_LABELS[city] ?? city}
        </div>
        <h1 className="display">עריכת מוצר</h1>
        <p className="lede m-0">הכתובת המדויקת לא מוצגת בלוח או במפה. רק אתם משתפים אותה, בצ&apos;אט עם מי שבא לאסוף.</p>
        {item.user_id !== userId && <p className="text-sm font-bold text-ink/50 m-0">(עריכה כמנהל/ת)</p>}
      </div>

      <form onSubmit={handleSubmit} className="card form-card min-w-0">
        <i className="pin" />
        <label className="field">
          שם המוצר
          <input required maxLength={100} value={itemName} onChange={(e) => setItemName(e.target.value)} className="input" />
        </label>
        <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-3">
          <label className="field">
            תאריך תפוגה
            <input required type="date" min={minExpiry} value={expiry} onChange={(e) => setExpiry(e.target.value)} className="input" />
          </label>
          <label className="field">
            כמות
            <input required type="number" inputMode="numeric" min={1} max={9999} step={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} className="input" />
          </label>
        </div>
        <CategoryPicker value={category} onChange={setCategory} />
        {item.photo_disabled ? (
          <div className="field">
            תמונה
            <p className="m-0 text-sm font-normal text-ink/70">
              התמונה דווחה ומוסתרת עד שמנהל/ת יבדקו אותה, ולכן אי אפשר להחליף אותה כרגע.
            </p>
          </div>
        ) : (
          <PhotoField value={photo} onChange={setPhoto} />
        )}
        <label className="field">
          עיר
          <select value={city} onChange={(e) => setCity(e.target.value)} className="input">
            {CITIES.map((c) => (
              <option key={c} value={c}>{CITY_LABELS[c]}</option>
            ))}
          </select>
        </label>
        <label className="field">
          כתובת לאיסוף
          <input maxLength={200} value={address} onChange={(e) => setAddress(e.target.value)} className="input" placeholder="רחוב, מספר, שכונה" />
        </label>
        <LocationPicker
          value={pin}
          onChange={setPin}
          city={city}
          onCityChange={setCity}
          purpose="סיכה עוזרת לשכנים קרובים למצוא את המוצר. בלעדיה הוא מופיע במפה רק ברמת העיר."
        />

        {error && <p role="alert" className="font-bold m-0 text-rust">{error}</p>}
        <button disabled={busy !== null} type="submit" className="btn-primary mt-2">
          <span>{busy === "save" ? "שומר..." : "שמירת שינויים"}</span>
          <span>←</span>
        </button>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href="/board" className="text-sm text-ink/60 no-underline">ביטול וחזרה ללוח</Link>
          <button type="button" disabled={busy !== null} onClick={handleDelete} className="btn-outline text-rust disabled:opacity-60">
            {busy === "delete" ? "מוחק..." : "מחיקת המוצר"}
          </button>
        </div>
      </form>
    </div>
  );
}
