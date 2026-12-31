import Link from "next/link";

export default function NotFound() {
  return (
    <div className="page page-narrow flex flex-col gap-4 pt-16">
      <div className="eyebrow">שגיאה 404</div>
      <h1 className="display">הדף <span className="text-rust">לא נמצא</span></h1>
      <p className="lede m-0">ייתכן שהקישור שגוי, או שהמוצר כבר נאסף והוסר מהלוח.</p>
      <Link href="/board" className="btn-outline no-underline">ללוח המזון ←</Link>
    </div>
  );
}
