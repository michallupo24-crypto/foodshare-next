import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

export type ChatItem = {
  id: number;
  user_id: string;
  item_name: string;
  pickup_city: string;
  pickup_area: string | null;
  expiry_date: string;
  photo_url: string | null;
  photo_disabled: boolean;
};

/**
 * Items mentioned in the thread. get(id) is undefined while unknown and null
 * when the item was deleted. Changing refreshKey fetches them again.
 */
export function useItems(ids: number[], refreshKey: number) {
  const [items, setItems] = useState<ReadonlyMap<number, ChatItem | null>>(new Map());
  const idList = [...new Set(ids)].sort((a, b) => a - b).join(",");

  useEffect(() => {
    if (!idList) return;
    let current = true;
    const wanted = idList.split(",").map(Number);
    supabase
      .from("food_items")
      .select("id,user_id,item_name,pickup_city,pickup_area,expiry_date,photo_url,photo_disabled")
      .in("id", wanted)
      .then(({ data, error }) => {
        if (!current || error) return; // the next refresh tries again
        const found = new Map((data as ChatItem[]).map((i) => [i.id, i]));
        setItems((prev) => new Map([...prev, ...wanted.map((id) => [id, found.get(id) ?? null] as const)]));
      });
    return () => {
      current = false;
    };
  }, [idList, refreshKey]);

  return items;
}
