import { supabase } from "@/lib/supabase";
import { daysUntil, isoDate } from "@/lib/dates";

export type Message = {
  id: number;
  sender_id: string;
  receiver_id: string;
  item_id: number | null;
  body: string;
  message_type: string;
  created_at: string;
  read_at: string | null;
};

export const MESSAGE_COLUMNS = "id,sender_id,receiver_id,item_id,body,message_type,created_at,read_at";
export const MAX_MESSAGE_LENGTH = 2000;

// lets the nav badge update right away, even when realtime is down
export const MESSAGES_READ_EVENT = "foodshare:messages-read";

export async function markConversationRead(otherId: string) {
  const { error } = await supabase.rpc("mark_conversation_read", { other_user: otherId });
  if (!error) window.dispatchEvent(new Event(MESSAGES_READ_EVENT));
  return !error;
}

export function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
}

export function localDay(iso: string) {
  return isoDate(new Date(iso));
}

export function formatDay(day: string) {
  const daysAgo = -daysUntil(day);
  if (daysAgo <= 0) return "היום";
  if (daysAgo === 1) return "אתמול";
  const date = new Date(day + "T00:00:00");
  return date.toLocaleDateString("he-IL", {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(date.getFullYear() !== new Date().getFullYear() && { year: "numeric" }),
  });
}

export function mapLink(lat: number, lon: number) {
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`;
}

// An address message is free text, a map link, or text followed by a map link
export function parseAddress(body: string) {
  const match = body.match(/https:\/\/www\.openstreetmap\.org\/\?mlat=(-?\d+(?:\.\d+)?)&mlon=(-?\d+(?:\.\d+)?)\S*/);
  if (!match) return { text: body.trim(), point: null };
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  const valid = Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  return { text: body.replace(match[0], "").trim(), point: valid ? { lat, lon } : null };
}
