"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { daysUntil, isoDate } from "@/lib/dates";

type Slot = { id: number; slot_date: string; start_time: string; end_time: string };
type Range = { date: string; start: string; end: string }; // times as "HH:MM"
type MySlot = Range & { id: number };

const MAX_DAYS = 14;
// "06:00" ... "23:30"
const TIMES = Array.from({ length: 36 }, (_, i) => `${String(6 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);

function currentTime() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

function dayLabel(iso: string) {
  return new Date(iso + "T00:00:00")
    .toLocaleDateString("he-IL", { weekday: "short", day: "numeric", month: "numeric" })
    .replace(",", "");
}

function startTimes(date: string) {
  const all = TIMES.slice(0, -1);
  return daysUntil(date) === 0 ? all.filter((t) => t > currentTime()) : all;
}

// today up to the expiry date, without today when it's already too late
function availableDays(expiryDate: string) {
  return Array.from({ length: Math.min(MAX_DAYS, daysUntil(expiryDate) + 1) }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() + i);
    return isoDate(d);
  }).filter((date) => startTimes(date).length > 0);
}

// drops what's already over, and the part of a running slot that has passed
function upcoming(slots: Slot[]): MySlot[] {
  const now = currentTime();
  return slots.flatMap((s) => {
    const days = daysUntil(s.slot_date);
    const start = s.start_time.slice(0, 5);
    const end = s.end_time.slice(0, 5);
    if (days < 0 || (days === 0 && end <= now)) return [];
    return [{ id: s.id, date: s.slot_date, start: days === 0 && start < now ? now : start, end }];
  });
}

function overlapsOf(mine: Range[], theirs: Range[]): Range[] {
  return mine.flatMap((a) =>
    theirs.flatMap((b) => {
      const start = a.start > b.start ? a.start : b.start;
      const end = a.end < b.end ? a.end : b.end;
      return a.date === b.date && start < end ? [{ date: a.date, start, end }] : [];
    })
  );
}

const proposal = (r: Range) => `קבענו? ${dayLabel(r.date)} בין ${r.start} ל-${r.end}`;

type Props = {
  itemId: number;
  expiryDate: string;
  me: string;
  otherId: string;
  refreshKey: string; // a change means the other side's times may have changed
  onPropose: (message: string) => void;
};

/** Mount with key={itemId}. */
export default function PickupCoordination({ itemId, expiryDate, me, otherId, refreshKey, onPropose }: Props) {
  const [slots, setSlots] = useState<{ mine: Slot[]; theirs: Slot[] } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [proposed, setProposed] = useState<string[]>([]);
  const [day, setDay] = useState("");
  const [from, setFrom] = useState("17:00");
  const [to, setTo] = useState("19:00");

  const fetchSlots = useCallback(async () => {
    const [mine, theirs] = await Promise.all([
      supabase.rpc("get_pickup_slots", { target_item: itemId, target_user: me }),
      supabase.rpc("get_pickup_slots", { target_item: itemId, target_user: otherId }),
    ]);
    if (mine.error || theirs.error) return null;
    return { mine: mine.data as Slot[], theirs: theirs.data as Slot[] };
  }, [itemId, me, otherId]);

  useEffect(() => {
    let current = true;
    fetchSlots().then((result) => {
      if (!current) return;
      if (result) setSlots(result);
      setLoadFailed(!result);
    });
    return () => {
      current = false;
    };
  }, [fetchSlots, refreshKey]);

  async function refresh() {
    const result = await fetchSlots();
    if (result) setSlots(result);
    setLoadFailed(!result);
  }

  const days = availableDays(expiryDate);
  const mine = upcoming(slots?.mine ?? []);
  const theirs = upcoming(slots?.theirs ?? []);
  const overlaps = overlapsOf(mine, theirs);

  // the chosen values, corrected when they're no longer possible (e.g. the hour has passed)
  const date = days.includes(day) ? day : (days[0] ?? "");
  const starts = date ? startTimes(date) : [];
  const start = starts.includes(from) ? from : (starts[0] ?? "");
  const ends = TIMES.filter((t) => t > start);
  const end = ends.includes(to) ? to : (ends[Math.min(3, ends.length - 1)] ?? "");

  async function addSlot() {
    if (mine.some((s) => s.date === date && s.start < end && start < s.end)) {
      setError("הטווח חופף לטווח שכבר סימנתם ביום הזה.");
      return;
    }
    setBusy(true);
    setError("");
    const { error: addError } = await supabase.rpc("add_pickup_slot", {
      target_item: itemId,
      target_date: date,
      start_t: start,
      end_t: end,
    });
    // P0001 = a message written for the user in the database function
    if (addError) setError(addError.code === "P0001" ? addError.message : "הוספת הטווח נכשלה. נסו שוב.");
    else await refresh();
    setBusy(false);
  }

  async function removeSlot(id: number) {
    setBusy(true);
    setError("");
    const { error: removeError } = await supabase.rpc("remove_pickup_slot", { target_id: id });
    if (removeError) setError("הסרת הטווח נכשלה. נסו שוב.");
    else await refresh();
    setBusy(false);
  }

  function proposeButton(range: Range, label: string, className: string) {
    const text = proposal(range);
    const sent = proposed.includes(text);
    return (
      <button
        key={text}
        type="button"
        disabled={sent}
        title="שליחת הצעה בצ'אט"
        onClick={() => {
          setProposed((prev) => [...prev, text]);
          onPropose(text);
        }}
        className={`min-h-10 px-3 py-1.5 rounded flex flex-wrap items-center justify-between gap-x-3 text-sm font-bold text-right cursor-pointer disabled:cursor-default disabled:opacity-70 ${className}`}
      >
        <span>
          {dayLabel(range.date)} <bdi dir="ltr">{range.start}–{range.end}</bdi>
        </span>
        <span>{sent ? "ההצעה נשלחה ✓" : label}</span>
      </button>
    );
  }

  return (
    <section aria-label="תיאום שעת איסוף" className="card p-4 flex flex-col gap-3">
      <h2 className="display-sm text-[30px]">תיאום שעת איסוף</h2>

      {loadFailed && (
        <p role="alert" className="m-0 text-sm font-bold text-rust">
          לא הצלחנו לטעון את הזמנים.{" "}
          <button type="button" onClick={refresh} className="min-h-10 underline cursor-pointer">נסו שוב</button>
        </p>
      )}
      {!slots && !loadFailed && <p role="status" className="m-0 text-sm text-ink/60">טוען זמנים...</p>}

      {slots && (
        <>
          {overlaps.length > 0 && (
            <div className="flex flex-col gap-1.5">
              <h3 className="m-0 text-sm font-bold text-green">מתאים לשניכם</h3>
              {overlaps.map((r) => proposeButton(r, "לקבוע ←", "bg-green text-paper"))}
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <h3 className="m-0 text-sm font-bold">הזמנים של הצד השני</h3>
            {theirs.length === 0 ? (
              <p className="m-0 text-sm text-ink/60">עוד לא סומנו זמנים.</p>
            ) : (
              theirs.map((r) => proposeButton(r, "מתאים לי ←", "border border-dashed border-rust text-rust bg-field"))
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <h3 className="m-0 text-sm font-bold">הזמנים שלי</h3>
            {mine.length === 0 ? (
              <p className="m-0 text-sm text-ink/60">סמנו מתי נוח לכם, והצד השני יראה.</p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {mine.map((s) => (
                  <span key={s.id} className="inline-flex items-center rounded bg-[var(--green-chip)] text-green text-sm font-bold ps-3">
                    {dayLabel(s.date)}&nbsp;<bdi dir="ltr">{s.start}–{s.end}</bdi>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => removeSlot(s.id)}
                      aria-label={`הסרת ${dayLabel(s.date)} ${s.start}–${s.end}`}
                      className="w-10 h-10 cursor-pointer disabled:opacity-50"
                    >
                      ✕
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {slots && date && (
        <div className="flex flex-col gap-2 pt-3 dashed-top">
          <div role="group" aria-label="יום" className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:thin]">
            {days.map((d) => (
              <button key={d} type="button" className="chip min-h-10" aria-pressed={d === date} onClick={() => setDay(d)}>
                {daysUntil(d) === 0 ? "היום" : daysUntil(d) === 1 ? "מחר" : dayLabel(d)}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 text-sm">
            <TimeSelect label="משעה" value={start} options={starts} onChange={setFrom} />
            <span>עד</span>
            <TimeSelect label="עד שעה" value={end} options={ends} onChange={setTo} />
            <button type="button" disabled={busy} onClick={addSlot} className="btn-primary min-h-10 py-0 px-3.5">
              הוספה
            </button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="m-0 text-sm font-bold text-rust">{error}</p>}
    </section>
  );
}

type TimeSelectProps = { label: string; value: string; options: string[]; onChange: (value: string) => void };

function TimeSelect({ label, value, options, onChange }: TimeSelectProps) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="input flex-1 min-w-0 min-h-10 px-2 py-0"
    >
      {options.map((t) => (
        <option key={t}>{t}</option>
      ))}
    </select>
  );
}
