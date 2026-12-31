"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import PickupCoordination from "@/components/PickupCoordination";
import { useAuth } from "@/lib/AuthContext";
import { CITY_LABELS } from "@/lib/constants";
import { daysUntil } from "@/lib/dates";
import { supabase } from "@/lib/supabase";
import ChatHeader from "./ChatHeader";
import Composer from "./Composer";
import MessageList from "./MessageList";
import ReviewPanel from "./ReviewPanel";
import ShareAddress from "./ShareAddress";
import { useItems } from "./useItems";
import { useThread } from "./useThread";

const STARTERS = ["היי, זה עדיין זמין?", "מתי נוח לאסוף?", "אפשר לקבל כתובת לאיסוף?"];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Checks the URL and the session, then opens the conversation it points to. */
export default function ChatFromUrl() {
  const params = useSearchParams();
  const router = useRouter();
  const { userId, loading } = useAuth();
  const otherId = (params.get("with") ?? "").toLowerCase();
  const itemParam = params.get("item") ?? "";
  const itemId = /^\d{1,15}$/.test(itemParam) ? Number(itemParam) : null;
  const signedOut = !loading && !userId;
  const nobodyToTalkTo = !otherId || otherId === userId;
  const query = params.toString();

  useEffect(() => {
    if (signedOut) router.replace(`/login?returnUrl=${encodeURIComponent(query ? `/chat?${query}` : "/chat")}`);
    else if (userId && nobodyToTalkTo) router.replace("/messages");
  }, [signedOut, userId, nobodyToTalkTo, query, router]);

  if (!userId || nobodyToTalkTo) return <p className="page">טוען...</p>;
  if (!UUID.test(otherId)) return <UnknownUser />;
  return <Conversation key={`${userId}:${otherId}`} me={userId} otherId={otherId} urlItemId={itemId} />;
}

function UnknownUser() {
  return (
    <div className="page page-narrow flex flex-col gap-4">
      <h1 className="display-sm">המשתמש לא נמצא</h1>
      <p className="m-0">ייתכן שהחשבון נמחק או שהקישור שגוי.</p>
      <Link href="/messages" className="font-bold">חזרה להודעות</Link>
    </div>
  );
}

// text that was typed but not sent survives leaving the chat
function useDraft(storageKey: string) {
  const [draft, setDraft] = useState(() => {
    try {
      return sessionStorage.getItem(storageKey) ?? "";
    } catch {
      return "";
    }
  });
  useEffect(() => {
    try {
      if (draft) sessionStorage.setItem(storageKey, draft);
      else sessionStorage.removeItem(storageKey);
    } catch {}
  }, [draft, storageKey]);
  return [draft, setDraft] as const;
}

// iOS doesn't shrink dvh when the keyboard opens, so follow the visual viewport
function useVisibleHeight() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => {
      if (viewport.scale > 1.01) return; // pinch zoom, not a keyboard
      ref.current?.style.setProperty("--visible-h", `${viewport.height}px`);
      if (viewport.offsetTop > 0) window.scrollTo(0, 0);
    };
    update();
    viewport.addEventListener("resize", update);
    return () => viewport.removeEventListener("resize", update);
  }, []);
  return ref;
}

type Profile = { username: string } | null | "loading" | "error";

function Conversation({ me, otherId, urlItemId }: { me: string; otherId: string; urlItemId: number | null }) {
  const thread = useThread(me, otherId);
  const { messages, outbox, syncCount } = thread;
  const [profile, setProfile] = useState<Profile>("loading");
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useDraft(`chat-draft:${me}:${otherId}`);
  const [panel, setPanel] = useState<"pickup" | "review" | null>(null); // small screens only
  const [sharingItem, setSharingItem] = useState<number | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const containerRef = useVisibleHeight();

  // without ?item= the chat is about the last item that was discussed in it
  const itemId = urlItemId ?? messages.findLast((m) => m.item_id !== null)?.item_id ?? null;
  const mentioned = [...messages, ...outbox].flatMap((m) => m.item_id ?? []);
  const items = useItems(itemId === null ? mentioned : [...mentioned, itemId], syncCount);
  const item = itemId === null ? undefined : items.get(itemId);

  useEffect(() => {
    let current = true;
    supabase
      .from("profiles")
      .select("username")
      .eq("id", otherId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (current) setProfile(error ? "error" : data);
      });
    return () => {
      current = false;
    };
  }, [otherId, attempt]);

  if (profile === null) return <UnknownUser />;

  const ready = thread.status === "ready";
  const failed = thread.status === "error" || profile === "error";
  const iAmOwner = item?.user_id === me;
  const cityLabel = item ? (CITY_LABELS[item.pickup_city] ?? item.pickup_city) : "";
  const showPickup =
    ready && item && daysUntil(item.expiry_date) >= 0 && (item.user_id === me || item.user_id === otherId);
  const aboutItem = messages.filter((m) => m.item_id === itemId);
  const showReview =
    ready && item && aboutItem.some((m) => m.sender_id === me) && aboutItem.some((m) => m.sender_id === otherId);
  const openPanel = (panel === "pickup" && showPickup) || (panel === "review" && showReview) ? panel : null;
  const lastIncoming = messages.findLast((m) => m.sender_id === otherId)?.id ?? 0;

  // a deleted item can't be referenced by a new message
  const send = (body: string, type: "text" | "address" = "text") => thread.send(body, type, item === null ? null : itemId);

  function retryLoading() {
    setProfile("loading");
    setAttempt((n) => n + 1);
    thread.reload();
  }

  const panelButton = (name: "pickup" | "review", label: string) => (
    <button
      type="button"
      className="chip md:hidden min-h-10 px-2.5"
      aria-expanded={openPanel === name}
      aria-pressed={openPanel === name}
      aria-controls="chat-side"
      onClick={() => setPanel(openPanel === name ? null : name)}
    >
      {label}
    </button>
  );

  return (
    <div
      ref={containerRef}
      className="fixed inset-x-0 z-10 bg-sand top-[var(--nav-h,66px)] h-[calc(var(--visible-h,100dvh)-var(--nav-h,66px))]"
    >
      <div className="h-full max-w-5xl mx-auto flex flex-col md:flex-row md:gap-5 md:p-4">
        {/* display:contents on small screens puts the panel between the header and the messages */}
        <div className="contents md:flex md:flex-col md:flex-1 md:min-w-0 md:min-h-0 md:relative md:border-[1.3px] md:border-ink md:rounded md:overflow-hidden">
          <div className="order-1 shrink-0">
            <ChatHeader otherId={otherId} username={typeof profile === "object" ? profile.username : "..."} item={item}>
              {showPickup && panelButton("pickup", "תיאום")}
              {showReview && panelButton("review", "ביקורת")}
            </ChatHeader>
          </div>

          <div className="order-3 flex-1 min-h-0 flex flex-col">
            {failed ? (
              <div role="alert" className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center">
                <p className="m-0 font-bold text-rust">לא הצלחנו לטעון את השיחה.</p>
                <button type="button" onClick={retryLoading} className="btn-outline self-center min-h-10">נסו שוב</button>
              </div>
            ) : !ready ? (
              <p role="status" className="flex-1 m-0 flex items-center justify-center text-ink/60">טוען את השיחה...</p>
            ) : (
              <MessageList
                me={me}
                otherId={otherId}
                messages={messages}
                outbox={outbox}
                items={items}
                activeItemId={itemId}
                hasOlder={thread.hasOlder}
                olderStatus={thread.olderStatus}
                onLoadOlder={thread.loadOlder}
                onRetry={thread.retry}
                onDiscard={thread.discard}
                empty={
                  <div className="flex-1 flex flex-col items-center justify-center gap-3 py-6 text-center">
                    <p className="m-0 font-bold text-lg">עוד לא כתבתם זה לזה</p>
                    <p className="m-0 text-sm text-ink/70">
                      {iAmOwner ? "כתבו הודעה ראשונה כדי לתאם את האיסוף." : "אפשר להתחיל באחת מאלה, או לכתוב משהו משלכם:"}
                    </p>
                    {!iAmOwner && (
                      <div className="flex flex-wrap justify-center gap-2">
                        {STARTERS.map((text) => (
                          <button
                            key={text}
                            type="button"
                            className="chip min-h-10"
                            onClick={() => {
                              setDraft(text);
                              inputRef.current?.focus();
                            }}
                          >
                            {text}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                }
              />
            )}

            {iAmOwner && sharingItem === item?.id && (
              <ShareAddress
                key={sharingItem}
                itemId={sharingItem}
                cityLabel={cityLabel}
                disabled={!ready}
                onSend={(body) => {
                  setSharingItem(null);
                  send(body, "address");
                }}
                onClose={() => setSharingItem(null)}
              />
            )}
            <Composer
              value={draft}
              onChange={setDraft}
              onSend={send}
              onFocus={() => setPanel(null)}
              disabled={!ready}
              inputRef={inputRef}
              extra={
                iAmOwner && (
                  <button
                    type="button"
                    onClick={() => setSharingItem(sharingItem === item.id ? null : item.id)}
                    aria-expanded={sharingItem === item.id}
                    aria-label="שליחת כתובת לאיסוף"
                    title="שליחת כתובת לאיסוף"
                    className="shrink-0 h-11 min-w-11 px-2 rounded border-[1.3px] border-rust bg-paper text-rust text-sm font-bold cursor-pointer"
                  >
                    📍<span className="hidden sm:inline"> שליחת כתובת</span>
                  </button>
                )
              }
            />
          </div>
        </div>

        {(showPickup || showReview) && (
          <aside
            id="chat-side"
            className={`order-2 ${openPanel ? "flex" : "hidden"} flex-col gap-4 shrink-0 max-h-[55%] overflow-y-auto border-b-[1.3px] border-ink p-3 md:flex md:w-[320px] md:max-h-none md:border-b-0 md:p-0`}
          >
            {showPickup && (
              <div className={openPanel === "review" ? "hidden md:block" : ""}>
                <PickupCoordination
                  key={item.id}
                  itemId={item.id}
                  expiryDate={item.expiry_date}
                  me={me}
                  otherId={otherId}
                  refreshKey={`${syncCount}:${lastIncoming}`}
                  onPropose={send}
                />
              </div>
            )}
            {showReview && (
              <div className={openPanel === "pickup" ? "hidden md:block" : ""}>
                <ReviewPanel key={item.id} me={me} otherId={otherId} itemId={item.id} />
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}
