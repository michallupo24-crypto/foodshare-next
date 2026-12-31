import { useCallback, useEffect, useEffectEvent, useRef } from "react";
import { supabase } from "@/lib/supabase";
import type { Message } from "./messages";

let channelCount = 0;

/**
 * Live changes to the user's messages. onSync runs whenever the full state
 * should be (re)fetched: on mount, every time the channel (re)connects, when
 * the tab becomes visible and when the network returns - so messages missed
 * while a phone slept still show up.
 */
export function useMessageEvents(
  userId: string | null,
  scope: "received" | "all",
  onSync: () => void,
  onChange: (type: "INSERT" | "UPDATE", message: Message) => void
) {
  const sync = useEffectEvent(onSync);
  const change = useEffectEvent(onChange);

  useEffect(() => {
    if (!userId) return;

    // a fresh name every time: supabase returns the old, already subscribed
    // channel when a name is reused before its removal has finished
    const channel = supabase.channel(`messages-${++channelCount}`);
    const columns = scope === "all" ? ["receiver_id", "sender_id"] : ["receiver_id"];
    for (const column of columns) {
      const target = { schema: "public", table: "messages", filter: `${column}=eq.${userId}` };
      channel
        .on<Message>("postgres_changes", { event: "INSERT", ...target }, (p) => change("INSERT", p.new))
        .on<Message>("postgres_changes", { event: "UPDATE", ...target }, (p) => change("UPDATE", p.new));
    }
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") sync();
    });

    const onVisible = () => {
      if (document.visibilityState === "visible") sync();
    };
    const onOnline = () => sync();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    sync();

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      supabase.removeChannel(channel);
    };
  }, [userId, scope]);
}

export function useDebounced(fn: () => void, ms: number) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef(fn);
  useEffect(() => {
    latest.current = fn;
  });
  useEffect(() => () => clearTimeout(timer.current), []);
  return useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => latest.current(), ms);
  }, [ms]);
}
