"use client";

import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";

const RATINGS = [
  ["5", "מצוין"],
  ["4", "טוב"],
  ["3", "סביר"],
  ["2", "לא טוב"],
  ["1", "גרוע"],
];

/** Mount with key={itemId}. */
export default function ReviewPanel({ me, otherId, itemId }: { me: string; otherId: string; itemId: number }) {
  const [status, setStatus] = useState<"checking" | "open" | "saving" | "done" | "checkFailed">("checking");
  const [attempt, setAttempt] = useState(0);
  const [justSent, setJustSent] = useState(false);
  const [rating, setRating] = useState("5");
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    supabase.rpc("has_reviewed", { target_reviewee: otherId, target_item: itemId }).then(({ data, error: checkError }) => {
      if (current) setStatus(checkError ? "checkFailed" : data ? "done" : "open");
    });
    return () => {
      current = false;
    };
  }, [otherId, itemId, attempt]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (status !== "open") return;
    setStatus("saving");
    setError("");
    const { error: insertError } = await supabase.from("reviews").insert({
      reviewer_id: me,
      reviewee_id: otherId,
      item_id: itemId,
      rating: Number(rating),
      comment: comment.trim(),
    });
    // 23505: already reviewed, e.g. from another tab
    if (insertError && insertError.code !== "23505") {
      setError("לא הצלחנו לשמור את הביקורת. נסו שוב.");
      setStatus("open");
      return;
    }
    setJustSent(!insertError);
    setStatus("done");
  }

  if (status === "checking") return <p className="m-0 text-sm text-ink/60">טוען...</p>;
  if (status === "checkFailed") {
    return (
      <button type="button" onClick={() => setAttempt((n) => n + 1)} className="btn-outline min-h-10">
        טעינת הביקורת נכשלה · נסו שוב
      </button>
    );
  }
  if (status === "done") {
    return (
      <p role="status" className="m-0 font-bold text-green">
        {justSent ? "תודה! הביקורת נשלחה." : "כבר השארתם ביקורת על המפגש הזה. תודה!"}
      </p>
    );
  }

  return (
    <details className="card">
      <summary className="px-4 py-3 min-h-11 font-bold text-[15px] cursor-pointer">האיסוף הושלם? השאירו ביקורת</summary>
      <form onSubmit={submit} className="px-4 pb-4 flex flex-col gap-3">
        <p className="m-0 text-sm text-ink/70">הביקורת אנונימית: השם שלכם לא יוצג.</p>
        <div className="flex gap-1.5 flex-wrap" role="group" aria-label="דירוג">
          {RATINGS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className="chip min-h-10"
              aria-pressed={rating === value}
              onClick={() => setRating(value)}
            >
              {value} - {label}
            </button>
          ))}
        </div>
        <textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          aria-label="הערה"
          placeholder="הערה (לא חובה)..."
          rows={3}
          maxLength={1000}
          dir="auto"
          className="input resize-y"
        />
        {error && <p role="alert" className="m-0 text-sm font-bold text-rust">{error}</p>}
        <button type="submit" disabled={status === "saving"} className="btn-primary">
          <span>{status === "saving" ? "שולח..." : "שליחת ביקורת אנונימית"}</span>
          <span>←</span>
        </button>
      </form>
    </details>
  );
}
