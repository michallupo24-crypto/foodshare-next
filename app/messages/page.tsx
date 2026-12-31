"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/AuthContext";
import { formatDay, formatTime, localDay } from "@/components/chat/messages";
import { useDebounced, useMessageEvents } from "@/components/chat/useMessageEvents";
import { daysUntil } from "@/lib/dates";

type Conversation = {
  other_user_id: string;
  other_username: string;
  last_message: string;
  last_message_at: string;
  unread_count: number;
  last_message_type: string;
  last_sender_id: string;
  last_read_at: string | null;
  item_id: number | null;
  item_name: string | null;
};

// "19:12" for today, "אתמול" for yesterday, short weekday within the week, else a date
function formatWhen(iso: string) {
  const day = localDay(iso);
  const daysAgo = -daysUntil(day);
  if (daysAgo <= 0) return formatTime(iso);
  if (daysAgo === 1) return formatDay(day);
  const date = new Date(iso);
  if (daysAgo < 7) return date.toLocaleDateString("he-IL", { weekday: "short" });
  return date.toLocaleDateString("he-IL", {
    day: "numeric",
    month: "numeric",
    ...(date.getFullYear() !== new Date().getFullYear() && { year: "2-digit" }),
  });
}

export default function MessagesPage() {
  const { userId, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !userId) router.replace("/login?returnUrl=" + encodeURIComponent("/messages"));
  }, [loading, userId, router]);

  return (
    <div className="page page-narrow flex flex-col gap-5">
      <div className="flex flex-col gap-2.5">
        <div className="eyebrow">תיבת דואר</div>
        <h1 className="display">הודעות</h1>
      </div>
      {userId ? <ConversationList key={userId} userId={userId} /> : <p className="m-0">טוען...</p>}
    </div>
  );
}

function ConversationList({ userId }: { userId: string }) {
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [failed, setFailed] = useState(false);
  const lastRequest = useRef(0);

  async function load() {
    const request = ++lastRequest.current;
    const { data, error } = await supabase.rpc("list_conversations");
    if (request !== lastRequest.current) return; // a newer request is on its way
    setFailed(Boolean(error));
    if (!error) setConversations(data as Conversation[]);
  }

  const loadSoon = useDebounced(load, 300);
  useMessageEvents(userId, "all", loadSoon, loadSoon);

  // a failed background refresh keeps showing the list that's already there
  if (!conversations) {
    return failed ? (
      <div role="alert" className="flex flex-col gap-3">
        <p className="m-0 font-bold text-rust">לא הצלחנו לטעון את ההודעות.</p>
        <button type="button" onClick={load} className="btn-outline min-h-10">נסו שוב</button>
      </div>
    ) : (
      <p role="status" className="m-0 text-ink/60">טוען הודעות...</p>
    );
  }

  if (conversations.length === 0) {
    return (
      <div className="card p-6 flex flex-col gap-2">
        <p className="font-bold text-lg m-0">אין עדיין שיחות.</p>
        <p className="m-0 text-ink/70">מצאתם משהו שמתאים לכם? כתבו למי שפרסם אותו.</p>
        <Link href="/board" className="inline-flex items-center min-h-10 font-bold">ללוח המזון ←</Link>
      </div>
    );
  }

  return (
    <ul className="card overflow-hidden list-none m-0 p-0">
      {conversations.map((c) => {
        const unread = c.unread_count > 0;
        return (
          <li key={c.other_user_id} className="dashed-bottom last:border-b-0">
            <Link
              href={`/chat?with=${c.other_user_id}${c.item_id !== null ? `&item=${c.item_id}` : ""}`}
              className={`flex items-center gap-3 px-4 sm:px-5 py-3.5 text-ink no-underline hover:bg-sand hover:text-ink ${unread ? "bg-[var(--green-chip)]" : ""}`}
            >
              <div className="flex-1 min-w-0 flex flex-col gap-1">
                <span className="font-display font-bold text-[32px] leading-none truncate">{c.other_username}</span>
                {c.item_name && <span className="text-[13px] font-bold text-green truncate">{c.item_name}</span>}
                <span className={`text-sm truncate ${unread ? "font-bold" : "text-ink/65"}`}>
                  {c.last_sender_id === userId && (
                    <span role="img" aria-label={c.last_read_at ? "שלחת, נקרא:" : "שלחת:"}>
                      {c.last_read_at ? "✓✓ " : "✓ "}
                    </span>
                  )}
                  {c.last_message_type === "address" ? "📍 כתובת לאיסוף" : <bdi>{c.last_message}</bdi>}
                </span>
              </div>
              <div className="shrink-0 flex flex-col items-end gap-1.5">
                <span className={`text-[13px] whitespace-nowrap ${unread ? "font-bold text-rust" : "text-ink/60"}`}>
                  {formatWhen(c.last_message_at)}
                </span>
                {unread && (
                  <span aria-label={`${c.unread_count} הודעות שלא נקראו`} className="bg-rust text-paper rounded px-2 py-0.5 text-xs font-bold">
                    {c.unread_count > 99 ? "99+" : c.unread_count}
                  </span>
                )}
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
