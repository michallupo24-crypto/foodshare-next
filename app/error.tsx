"use client";

import { useEffect } from "react";
import Link from "next/link";

export default function ErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div role="alert" className="page page-narrow flex flex-col gap-4 pt-16">
      <div className="eyebrow">שגיאה</div>
      <h1 className="display">משהו <span className="text-rust">השתבש</span></h1>
      <p className="lede m-0">אפשר לנסות שוב. אם זה חוזר, חכו כמה דקות ונסו מחדש.</p>
      <div className="flex gap-3 flex-wrap">
        <button type="button" onClick={() => retry()} className="btn-outline">ניסיון נוסף</button>
        <Link href="/" className="btn-outline no-underline">לדף הבית ←</Link>
      </div>
    </div>
  );
}
