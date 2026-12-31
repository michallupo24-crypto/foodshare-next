"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/AuthContext";
import CategoryPicker from "@/components/CategoryPicker";
import LocationPicker from "@/components/LocationPicker";
import PhotoField, { type Photo } from "@/components/PhotoField";
import { CITIES, CITY_LABELS, CATEGORIES } from "@/lib/constants";
import { isoDate } from "@/lib/dates";
import type { LatLon } from "@/lib/geo";
import { uploadItemPhoto } from "@/lib/photos";

function maxExpiry() {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 5);
  return isoDate(d);
}

export default function AddItemPage() {
  const { userId, profile, loading, profileError } = useAuth();
  const router = useRouter();
  const [formKey, setFormKey] = useState(0);
  const [published, setPublished] = useState(false);

  useEffect(() => {
    if (!loading && !userId) router.push("/login?returnUrl=/add-item");
  }, [loading, userId, router]);

  if (!userId || loading) return <p className="page">טוען...</p>;

  if (!profile && !profileError) {
    return (
      <div className="page page-narrow flex flex-col items-start gap-4">
        <h1 className="display">הוספת מוצר לשיתוף</h1>
        <p className="font-bold m-0">כדי לפרסם מוצר צריך קודם להשלים את פרטי ההרשמה.</p>
        <Link href="/register" className="btn-outline no-underline">להשלמת ההרשמה</Link>
      </div>
    );
  }

  return (
    <div className="page split">
      <div className="flex flex-col gap-3.5 pt-2">
        <div className="eyebrow">שתף מוצר</div>
        <h1 className="display">הוספת מוצר לשיתוף</h1>
        <p className="lede m-0">הכתובת המדויקת לא מוצגת בלוח או במפה. רק אתם משתפים אותה, בצ&apos;אט עם מי שבא לאסוף.</p>
      </div>

      {published ? (
        <div className="card form-card">
          <i className="pin" />
          <h2 ref={(el) => el?.focus()} tabIndex={-1} className="display-sm text-green outline-none">
            המוצר פורסם!
          </h2>
          <p className="lede m-0">הוא כבר מופיע בלוח. כשמישהו ירצה לאסוף, תקבלו הודעה בצ&apos;אט.</p>
          <Link href="/board" className="btn-primary no-underline hover:text-paper">
            <span>צפייה בלוח</span>
            <span>←</span>
          </Link>
          <div className="flex flex-wrap gap-2">
            <Link href="/map" className="btn-outline no-underline">צפייה במפה</Link>
            <button
              type="button"
              className="btn-outline"
              onClick={() => {
                setFormKey(formKey + 1);
                setPublished(false);
              }}
            >
              הוספת מוצר נוסף
            </button>
          </div>
        </div>
      ) : (
        <AddItemForm key={formKey} userId={userId} onPublished={() => setPublished(true)} />
      )}
    </div>
  );
}

function AddItemForm({ userId, onPublished }: { userId: string; onPublished: () => void }) {
  const { profile } = useAuth();
  const [itemName, setItemName] = useState("");
  const [expiry, setExpiry] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [chosenCity, setCity] = useState<string | null>(null);
  const [address, setAddress] = useState("");
  const [pin, setPin] = useState<LatLon | null>(null);
  const [photo, setPhoto] = useState<Photo>({ file: null, url: null });
  // kept so that retrying after a failed insert doesn't upload the photo twice
  const uploaded = useRef<{ file: File; url: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // the user's own city until they choose another one
  const city = chosenCity ?? CITIES.find((c) => c === profile?.city) ?? CITIES[0];
  const saved =
    profile && profile.lat !== null && profile.lon !== null ? { lat: profile.lat, lon: profile.lon } : null;
  const usingSaved = saved && pin && saved.lat === pin.lat && saved.lon === pin.lon;

  // returns an error message, or null when the item was published
  async function publish(): Promise<string | null> {
    let photoUrl: string | null = null;
    if (photo.file) {
      if (uploaded.current?.file !== photo.file) {
        const url = await uploadItemPhoto(userId, photo.file);
        if (!url) return "המוצר לא פורסם - העלאת התמונה נכשלה. נסו שוב, או פרסמו בלי תמונה.";
        uploaded.current = { file: photo.file, url };
      }
      photoUrl = uploaded.current.url;
    }

    const { error } = await supabase.from("food_items").insert({
      user_id: userId,
      item_name: itemName.trim(),
      expiry_date: expiry,
      quantity: Number(quantity),
      category,
      pickup_city: city,
      pickup_location: address.trim(),
      lat: pin?.lat ?? null,
      lon: pin?.lon ?? null,
      photo_url: photoUrl,
    });
    if (!error) return null;
    if (error.code === "42501") return "אין לחשבון הזה הרשאה לפרסם. ייתכן שההרשמה לא הושלמה או שהחשבון נחסם.";
    return "פרסום המוצר נכשל. בדקו את החיבור לאינטרנט ונסו שוב.";
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const count = Number(quantity);
    if (!itemName.trim()) return setError("יש למלא את שם המוצר.");
    if (expiry < isoDate()) return setError("תאריך התפוגה כבר עבר.");
    if (!Number.isInteger(count) || count < 1) return setError("הכמות צריכה להיות מספר שלם, 1 לפחות.");
    if (!address.trim() && !pin) return setError("יש למלא כתובת או לנעוץ סיכה על המפה.");

    setError("");
    setBusy(true);
    const problem = await publish().catch(() => "משהו השתבש בדרך. בדקו את החיבור לאינטרנט ונסו שוב.");
    setBusy(false);
    if (problem) setError(problem);
    else onPublished();
  }

  return (
    <form onSubmit={handleSubmit} className="card form-card min-w-0">
      <i className="pin" />
      <label className="field">
        שם המוצר
        <input required maxLength={100} placeholder="למשל: לחם מחמצת" value={itemName} onChange={(e) => setItemName(e.target.value)} className="input" />
      </label>
      <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-3">
        <label className="field">
          תאריך תפוגה
          <input required type="date" min={isoDate()} max={maxExpiry()} value={expiry} onChange={(e) => setExpiry(e.target.value)} className="input" />
        </label>
        <label className="field">
          כמות
          <input required type="number" inputMode="numeric" min={1} max={9999} step={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} className="input" />
        </label>
      </div>
      <CategoryPicker value={category} onChange={setCategory} />
      <PhotoField value={photo} onChange={setPhoto} />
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
        <input maxLength={200} placeholder="רחוב, מספר, שכונה" value={address} onChange={(e) => setAddress(e.target.value)} className="input" />
      </label>
      {saved && !usingSaved && (
        <button type="button" onClick={() => setPin(saved)} className="btn-outline">
          להשתמש במיקום השמור שלי
        </button>
      )}
      <LocationPicker
        value={pin}
        onChange={setPin}
        city={city}
        onCityChange={setCity}
        purpose="מספיקה כתובת או סיכה, אבל כדאי להוסיף סיכה: היא עוזרת לשכנים קרובים למצוא את המוצר. בלעדיה הוא יופיע במפה רק ברמת העיר."
      />

      {error && <p role="alert" className="font-bold m-0 text-rust">{error}</p>}
      <button disabled={busy} type="submit" className="btn-primary mt-2">
        <span>{busy ? "מפרסם..." : "פרסם מוצר"}</span>
        <span>←</span>
      </button>
    </form>
  );
}
