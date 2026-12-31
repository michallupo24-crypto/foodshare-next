"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { CITY_LABELS } from "@/lib/constants";
import MessageBubble, { type BubbleMessage } from "./MessageBubble";
import { formatDay, localDay, type Message } from "./messages";
import type { ChatItem } from "./useItems";
import type { OutboxEntry } from "./useThread";

const NEAR_BOTTOM_PX = 80;
const GROUP_GAP_MS = 5 * 60 * 1000;

type Entry = BubbleMessage & { key: string; item_id: number | null; pending?: OutboxEntry };

type Props = {
  me: string;
  otherId: string;
  messages: Message[];
  outbox: OutboxEntry[];
  items: ReadonlyMap<number, ChatItem | null>;
  activeItemId: number | null;
  hasOlder: boolean;
  olderStatus: "idle" | "loading" | "error";
  onLoadOlder: () => void;
  onRetry: (entry: OutboxEntry) => void;
  onDiscard: (key: string) => void;
  empty: ReactNode;
};

export default function MessageList(props: Props) {
  const { me, otherId, messages, outbox, items, activeItemId, hasOlder, olderStatus } = props;
  const logRef = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const lastTop = useRef(0);
  const rendered = useRef({ firstId: 0, count: 0, height: 0 });
  // newest message at the moment the reader scrolled away from the bottom; null = at the bottom
  const [leftAt, setLeftAt] = useState<number | null>(null);

  // reading marks the whole conversation, so everything up to the last read one was read
  const lastRead = messages.findLast((m) => m.sender_id === me && m.read_at)?.id ?? 0;
  const lastId = messages.at(-1)?.id ?? 0;
  const lastIncoming = messages.findLast((m) => m.sender_id !== me)?.id ?? 0;
  const hasNewBelow = leftAt !== null && lastIncoming > leftAt;

  const entries: Entry[] = [
    ...messages.map((m) => ({
      ...m,
      key: String(m.id),
      mine: m.sender_id === me,
      delivery: m.id <= lastRead ? ("read" as const) : ("sent" as const),
    })),
    ...outbox.map((e) => ({ ...e, mine: true, delivery: e.status, pending: e })),
  ];

  const firstId = messages[0]?.id ?? 0;
  const count = entries.length;
  const lastIsMine = entries.at(-1)?.mine ?? false;

  useLayoutEffect(() => {
    const log = logRef.current!;
    const before = rendered.current;
    if (before.firstId && firstId < before.firstId) {
      // older messages were added above: keep the same ones in view
      log.scrollTop += log.scrollHeight - before.height;
    } else if (nearBottom.current || (count > before.count && lastIsMine)) {
      log.scrollTop = log.scrollHeight;
      nearBottom.current = true;
    }
    rendered.current = { firstId, count, height: log.scrollHeight };
  }, [firstId, count, lastId, lastIsMine, hasOlder, olderStatus]);

  // the on-screen keyboard, a growing composer or an opened panel shrink the
  // log, and item names or status lines change its content height
  useEffect(() => {
    const log = logRef.current!;
    const observer = new ResizeObserver(() => {
      if (nearBottom.current) log.scrollTop = log.scrollHeight;
      rendered.current.height = log.scrollHeight;
    });
    observer.observe(log);
    observer.observe(log.firstElementChild!);
    return () => observer.disconnect();
  }, []);

  function handleScroll() {
    const log = logRef.current!;
    const near = log.scrollHeight - log.scrollTop - log.clientHeight < NEAR_BOTTOM_PX;
    // content that grew since our own scroll also looks "not near the bottom";
    // only moving up means the reader left it
    if (near) nearBottom.current = true;
    else if (log.scrollTop < lastTop.current) nearBottom.current = false;
    lastTop.current = log.scrollTop;
    const atBottom = nearBottom.current;
    setLeftAt((prev) => (atBottom ? null : (prev ?? lastId)));
  }

  function rows() {
    let day = "";
    let itemId: number | null = null;
    return entries.map((entry, i) => {
      const prev = entries[i - 1];
      const entryDay = localDay(entry.created_at);
      const newDay = entryDay > day;
      if (newDay) day = entryDay;
      const newItem = entry.item_id !== null && itemId !== null && entry.item_id !== itemId;
      if (entry.item_id !== null) itemId = entry.item_id;
      const grouped =
        !newDay &&
        !newItem &&
        prev?.mine === entry.mine &&
        Date.parse(entry.created_at) - Date.parse(prev.created_at) < GROUP_GAP_MS;
      const item = entry.item_id !== null ? items.get(entry.item_id) : undefined;
      const { pending } = entry;
      return (
        <Fragment key={entry.key}>
          {newDay && (
            <div className="self-center mt-4 mb-1 px-3 py-0.5 rounded-full border border-ink/25 bg-paper text-xs font-bold text-ink/70">
              {formatDay(entryDay)}
            </div>
          )}
          {newItem && <ItemDivider itemId={entry.item_id!} item={item} otherId={otherId} active={entry.item_id === activeItemId} />}
          <MessageBubble
            message={entry}
            grouped={grouped}
            showReadLabel={entry.key === String(lastRead)}
            cityLabel={item ? (CITY_LABELS[item.pickup_city] ?? item.pickup_city) : undefined}
            onRetry={pending && (() => props.onRetry(pending))}
            onDiscard={pending && (() => props.onDiscard(pending.key))}
          />
        </Fragment>
      );
    });
  }

  return (
    <div className="relative flex-1 min-h-0">
      <div
        ref={logRef}
        onScroll={handleScroll}
        role="log"
        aria-live="polite"
        aria-label="הודעות בשיחה"
        tabIndex={0}
        className="h-full overflow-y-auto overflow-x-hidden overscroll-contain [overflow-anchor:none] px-3 sm:px-4"
      >
        <div className="min-h-full flex flex-col justify-end pt-2 pb-3">
          {hasOlder && (
            <button
              type="button"
              onClick={props.onLoadOlder}
              disabled={olderStatus === "loading"}
              className="self-center min-h-10 px-4 text-sm font-bold text-green underline cursor-pointer disabled:opacity-60"
            >
              {olderStatus === "loading"
                ? "טוען..."
                : olderStatus === "error"
                  ? "הטעינה נכשלה · נסו שוב"
                  : "הודעות קודמות"}
            </button>
          )}
          {entries.length === 0 ? props.empty : rows()}
        </div>
      </div>
      {hasNewBelow && (
        <button
          type="button"
          onClick={() => logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" })}
          className="absolute bottom-3 left-1/2 -translate-x-1/2 min-h-10 px-4 rounded-full bg-rust text-paper text-sm font-bold shadow-md cursor-pointer whitespace-nowrap"
        >
          הודעות חדשות ↓
        </button>
      )}
    </div>
  );
}

function ItemDivider({ itemId, item, otherId, active }: { itemId: number; item: ChatItem | null | undefined; otherId: string; active: boolean }) {
  const label = <>בנוגע ל: <b>{item?.item_name ?? "מוצר אחר"}</b></>;
  return (
    <div className="flex items-center gap-2.5 mt-4 mb-1 text-[13px] text-ink/70">
      <span className="flex-1 dashed-top" />
      {item && !active ? (
        <Link
          href={`/chat?with=${otherId}&item=${itemId}`}
          replace
          scroll={false}
          title="מעבר לפרטי המוצר הזה"
          className="inline-flex items-center gap-1 min-h-10 max-w-[75%] text-ink/70"
        >
          <span className="truncate">{label}</span>
        </Link>
      ) : (
        <span className="max-w-[75%] truncate">{label}</span>
      )}
      <span className="flex-1 dashed-top" />
    </div>
  );
}
