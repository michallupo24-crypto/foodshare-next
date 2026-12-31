"use client";

import { useLayoutEffect, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { MAX_MESSAGE_LENGTH } from "./messages";

type Props = {
  value: string;
  onChange: (value: string) => void;
  onSend: (body: string) => void;
  onFocus: () => void;
  disabled: boolean;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  extra?: ReactNode; // shown before the text box
};

export default function Composer({ value, onChange, onSend, onFocus, disabled, inputRef, extra }: Props) {
  const body = value.trim();
  const remaining = MAX_MESSAGE_LENGTH - value.length;

  useLayoutEffect(() => {
    const box = inputRef.current!;
    box.style.height = "auto";
    // scrollHeight leaves out the borders
    box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
  }, [value, inputRef]);

  function submit() {
    if (!body || disabled) return;
    onSend(body);
    onChange("");
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (window.matchMedia("(pointer: coarse)").matches) return;
    e.preventDefault();
    submit();
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="shrink-0 border-t-[1.3px] border-ink bg-paper px-3 pt-2 pb-[max(8px,env(safe-area-inset-bottom))]"
    >
      <div className="flex items-end gap-2">
        {extra}
        <textarea
          ref={inputRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={onFocus}
          maxLength={MAX_MESSAGE_LENGTH}
          rows={1}
          dir="auto"
          aria-label="הודעה"
          placeholder="כתבו הודעה..."
          className="input flex-1 min-w-0 min-h-11 max-h-[132px] resize-none py-2.5 leading-snug"
        />
        <button
          type="submit"
          disabled={!body || disabled}
          // keeps the focus in the text box, so the on-screen keyboard stays open
          onMouseDown={(e) => e.preventDefault()}
          className="btn-primary h-11 px-4 py-0"
        >
          שליחה
        </button>
      </div>
      {remaining <= 200 && (
        <p className="m-0 mt-1 text-xs text-ink/60" role="status">נשארו {remaining} תווים</p>
      )}
    </form>
  );
}
