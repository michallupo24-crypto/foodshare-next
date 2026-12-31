"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { AddressCard } from "./MessageBubble";
import { mapLink } from "./messages";

type Details = { pickup_location: string | null; lat: number | null; lon: number | null };

type Props = {
  itemId: number;
  cityLabel: string;
  disabled: boolean;
  onSend: (body: string) => void;
  onClose: () => void;
};

/** Shows the item's owner exactly what is about to be sent. */
export default function ShareAddress({ itemId, cityLabel, disabled, onSend, onClose }: Props) {
  // null = still loading
  const [result, setResult] = useState<{ body: string; failed: boolean } | null>(null);

  useEffect(() => {
    let current = true;
    supabase
      .rpc("my_item_details", { target_item: itemId })
      .maybeSingle()
      .then(({ data, error }) => {
        if (!current) return;
        const d = data as Details | null;
        const lines = [d?.pickup_location?.trim()];
        if (d && d.lat !== null && d.lon !== null) lines.push(mapLink(d.lat, d.lon));
        setResult({ body: lines.filter(Boolean).join("\n"), failed: Boolean(error) });
      });
    return () => {
      current = false;
    };
  }, [itemId]);

  return (
    <section aria-label="שליחת כתובת לאיסוף" className="shrink-0 max-h-[60%] overflow-y-auto border-t-[1.3px] border-ink bg-paper px-3 py-3 flex flex-col gap-2.5">
      {!result ? (
        <p className="m-0 text-sm">טוען את הכתובת...</p>
      ) : result.failed ? (
        <p role="alert" className="m-0 text-sm font-bold text-rust">לא הצלחנו לטעון את הכתובת. סגרו ונסו שוב.</p>
      ) : !result.body ? (
        <p className="m-0 text-sm">
          לא הוגדר מיקום איסוף למוצר הזה. <Link href={`/edit-item/${itemId}`} className="font-bold">הוספת כתובת</Link>
        </p>
      ) : (
        <>
          <p className="m-0 text-sm font-bold">זה מה שיישלח לצד השני:</p>
          <div className="self-start max-w-full border-2 border-rust rounded-[14px] px-3 py-2 text-[15px]">
            <AddressCard body={result.body} cityLabel={cityLabel} />
          </div>
        </>
      )}
      <div className="flex gap-2">
        {result?.body && (
          <button type="button" disabled={disabled} onClick={() => onSend(result.body)} className="btn-primary min-h-10 py-0">
            שליחת הכתובת
          </button>
        )}
        <button type="button" onClick={onClose} className="btn-outline min-h-10 py-0">ביטול</button>
      </div>
    </section>
  );
}
