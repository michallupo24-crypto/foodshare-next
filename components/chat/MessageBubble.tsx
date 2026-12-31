"use client";

import { useState } from "react";
import { navigationLinks } from "@/lib/geo";
import { formatTime, parseAddress } from "./messages";

export type DeliveryState = "sending" | "failed" | "sent" | "read";

export type BubbleMessage = {
  body: string;
  message_type: string;
  created_at: string;
  mine: boolean;
  delivery: DeliveryState;
};

// Only http(s) is ever turned into a link; everything else stays plain text
function Linkified({ text }: { text: string }) {
  return text.split(/(https?:\/\/[^\s<>"]+)/).map((part, i) => {
    if (i % 2 === 0) return part;
    const url = part.replace(/[.,;:!?)\]}'׳״]+$/, "");
    return (
      <span key={i}>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer nofollow"
          dir="ltr"
          className="underline [overflow-wrap:anywhere] text-inherit hover:text-inherit"
        >
          {url}
        </a>
        {part.slice(url.length)}
      </span>
    );
  });
}

export function AddressCard({ body, cityLabel }: { body: string; cityLabel?: string }) {
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const { text, point } = parseAddress(body);
  const query = cityLabel && !text.includes(cityLabel) ? `${text}, ${cityLabel}` : text;
  const links = point
    ? navigationLinks(point)
    : {
        waze: `https://waze.com/ul?q=${encodeURIComponent(query)}&navigate=yes`,
        google: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`,
      };

  async function copy() {
    try {
      await navigator.clipboard.writeText(text ? query : links.google);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
    setTimeout(() => setCopyState("idle"), 2000);
  }

  const action =
    "inline-flex items-center justify-center min-h-10 px-3 rounded border border-ink/50 bg-field text-ink text-[13px] font-bold no-underline cursor-pointer hover:bg-sand";

  return (
    <div className="flex flex-col gap-2">
      <div className="text-xs font-bold text-rust">📍 כתובת לאיסוף</div>
      <div dir="auto" className="font-bold whitespace-pre-wrap [overflow-wrap:anywhere]">
        {text ? <Linkified text={text} /> : "מיקום מדויק על המפה"}
      </div>
      {text && point && <div className="text-[13px] text-ink/70">כולל נקודה מדויקת על המפה</div>}
      <div className="flex flex-wrap gap-1.5">
        <a href={links.waze} target="_blank" rel="noopener noreferrer" className={action}>ניווט ב-Waze</a>
        <a href={links.google} target="_blank" rel="noopener noreferrer" className={action}>Google Maps</a>
        <button type="button" onClick={copy} className={action}>
          {copyState === "copied" ? "הועתק ✓" : copyState === "failed" ? "ההעתקה נכשלה" : "העתקה"}
        </button>
      </div>
    </div>
  );
}

type Props = {
  message: BubbleMessage;
  grouped: boolean; // continues the previous bubble of the same sender
  showReadLabel: boolean;
  cityLabel?: string;
  onRetry?: () => void;
  onDiscard?: () => void;
};

export default function MessageBubble({ message, grouped, showReadLabel, cityLabel, onRetry, onDiscard }: Props) {
  const { mine, delivery } = message;
  const isAddress = message.message_type === "address";
  const look = isAddress
    ? "bg-paper border-2 border-rust"
    : mine
      ? "bg-green text-paper border border-green"
      : "bg-paper border border-ink/35";
  const corner = grouped ? "" : mine ? "rounded-tl-[4px]" : "rounded-tr-[4px]";

  return (
    <div className={`flex flex-col max-w-[84%] sm:max-w-[75%] ${mine ? "self-end items-end" : "self-start items-start"} ${grouped ? "mt-0.5" : "mt-2.5"}`}>
      <div className={`max-w-full px-3 py-1.5 rounded-[14px] text-[15px] leading-snug ${look} ${corner} ${delivery === "sending" ? "opacity-65" : ""}`}>
        {isAddress ? (
          <AddressCard body={message.body} cityLabel={cityLabel} />
        ) : (
          <div dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            <Linkified text={message.body} />
          </div>
        )}
        <div className={`flex justify-end items-center gap-1 text-[11px] leading-none mt-1 ${mine && !isAddress ? "text-paper/80" : "text-ink/60"}`}>
          <time dateTime={message.created_at}>{formatTime(message.created_at)}</time>
          {mine && delivery === "sending" && <span>שולח...</span>}
          {mine && delivery === "sent" && <span role="img" aria-label="נשלח">✓</span>}
          {mine && delivery === "read" && (
            <span>
              <span role="img" aria-label={showReadLabel ? undefined : "נקרא"} aria-hidden={showReadLabel}>✓✓</span>
              {showReadLabel && " נקרא"}
            </span>
          )}
        </div>
      </div>
      {delivery === "failed" && (
        <div className="flex items-center gap-3 text-[13px] font-bold">
          <button type="button" onClick={onRetry} className="min-h-10 text-rust underline cursor-pointer">
            לא נשלח · נסו שוב
          </button>
          <button type="button" onClick={onDiscard} className="min-h-10 min-w-10 text-ink/60 cursor-pointer">
            מחיקה
          </button>
        </div>
      )}
    </div>
  );
}
