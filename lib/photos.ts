import { supabase } from "./supabase";

const MAX_BYTES = 8 * 1024 * 1024;
const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

export const PHOTO_ACCEPT = Object.keys(EXTENSIONS).join(",");

// a Hebrew message when the file can't be used, otherwise null
export function photoProblem(file: File): string | null {
  if (!EXTENSIONS[file.type]) return "אפשר לצרף רק תמונת JPG, PNG, WEBP או GIF.";
  if (file.size > MAX_BYTES) return "התמונה גדולה מדי (עד 8MB).";
  return null;
}

// Storage rejects non-ASCII names (e.g. Hebrew), so the original file name is never used
export async function uploadItemPhoto(userId: string, file: File): Promise<string | null> {
  const path = `${userId}/${crypto.randomUUID()}.${EXTENSIONS[file.type]}`;
  const { error } = await supabase.storage.from("item-photos").upload(path, file, { contentType: file.type });
  if (error) return null;
  return supabase.storage.from("item-photos").getPublicUrl(path).data.publicUrl;
}
