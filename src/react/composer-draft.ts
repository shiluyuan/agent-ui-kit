"use client";
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";

/** Share the Composer's draft lifecycle with a custom textarea. Mount one per session. */
export function useComposerDraft(
  initialText = "",
  onChange?: (text: string) => void,
) {
  const [value, set] = useState(initialText);
  const revision = useRef(0);
  const composing = useRef(false);

  // Invalidate pending receipts when the host unmounts this session.
  useEffect(
    () => () => {
      revision.current++;
    },
    [],
  );

  function update(text: string) {
    revision.current++;
    set(text);
    onChange?.(text);
  }

  /** Capture before sending. Call the result only after a successful receipt. */
  function captureClear() {
    const sent = revision.current;
    return () => {
      if (sent === revision.current && !composing.current) update("");
    };
  }

  return {
    value,
    update,
    captureClear,
    isComposing: () => composing.current,
    textareaProps: {
      value,
      onChange: (e: ChangeEvent<HTMLTextAreaElement>) =>
        update(e.currentTarget.value),
      onCompositionStart: () => {
        composing.current = true;
      },
      onCompositionEnd: () => {
        composing.current = false;
      },
      onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
        if (
          e.key !== "Enter" ||
          e.shiftKey ||
          composing.current ||
          e.nativeEvent.isComposing ||
          e.nativeEvent.keyCode === 229
        )
          return;
        e.preventDefault();
        if (!e.repeat) e.currentTarget.form?.requestSubmit();
      },
    },
  };
}
