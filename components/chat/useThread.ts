import { useEffect, useReducer, useRef, useState, useSyncExternalStore } from "react";
import { supabase } from "@/lib/supabase";
import { markConversationRead, MESSAGE_COLUMNS, type Message } from "./messages";
import { useMessageEvents } from "./useMessageEvents";

const PAGE_SIZE = 50;
const SEND_TIMEOUT_MS = 20000;

// a message of mine that the server hasn't confirmed yet
export type OutboxEntry = {
  key: string;
  body: string;
  message_type: "text" | "address";
  item_id: number | null;
  created_at: string;
  afterId: number; // newest message known when it was written
  status: "sending" | "failed";
};

type State = {
  status: "loading" | "ready" | "error";
  messages: Message[]; // ascending id, no gaps
  outbox: OutboxEntry[];
  hasOlder: boolean;
  syncedId: number; // newest id in the last full sync
  syncCount: number;
};

type Action =
  | { type: "synced"; rows: Message[]; me: string }
  | { type: "syncFailed" }
  | { type: "reload" }
  | { type: "older"; rows: Message[]; before: number }
  | { type: "received"; row: Message; me: string }
  | { type: "updated"; row: Message }
  | { type: "read"; me: string; upTo: number; at: string }
  | { type: "queued"; entry: OutboxEntry }
  | { type: "outboxStatus"; key: string; status: OutboxEntry["status"] }
  | { type: "sent"; key: string; row: Message }
  | { type: "discarded"; key: string };

function merge(messages: Message[], rows: Message[]) {
  const byId = new Map(messages.map((m) => [m.id, m]));
  // a slow response must not turn a read message back into an unread one
  for (const r of rows) byId.set(r.id, { ...r, read_at: r.read_at ?? byId.get(r.id)?.read_at ?? null });
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

function isDelivery(entry: OutboxEntry, row: Message, me: string) {
  return (
    row.sender_id === me &&
    row.id > entry.afterId &&
    row.body === entry.body &&
    row.message_type === entry.message_type
  );
}

// The saved row can arrive before (or without) the insert's own response.
// Each newly seen row then settles one waiting entry, so it never shows twice.
function settle(state: State, rows: Message[], me: string) {
  const known = new Set(state.messages.map((m) => m.id));
  let outbox = state.outbox;
  for (const row of rows) {
    if (known.has(row.id)) continue;
    const entry = outbox.find((e) => isDelivery(e, row, me));
    if (entry) outbox = outbox.filter((e) => e !== entry);
  }
  return outbox;
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "synced": {
      const { rows, me } = action;
      const full = rows.length === PAGE_SIZE;
      // more than a page was missed: start over from the newest page instead of hiding the gap
      const gap = state.status === "ready" && full && rows[0].id > state.syncedId;
      return {
        ...state,
        status: "ready",
        messages: merge(gap ? [] : state.messages, rows),
        outbox: settle(state, rows, me),
        hasOlder: gap || state.status !== "ready" ? full : state.hasOlder,
        syncedId: Math.max(state.syncedId, rows.at(-1)?.id ?? 0),
        syncCount: state.syncCount + 1,
      };
    }
    case "syncFailed":
      return state.status === "loading" ? { ...state, status: "error" } : state;
    case "reload":
      return { ...state, status: "loading" };
    case "older":
      if (state.messages[0]?.id !== action.before) return state;
      return {
        ...state,
        messages: merge(state.messages, action.rows),
        hasOlder: action.rows.length === PAGE_SIZE,
      };
    case "received":
      return {
        ...state,
        messages: merge(state.messages, [action.row]),
        outbox: settle(state, [action.row], action.me),
      };
    case "updated":
      if (!state.messages.some((m) => m.id === action.row.id)) return state;
      return { ...state, messages: merge(state.messages, [action.row]) };
    case "read":
      return {
        ...state,
        messages: state.messages.map((m) =>
          m.receiver_id === action.me && !m.read_at && m.id <= action.upTo ? { ...m, read_at: action.at } : m
        ),
      };
    case "queued":
      return { ...state, outbox: [...state.outbox, action.entry] };
    case "outboxStatus":
      return {
        ...state,
        outbox: state.outbox.map((e) => (e.key === action.key ? { ...e, status: action.status } : e)),
      };
    case "sent":
      return {
        ...state,
        messages: merge(state.messages, [action.row]),
        outbox: state.outbox.filter((e) => e.key !== action.key),
      };
    case "discarded":
      return { ...state, outbox: state.outbox.filter((e) => e.key !== action.key) };
  }
}

// Unsent messages survive leaving the chat or reloading the page. Whatever was
// still on its way comes back as failed; the first sync drops it if it arrived.
function restore(storageKey: string): State {
  let outbox: OutboxEntry[] = [];
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]") as OutboxEntry[];
    outbox = saved.map((e) => ({ ...e, status: "failed" }));
  } catch {}
  return { status: "loading", messages: [], outbox, hasOlder: false, syncedId: 0, syncCount: 0 };
}

function subscribeVisibility(onChange: () => void) {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

/** One conversation. Mount with a key per pair of users: state is never shared between chats. */
export function useThread(me: string, otherId: string) {
  const storageKey = `chat-outbox:${me}:${otherId}`;
  const [state, dispatch] = useReducer(reducer, storageKey, restore);
  const [olderStatus, setOlderStatus] = useState<"idle" | "loading" | "error">("idle");
  const sendQueue = useRef(Promise.resolve());
  const markingRead = useRef(false);
  const visible = useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState === "visible",
    () => false
  );
  const { messages, outbox, status } = state;

  function fetchPage(before?: number) {
    let query = supabase
      .from("messages")
      .select(MESSAGE_COLUMNS)
      .or(`and(sender_id.eq.${me},receiver_id.eq.${otherId}),and(sender_id.eq.${otherId},receiver_id.eq.${me})`);
    if (before !== undefined) query = query.lt("id", before);
    return query.order("id", { ascending: false }).limit(PAGE_SIZE);
  }

  // returns the newest page, or null when it couldn't be loaded
  async function sync(): Promise<Message[] | null> {
    const { data, error } = await fetchPage();
    if (error) {
      dispatch({ type: "syncFailed" });
      return null;
    }
    const rows = (data as Message[]).reverse();
    dispatch({ type: "synced", rows, me });
    return rows;
  }

  useMessageEvents(me, "all", sync, (type, row) => {
    if (row.sender_id !== otherId && row.receiver_id !== otherId) return;
    dispatch(type === "INSERT" ? { type: "received", row, me } : { type: "updated", row });
  });

  // read only while the thread is really on screen
  useEffect(() => {
    if (!visible || status !== "ready" || markingRead.current) return;
    const lastUnread = messages.findLast((m) => m.receiver_id === me && !m.read_at);
    if (!lastUnread) return;
    markingRead.current = true;
    markConversationRead(otherId).then((ok) => {
      markingRead.current = false;
      if (ok) dispatch({ type: "read", me, upTo: lastUnread.id, at: new Date().toISOString() });
    });
  }, [visible, status, messages, me, otherId]);

  useEffect(() => {
    try {
      if (outbox.length) sessionStorage.setItem(storageKey, JSON.stringify(outbox));
      else sessionStorage.removeItem(storageKey);
    } catch {}
  }, [outbox, storageKey]);

  async function deliver(entry: OutboxEntry) {
    const insert = (itemId: number | null) =>
      supabase
        .from("messages")
        .insert({
          sender_id: me,
          receiver_id: otherId,
          item_id: itemId,
          body: entry.body,
          message_type: entry.message_type,
        })
        .select(MESSAGE_COLUMNS)
        .abortSignal(AbortSignal.timeout(SEND_TIMEOUT_MS))
        .single();
    try {
      let { data, error } = await insert(entry.item_id);
      // the item was deleted in the meantime - the message itself is still fine
      if (error?.code === "23503" && entry.item_id !== null) ({ data, error } = await insert(null));
      if (error || !data) throw error;
      dispatch({ type: "sent", key: entry.key, row: data as Message });
    } catch {
      dispatch({ type: "outboxStatus", key: entry.key, status: "failed" });
    }
  }

  // one at a time, so quick messages keep their order
  function enqueue(job: () => Promise<void>) {
    sendQueue.current = sendQueue.current.then(job);
  }

  function send(body: string, messageType: OutboxEntry["message_type"], itemId: number | null) {
    const entry: OutboxEntry = {
      key: `${Date.now()}-${Math.random()}`,
      body,
      message_type: messageType,
      item_id: itemId,
      created_at: new Date().toISOString(),
      afterId: messages.at(-1)?.id ?? 0,
      status: "sending",
    };
    dispatch({ type: "queued", entry });
    enqueue(() => deliver(entry));
  }

  function retry(entry: OutboxEntry) {
    const known = new Set(messages.map((m) => m.id));
    dispatch({ type: "outboxStatus", key: entry.key, status: "sending" });
    enqueue(async () => {
      // it may have been saved even though the response never arrived
      const rows = await sync();
      if (!rows) dispatch({ type: "outboxStatus", key: entry.key, status: "failed" });
      else if (!rows.some((r) => !known.has(r.id) && isDelivery(entry, r, me))) await deliver(entry);
    });
  }

  async function loadOlder() {
    const before = messages[0]?.id;
    if (before === undefined || olderStatus === "loading") return;
    setOlderStatus("loading");
    const { data, error } = await fetchPage(before);
    if (!error) dispatch({ type: "older", rows: data as Message[], before });
    setOlderStatus(error ? "error" : "idle");
  }

  return {
    status,
    messages,
    outbox,
    hasOlder: state.hasOlder,
    syncCount: state.syncCount,
    olderStatus,
    loadOlder,
    send,
    retry,
    discard: (key: string) => dispatch({ type: "discarded", key }),
    reload: () => {
      dispatch({ type: "reload" });
      sync();
    },
  };
}
