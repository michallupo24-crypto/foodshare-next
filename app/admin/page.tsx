"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/lib/AuthContext";
import { CITY_LABELS } from "@/lib/constants";

type UserRow = {
  id: string;
  username: string;
  city: string | null;
  is_admin: boolean;
  is_blocked: boolean;
  trust_points: number;
  login_count: number;
};

type ReportRow = {
  id: number;
  reason: string | null;
  created_at: string;
  reporter: { username: string } | null;
  item: {
    item_name: string;
    photo_url: string | null;
    user_id: string;
    owner: { username: string } | null;
  } | null;
};

// more one-star reviews than this and the user is flagged for a manual look
const ONE_STAR_LIMIT = 2;

export default function AdminPanelPage() {
  const { userId, profile, loading, profileError, refreshProfile } = useAuth();
  const router = useRouter();
  const isAdmin = !!profile?.is_admin;
  // null = not loaded yet
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [oneStars, setOneStars] = useState<Record<string, number>>({});
  const [reports, setReports] = useState<ReportRow[] | null>(null);
  const [usersError, setUsersError] = useState("");
  const [reportsError, setReportsError] = useState("");
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (!loading && !isAdmin && !profileError) router.replace("/board");
  }, [loading, isAdmin, profileError, router]);

  const loadUsers = useCallback(async () => {
    const [list, stars] = await Promise.all([
      supabase
        .from("profiles")
        .select("id,username,city,is_admin,is_blocked,trust_points,login_count")
        .order("username"),
      supabase.from("one_star_counts").select("reviewee_id,one_star_count"),
    ]);
    if (list.data) setUsers(list.data as UserRow[]);
    if (stars.data) setOneStars(Object.fromEntries(stars.data.map((s) => [s.reviewee_id, s.one_star_count])));
    setUsersError(
      list.error ? "טעינת המשתמשים נכשלה." : stars.error ? "ספירת הביקורות של כוכב אחד לא נטענה." : ""
    );
  }, []);

  const loadReports = useCallback(async () => {
    // photo_reports points to profiles twice (reporter_id, resolved_by), so the key is named
    const { data, error } = await supabase
      .from("photo_reports")
      .select(
        "id,reason,created_at,reporter:profiles!photo_reports_reporter_id_fkey(username),item:food_items(item_name,photo_url,user_id,owner:profiles(username))"
      )
      .eq("status", "pending")
      .order("created_at", { ascending: false });
    if (data) setReports(data as unknown as ReportRow[]);
    setReportsError(error ? "טעינת הדיווחים נכשלה." : "");
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    // deferred, so no state is set while the effect itself runs
    const timer = setTimeout(() => {
      loadUsers();
      loadReports();
    }, 0);
    return () => clearTimeout(timer);
  }, [isAdmin, loadUsers, loadReports]);

  async function run(key: string, fn: string, args: Record<string, unknown>, done: string) {
    setBusy(key);
    setMessage(null);
    const { error } = await supabase.rpc(fn, args);
    setMessage(error ? { text: "הפעולה נכשלה: " + error.message, ok: false } : { text: done, ok: true });
    // both lists: resolving a report also changes trust points
    await Promise.all([loadUsers(), loadReports()]);
    setBusy(null);
  }

  function toggleAdmin(u: UserRow) {
    if (!u.is_admin && !confirm(`להפוך את ${u.username} למנהל/ת? תינתן גישה מלאה לפאנל הניהול.`)) return;
    run(`user-${u.id}`, "set_admin_status", { target_user: u.id, new_value: !u.is_admin }, "ההרשאה עודכנה.");
  }

  function toggleBlocked(u: UserRow) {
    if (!u.is_blocked && !confirm(`לחסום את ${u.username}? לא יהיה אפשר להתחבר מהחשבון, לפרסם או לשלוח הודעות.`)) return;
    run(
      `user-${u.id}`,
      "set_user_blocked",
      { target_user: u.id, blocked: !u.is_blocked },
      u.is_blocked ? "החסימה בוטלה." : "המשתמש/ת נחסמ/ה."
    );
  }

  function resolveReport(id: number, upheld: boolean) {
    if (upheld && !confirm("לאשר את הדיווח? התמונה תישאר חסומה ולמפרסם/ת יירדו 15 נקודות אמון.")) return;
    run(`report-${id}`, "resolve_photo_report", { report_id: id, upheld }, "הדיווח טופל.");
  }

  if (!isAdmin) {
    if (!profileError) return <p className="page">טוען...</p>;
    return (
      <div className="page flex flex-col gap-3" role="alert">
        <p className="font-bold text-lg m-0">לא הצלחנו לבדוק את ההרשאות שלכם.</p>
        <button type="button" onClick={refreshProfile} className="btn-outline">ניסיון נוסף</button>
      </div>
    );
  }

  const cell = "px-4 py-3 dashed-bottom";
  const needle = search.trim().toLowerCase();
  const shownUsers = (users ?? []).filter((u) => u.username.toLowerCase().includes(needle));

  return (
    <div className="page flex flex-col gap-8">
      <div className="page-head">
        <div className="eyebrow">פאנל ניהול</div>
        <h1 className="display">
          {reports ? (
            <><span className="text-rust">{reports.length}</span> {reports.length === 1 ? "דיווח ממתין" : "דיווחים ממתינים"}</>
          ) : reportsError ? "ניהול" : "טוען דיווחים..."}
        </h1>
      </div>

      <div role="status" className="sticky top-[76px] z-10 empty:absolute">
        {message && (
          <p className={`card m-0 px-4 py-2.5 text-sm font-bold ${message.ok ? "text-green" : "text-rust"}`}>{message.text}</p>
        )}
      </div>

      <section className="flex flex-col gap-2.5">
        <h2 className="display-sm">דיווחי תמונות</h2>
        {reportsError && <LoadError text={reportsError} onRetry={loadReports} />}
        {reports?.length === 0 && <p className="text-[15px] text-ink/60 m-0">אין דיווחים ממתינים.</p>}
        {reports?.map((r) => (
          <div key={r.id} className="card px-[18px] py-3.5 flex gap-4 flex-wrap items-center">
            <ReportedPhoto url={r.item?.photo_url ?? null} name={r.item?.item_name ?? ""} />
            <div className="flex flex-col gap-0.5 flex-1 basis-[200px] min-w-0 text-[13px] text-ink/70 [overflow-wrap:anywhere]">
              <b className="text-base text-ink">{r.item?.item_name ?? "מוצר שנמחק"}</b>
              <span>
                פורסם ע&quot;י{" "}
                {r.item?.owner ? <Link href={`/profile/${r.item.user_id}`}>{r.item.owner.username}</Link> : "לא ידוע"}
              </span>
              <span>דווח ע&quot;י {r.reporter?.username ?? "לא ידוע"}</span>
              <span>סיבה: {r.reason || "לא צוינה"}</span>
              <span>{new Date(r.created_at).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" })}</span>
            </div>
            <div className="flex gap-2 flex-wrap text-sm font-bold">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => resolveReport(r.id, false)}
                className="border-[1.3px] border-ink rounded px-3.5 py-[7px] text-green cursor-pointer disabled:opacity-50"
              >
                ביטול הדיווח (שחזור התמונה)
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => resolveReport(r.id, true)}
                className="rounded px-3.5 py-[7px] bg-rust text-paper cursor-pointer disabled:opacity-50"
              >
                {busy === `report-${r.id}` ? "מעדכן..." : "אישור הדיווח (התמונה נשארת חסומה)"}
              </button>
            </div>
          </div>
        ))}
      </section>

      <section className="flex flex-col gap-2.5">
        <h2 className="display-sm">משתמשים{users && ` (${users.length})`}</h2>
        {usersError && <LoadError text={usersError} onRetry={loadUsers} />}
        {!users && !usersError && <p className="m-0 text-ink/60">טוען...</p>}
        {users && (
          <>
            <input
              type="search"
              aria-label="חיפוש משתמש/ת"
              placeholder="חיפוש לפי שם משתמש"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="input max-w-[420px]"
            />
            <div className="card overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm border-collapse">
                <thead>
                  <tr className="text-right text-xs font-bold tracking-[.04em] text-ink/55">
                    {["שם משתמש", "עיר", "נקודות אמון", "ביקורות כוכב אחד", "כניסות", "מנהל/ת", "חסימה"].map((title) => (
                      <th key={title} className={`${cell} font-bold`}>{title}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {shownUsers.map((u) => {
                    const stars = oneStars[u.id] ?? 0;
                    return (
                      <tr key={u.id} className={busy === `user-${u.id}` ? "opacity-50" : ""}>
                        <td className={`${cell} font-bold`}>
                          <Link href={`/profile/${u.id}`} className={`no-underline ${u.is_blocked ? "text-ink/40" : "text-ink"}`}>
                            {u.username}
                          </Link>
                        </td>
                        <td className={cell}>{u.city ? CITY_LABELS[u.city] ?? u.city : "-"}</td>
                        <td className={cell}>{u.trust_points}</td>
                        <td className={cell}>
                          {stars > ONE_STAR_LIMIT ? (
                            <span className="bg-rust text-paper font-bold rounded px-2 py-0.5 whitespace-nowrap">{stars} · לבדיקה</span>
                          ) : (
                            stars
                          )}
                        </td>
                        <td className={cell}>{u.login_count}</td>
                        <td className={cell}>
                          {u.id === userId ? "-" : (
                            <button type="button" disabled={busy !== null} onClick={() => toggleAdmin(u)} className="text-green font-bold cursor-pointer">
                              {u.is_admin ? "ביטול הרשאה" : "הפיכה למנהל/ת"}
                            </button>
                          )}
                        </td>
                        <td className={cell}>
                          {u.id === userId ? "-" : (
                            <button type="button" disabled={busy !== null} onClick={() => toggleBlocked(u)} className="text-rust font-bold cursor-pointer">
                              {u.is_blocked ? "ביטול חסימה" : "חסימה"}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {shownUsers.length === 0 && <p className="m-0 px-4 py-3 text-ink/60">לא נמצאו משתמשים.</p>}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function LoadError({ text, onRetry }: { text: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex items-center gap-3 flex-wrap">
      <span className="text-rust font-bold">{text}</span>
      <button type="button" onClick={onRetry} className="btn-outline">ניסיון נוסף</button>
    </div>
  );
}

// blurred until clicked: the admin has to judge it, but shouldn't be surprised by it
function ReportedPhoto({ url, name }: { url: string | null; name: string }) {
  const [shown, setShown] = useState(false);
  const [broken, setBroken] = useState(false);
  const box = "relative w-[140px] h-[110px] flex-none bg-sand border border-ink/25 rounded-sm overflow-hidden flex items-center justify-center text-sm font-bold text-ink/50";
  if (!url || broken) return <div className={box}>{url ? "התמונה לא נטענה" : "התמונה הוסרה"}</div>;
  return (
    <button type="button" aria-pressed={shown} onClick={() => setShown((v) => !v)} className={`${box} cursor-pointer`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt={`התמונה שדווחה: ${name}`}
        loading="lazy"
        onError={() => setBroken(true)}
        className={`w-full h-full ${shown ? "object-contain" : "object-cover blur-xl"}`}
      />
      {!shown && <span className="absolute bg-paper text-ink rounded px-2 py-1">הצגת התמונה</span>}
    </button>
  );
}
