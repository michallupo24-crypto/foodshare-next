"use client";

import { useEffect, useRef, useState } from "react";
import { PHOTO_ACCEPT, photoProblem } from "@/lib/photos";

// file: newly chosen and not uploaded yet; url: the photo already saved on the item
export type Photo = { file: File | null; url: string | null };

function FilePreview({ file }: { file: File }) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    if (ref.current) ref.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  // eslint-disable-next-line @next/next/no-img-element
  return <img ref={ref} alt="תצוגה מקדימה של התמונה" className="max-h-56 w-full object-contain" />;
}

export default function PhotoField({ value, onChange }: { value: Photo; onChange: (photo: Photo) => void }) {
  const [problem, setProblem] = useState("");
  const { file, url } = value;

  function choose(e: React.ChangeEvent<HTMLInputElement>) {
    const chosen = e.target.files?.[0];
    e.target.value = ""; // so the same file can be chosen again after removing it
    if (!chosen) return;
    const found = photoProblem(chosen);
    setProblem(found ?? "");
    if (!found) onChange({ file: chosen, url });
  }

  function remove() {
    setProblem("");
    // cancelling a replacement brings the saved photo back
    onChange(file ? { file: null, url } : { file: null, url: null });
  }

  return (
    <div className="field" role="group" aria-label="תמונה">
      <span>תמונה (לא חובה)</span>
      {(file || url) && (
        <div className="overflow-hidden rounded border-[1.3px] border-ink bg-field">
          {file ? (
            <FilePreview file={file} />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url!} alt="התמונה הנוכחית של המוצר" className="max-h-56 w-full object-contain" />
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <label className="btn-outline relative focus-within:outline-2 focus-within:outline-solid focus-within:outline-green">
          {file || url ? "החלפת התמונה" : "בחירת תמונה"}
          <input type="file" accept={PHOTO_ACCEPT} onChange={choose} className="sr-only" />
        </label>
        {(file || url) && (
          <button type="button" onClick={remove} className="btn-outline text-rust">
            {file && url ? "ביטול ההחלפה" : "הסרת התמונה"}
          </button>
        )}
      </div>
      {problem && <p role="alert" className="m-0 text-sm text-rust">{problem}</p>}
    </div>
  );
}
