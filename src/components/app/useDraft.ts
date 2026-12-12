"use client";
import { useCallback, useEffect, useState } from "react";
import { readDraft, showDraft, writeDraft } from "@/lib/draft";

/**
 * Text state that is mirrored to localStorage while typing, restored on mount (after hydration, so the server HTML
 * matches) and dropped by `clear()` after a successful send. `restored` is true when a saved draft was put back.
 */
export function useDraft(key: string): { text: string; setText: (v: string) => void; clear: () => void; restored: boolean } {
  const [text, setTextState] = useState("");
  const [restored, setRestored] = useState(false);
  /* eslint-disable react-hooks/set-state-in-effect -- reading localStorage is only possible after hydration */
  useEffect(() => {
    const saved = readDraft(key);
    setTextState(saved);
    setRestored(!!saved.trim());
  }, [key]);
  /* eslint-enable react-hooks/set-state-in-effect */
  // While the field holds unsent text, a new version of Kokpit is offered, not loaded under it (state.tsx).
  const filled = text.trim() !== "";
  useEffect(() => {
    if (!filled) return;
    const token = {};
    showDraft(token, true);
    return () => showDraft(token, false);
  }, [filled]);
  const setText = useCallback((v: string) => { setTextState(v); writeDraft(key, v); }, [key]);
  const clear = useCallback(() => { setTextState(""); writeDraft(key, ""); }, [key]);
  return { text, setText, clear, restored };
}
