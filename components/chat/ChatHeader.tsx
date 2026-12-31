import Link from "next/link";
import type { ReactNode } from "react";
import { CITY_LABELS } from "@/lib/constants";
import { daysUntil } from "@/lib/dates";
import type { ChatItem } from "./useItems";

function expiryLabel(date: string) {
  const days = daysUntil(date);
  if (days === 0) return "בתוקף עד היום";
  if (days === 1) return "בתוקף עד מחר";
  const [, month, day] = date.split("-").map(Number);
  return `בתוקף עד ${day}.${month}`;
}

type Props = {
  otherId: string;
  username: string;
  item: ChatItem | null | undefined; // null = deleted, undefined = none / not loaded
  children?: ReactNode; // panel buttons on small screens
};

export default function ChatHeader({ otherId, username, item, children }: Props) {
  return (
    <header className="shrink-0 border-b-[1.3px] border-ink bg-paper px-3 py-1.5 flex flex-col gap-1">
      <div className="flex items-center gap-1.5">
        <Link
          href="/messages"
          aria-label="חזרה להודעות"
          className="shrink-0 w-10 h-10 flex items-center justify-center text-xl font-bold text-ink no-underline"
        >
          →
        </Link>
        <h1 className="m-0 flex-1 min-w-0">
          <Link
            href={`/profile/${otherId}`}
            className="flex items-center min-h-10 text-ink no-underline hover:underline"
          >
            <span className="font-display font-bold text-[32px] leading-none truncate">{username}</span>
          </Link>
        </h1>
        {children}
      </div>
      {item !== undefined && <ItemCard item={item} />}
    </header>
  );
}

function ItemCard({ item }: { item: ChatItem | null }) {
  if (!item) return <p className="m-0 px-1.5 pb-1 text-sm font-bold text-rust">המוצר כבר לא זמין</p>;
  const city = CITY_LABELS[item.pickup_city] ?? item.pickup_city;
  const expired = daysUntil(item.expiry_date) < 0;
  return (
    <div className="flex items-center gap-2.5 px-1.5 pb-1 text-sm">
      {item.photo_url && !item.photo_disabled && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={item.photo_url} alt="" className="shrink-0 w-10 h-10 object-cover rounded border border-ink/40" />
      )}
      <div className="min-w-0 leading-tight">
        <div dir="auto" className="font-bold truncate text-right">{item.item_name}</div>
        <div className="truncate text-ink/65">
          {item.pickup_area ? `${item.pickup_area}, ${city}` : city}
          {" · "}
          {expired ? <b className="text-rust">המוצר כבר לא זמין</b> : expiryLabel(item.expiry_date)}
        </div>
      </div>
    </div>
  );
}
