"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuth } from "@/lib/AuthContext";
import { supabase } from "@/lib/supabase";
import { usePathname, useRouter } from "next/navigation";
import { MESSAGES_READ_EVENT } from "@/components/chat/messages";
import { useDebounced, useMessageEvents } from "@/components/chat/useMessageEvents";

export default function Nav() {
  const { userId, profile } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [unreadOf, setUnreadOf] = useState<{ userId: string; count: number } | null>(null);
  const lastRequest = useRef(0);
  const headerRef = useRef<HTMLElement>(null);

  // tied to the user, so nothing is left over after logging out
  const unread = userId !== null && unreadOf?.userId === userId ? unreadOf.count : 0;
  const unreadLabel = unread > 99 ? "99+" : String(unread);

  async function loadUnread() {
    if (!userId) return;
    const request = ++lastRequest.current;
    const { data, error } = await supabase.rpc("unread_message_count");
    if (!error && request === lastRequest.current) setUnreadOf({ userId, count: Number(data ?? 0) });
  }

  // the delay lets an open chat mark a new message as read before it's counted
  const loadUnreadSoon = useDebounced(loadUnread, 500);
  useMessageEvents(userId, "received", loadUnreadSoon, loadUnreadSoon);

  useEffect(() => {
    loadUnreadSoon();
    window.addEventListener(MESSAGES_READ_EVENT, loadUnreadSoon);
    return () => window.removeEventListener(MESSAGES_READ_EVENT, loadUnreadSoon);
  }, [pathname, loadUnreadSoon]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [menuOpen]);

  // the chat fills the screen below the header, whose height changes when links wrap
  useEffect(() => {
    const header = headerRef.current!;
    const observer = new ResizeObserver(() => {
      document.documentElement.style.setProperty("--nav-h", `${header.offsetHeight}px`);
    });
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  async function handleLogout() {
    setMenuOpen(false);
    await supabase.auth.signOut();
    router.push("/");
  }

  const close = () => setMenuOpen(false);
  const isActive = (...prefixes: string[]) => prefixes.some((p) => pathname.startsWith(p));
  const linkClass = (active: boolean) => (active ? "text-green" : "text-ink");

  const links = (
    <>
      <Link href="/board" onClick={close} className={linkClass(isActive("/board"))}>לוח מזון</Link>
      <Link href="/map" onClick={close} className={linkClass(isActive("/map"))}>מפה</Link>
      {userId && (
        <Link href="/add-item" onClick={close} className={linkClass(isActive("/add-item", "/edit-item"))}>
          שתף מוצר
        </Link>
      )}
      {userId && (
        <Link
          href="/messages"
          onClick={close}
          className={`flex items-center gap-1.5 ${linkClass(isActive("/messages", "/chat"))}`}
        >
          הודעות
          {unread > 0 && (
            <span aria-label={`${unreadLabel} שלא נקראו`} className="bg-rust text-paper text-[11px] font-bold rounded px-1.5 py-px">
              {unreadLabel}
            </span>
          )}
        </Link>
      )}
      {userId && profile?.is_admin && (
        <Link href="/admin" onClick={close} className={linkClass(isActive("/admin"))}>ניהול</Link>
      )}
      {userId ? (
        <>
          <Link href="/account" className="text-green" onClick={close}>
            {profile ? `שלום, ${profile.username}` : "החשבון שלי"}
          </Link>
          <button onClick={handleLogout} className="text-rust font-bold text-right cursor-pointer">
            יציאה
          </button>
        </>
      ) : (
        <>
          <Link href="/login" onClick={close} className={linkClass(isActive("/login"))}>כניסה</Link>
          <Link href="/register" onClick={close} className="text-rust">הרשמה</Link>
        </>
      )}
    </>
  );

  return (
    <header
      ref={headerRef}
      className="sticky top-0 z-[1000] border-b-[1.6px] border-ink"
      style={{ background: "var(--header) var(--paper-noise)" }}
    >
      <div className="max-w-5xl mx-auto px-4 py-3 flex items-center justify-between gap-4">
        <Link href="/" className="font-display font-bold text-[38px] leading-none text-ink hover:text-ink">
          FoodShare
        </Link>

        <nav className="hidden sm:flex items-center gap-[18px] text-[15px] font-bold flex-wrap [&_a]:no-underline">
          {links}
        </nav>

        <button
          onClick={() => setMenuOpen((v) => !v)}
          aria-label={unread > 0 ? `תפריט, ${unreadLabel} הודעות שלא נקראו` : "תפריט"}
          aria-expanded={menuOpen}
          className="relative sm:hidden w-10 h-10 flex flex-col items-center justify-center gap-1.5 border-[1.3px] border-ink rounded bg-paper"
        >
          <span className="block w-5 h-0.5 bg-ink" />
          <span className="block w-5 h-0.5 bg-ink" />
          <span className="block w-5 h-0.5 bg-ink" />
          {unread > 0 && (
            <span aria-hidden="true" className="absolute -top-2 -left-2 bg-rust text-paper text-[11px] leading-none font-bold rounded px-1.5 py-1">
              {unreadLabel}
            </span>
          )}
        </button>
      </div>

      {menuOpen && (
        <nav
          className="sm:hidden absolute top-full inset-x-0 max-h-[calc(100dvh-var(--nav-h,66px))] overflow-y-auto border-b-[1.6px] border-ink flex flex-col items-start px-4 pb-3 text-[15px] font-bold [&_a]:no-underline [&>*]:min-h-11 [&>*]:flex [&>*]:items-center"
          style={{ background: "var(--header) var(--paper-noise)" }}
        >
          {links}
        </nav>
      )}
    </header>
  );
}
